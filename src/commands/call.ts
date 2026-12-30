import { ResponseError } from '@astrale-os/sdk/client'
import { ClassKey } from '@astrale-os/sdk/graph/class'
import { Path } from '@astrale-os/sdk/graph/path'
import { acceptImmutable, BoundaryError } from '@astrale-os/sdk/value'
import { CommanderError } from 'commander'
import { readFile } from 'node:fs/promises'

import type { AdminTargetSelection, ConnectionContext, KernelCommandOpts } from '../connection'
import type { SentCall } from '../connection/effect'
import type { ExecutionReceipt } from '../connection/execution'
import type { CommandDefinition } from '../program/index'

import {
  createPathCall,
  expandSelfInCall,
  runKernelCommand,
  withAdminClientSession,
  withClientSession,
  withSelfHint,
} from '../connection'
import { TRY_LATER_EXIT } from '../connection/command'
import { RecordedFailure, reportingEffect } from '../connection/effect'
import { renderPendingResult } from '../connection/errors'
import { executionResultCommand, executionStatusCommand } from '../connection/execution'
import { ExecutionPending, outcomeWithin, pendingSentence } from '../connection/outcome'
import { OUTCOME_UNKNOWN, outcomeUnknown } from '../connection/reasons'
import { commandWait, resolveTimeoutMs } from '../connection/session'
import { targetFlags } from '../connection/target'
import { AstraleError, InternalError } from '../errors'
import {
  checkFileContract,
  fileContract,
  injectAt,
  parseFileInput,
  schemaAt,
  type FileInput,
} from '../lib/call-files'
import { containsSelfRef } from '../lib/self'
import { presentBinary, readBinaryBody } from '../lib/terminal/binary'
import { failInput, log } from '../lib/terminal/log'
import { isMachine, output, present } from '../lib/terminal/output'
import { localFile, uploadFile, type LocalFile, type Uploaded } from '../lib/upload'
import { WAIT_TIMEOUT_OPTION } from '../program/options'
import { executionReceipt } from './execution'
import { parseIntrospectTarget } from './introspect'

type CallOpts = KernelCommandOpts & {
  data?: string
  dryRun?: boolean
  output?: string
  /** `true` (`--admin` alone) selects the configured Admin kernel; a string names its bookmark. */
  admin?: string | true
  adminUrl?: string
  domainIssuer?: string
  /** Wait for a durable call's outcome and present it as the call's own answer. */
  wait?: boolean
  /** `<field>=<file>`, repeatable: upload the file and put its receipt at that input field. */
  file?: string[]
}

type CallDependencies = {
  readonly runKernelCommand: typeof runKernelCommand
  readonly output: typeof output
  /** Open a Session as the caller itself, on the same target as the call, for its uploads. */
  /** Waits before calling again a callable that answered `retryAfterMs` under `--wait`. */
  readonly sleep?: (ms: number) => Promise<void>
  readonly withCallerSession?: <Value>(
    opts: CallOpts,
    admin: AdminTargetSelection | undefined,
    action: (context: ConnectionContext) => Promise<Value>,
  ) => Promise<Value>
}

const dependencies: CallDependencies = { runKernelCommand, output, withCallerSession }

/** One `--file`: the input field its receipt fills and the local file admitted for upload. */
interface CallFile extends FileInput {
  readonly file: LocalFile
}

type CallResult = Awaited<ReturnType<ConnectionContext['session']['dispatch']>>
type BinaryCallResult = Extract<CallResult, { readonly kind: 'binary' }>
type BinaryCallInput = Omit<BinaryCallResult, 'value'> & {
  readonly value: Omit<BinaryCallResult['value'], 'body' | 'status'> & {
    readonly body: Uint8Array | AsyncIterable<Uint8Array>
    readonly status?: number
  }
}
type CallResultInput =
  | Exclude<CallResult, { readonly kind: 'binary' | 'execution' }>
  | BinaryCallInput
type MaterializedBinaryCallResult = Omit<BinaryCallResult, 'value'> & {
  readonly value: Omit<BinaryCallInput['value'], 'body'> & { readonly body: Uint8Array }
}
type MaterializedCallResult =
  | Exclude<CallResult, { readonly kind: 'binary' | 'stream' | 'execution' }>
  | MaterializedBinaryCallResult
  | { readonly kind: 'stream'; readonly values: readonly unknown[] }
type CallOutcome =
  | MaterializedCallResult
  | {
      readonly kind: 'execution'
      readonly receipt: ExecutionReceipt
      /** The Kernel marked its answer a replay of an Execution the call already started. */
      readonly replayed: boolean
      /** `--wait` ended before the Execution did: where it stood then. */
      readonly pending?: ExecutionPending
    }
  | { readonly kind: 'dry'; readonly call: unknown }

export async function callCommand(
  path: string,
  rawParams: string[],
  opts: CallOpts,
  adapters: CallDependencies = dependencies,
): Promise<void> {
  const admin = adminCallTarget(opts)
  let params: Record<string, unknown>
  let files: readonly CallFile[]
  try {
    Path.parse(path)
    const began = Date.now()
    params = admitCallInput(await parseParams(rawParams, opts.data, opts.timeout))
    if (opts.data === undefined && opts.timeout !== undefined) {
      // --timeout bounds the whole call, its wait for stdin included.
      const { waitMs } = commandWait(opts.timeout, Date.now() - began).wait
      opts = { ...opts, timeout: String(waitMs) }
    }
    files = await admitCallFiles(opts.file ?? [], params)
  } catch (error) {
    failInput(error, opts)
  }

  let sent = false
  const expandParameterSelf = opts.data === undefined && rawParams.length > 0
  const expansionParams = expandParameterSelf ? params : {}

  if (opts.dryRun && !requiresSelfExpansion(path, expansionParams)) {
    adapters.output(createPathCall(path, withPlannedFiles(params, files)), opts)
    return
  }

  await adapters.runKernelCommand<CallOutcome>({
    opts,
    label: path,
    unsent: () => opts.dryRun !== true && !sent,
    ...(admin === undefined ? {} : { admin }),
    credential: opts.dryRun
      ? { principal: 'caller' }
      : { principal: 'callable', path: Path.parse(path) },
    fn: async (ctx) => {
      const expanded = await expandSelfInCall(path, expansionParams, ctx)
      const input = expandParameterSelf ? expanded.parameters : params
      if (opts.dryRun) {
        return { kind: 'dry', call: createPathCall(expanded.path, withPlannedFiles(input, files)) }
      }
      return withSelfHint(async () => {
        // Upload just before the call: a receipt expires minutes after its upload.
        const uploaded =
          files.length === 0
            ? []
            : await (adapters.withCallerSession ?? withCallerSession)(opts, admin, (caller) =>
                uploadCallFiles(caller, Path.parse(expanded.path), files),
              )
        const request = createPathCall(expanded.path, withReceipts(input, files, uploaded))
        const began = Date.now()
        const callable = Path.parse(expanded.path)
        const dispatch = () => {
          const repeated = sent ? { repeated: true as const } : {}
          sent = true
          return reportingEffect(
            {
              callable: callable.raw,
              ...namedDomains(input),
              target: targetFlags(opts),
              ...repeated,
            },
            () => ctx.session.dispatch(request),
          )
        }
        let result = await dispatch()
        // A callable still at work answers `retryAfterMs` (a Services deployment `retiring`):
        // --wait calls it again after that delay, within --timeout, until it answers otherwise.
        const budget = commandWait(opts.timeout).wait.waitMs
        for (;;) {
          const delay =
            opts.wait === true && result.kind === 'value' ? retryAfter(result.value) : undefined
          if (delay === undefined || Date.now() - began + delay >= budget) break
          await (adapters.sleep ?? sleep)(delay)
          result = await dispatch()
        }
        if (result.kind !== 'execution') return materializeCallResult(result)
        const id = result.execution
        const started = {
          kind: 'execution',
          receipt: executionReceipt(ctx, callable, id),
          replayed: result.replayed === true,
        } as const
        if (opts.wait !== true) return started
        // --timeout bounds the whole call, its wait included.
        const { wait, options } = commandWait(opts.timeout, Date.now() - began)
        const { receipt } = started
        const ended = await reportingEffect({ receipt, target: targetFlags(opts) }, () =>
          outcomeWithin(ctx.session.execution, id, { wait, options }).catch((error: unknown) => {
            if (error instanceof ExecutionPending) return error
            throw error
          }),
        )
        return ended instanceof ExecutionPending
          ? { ...started, pending: ended }
          : endedCall(id, ended, { callable: callable.raw })
      }, expanded.meta)
    },
    format: async (result, fmtOpts) => {
      switch (result.kind) {
        case 'dry':
          adapters.output(result.call, fmtOpts)
          return
        case 'value':
          present(result.value, fmtOpts)
          return
        case 'binary':
          await presentBinary(result.value, fmtOpts, { outFile: opts.output })
          return
        case 'stream':
          output(result.values, fmtOpts)
          return
        case 'execution':
          // The receipt is a strict, portable document: the replay marker is said, never stored.
          present(result.receipt, fmtOpts)
          if (isMachine(fmtOpts)) {
            // The state goes beside the receipt, which stays the strict document it is read as.
            if (result.pending !== undefined) {
              const target = targetFlags(opts)
              const pending = {
                execution: result.receipt.id,
                follow: executionResultCommand('receipt.json', target),
                observe: executionStatusCommand('receipt.json', target),
                waited: true,
              }
              await renderPendingResult(result.pending, pending, true, opts.debug)
            }
          } else {
            if (result.pending !== undefined) {
              log.info(pendingSentence(result.receipt.id, result.pending.state, true))
            }
            if (result.replayed) {
              log.dim(
                `This call was already recorded as ${result.receipt.id}: the receipt names that Execution; nothing was recorded again.`,
              )
            }
            log.dim(
              'Save it with --json > receipt.json, then astrale execution result receipt.json --wait',
            )
          }
          if (result.pending !== undefined) process.exit(TRY_LATER_EXIT)
          return
        case 'redirect':
          throw new InternalError('Client Session returned an unresolved redirect.')
      }
    },
  })
}

/** How many Domains a call names, when its input is that of an install or uninstall. */
function namedDomains(input: Readonly<Record<string, unknown>>): { readonly entries?: number } {
  return Array.isArray(input.domains) ? { entries: input.domains.length } : {}
}

/** The delay a callable still at work asks for, as a plain `{ retryAfterMs }` member. */
function retryAfter(value: unknown): number | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const delay = (value as { readonly retryAfterMs?: unknown }).retryAfterMs
  return typeof delay === 'number' && Number.isFinite(delay) && delay >= 0 ? delay : undefined
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function requiresSelfExpansion(path: string, params: Readonly<Record<string, unknown>>): boolean {
  return (
    containsSelfRef(path) ||
    Object.values(params).some((value) => typeof value === 'string' && containsSelfRef(value))
  )
}

// ── Files ───────────────────────────────────────────────────

/**
 * Parse every `--file` and admit its file before any connection: a missing or oversized file, a
 * malformed field, or a field the other params already fill fails without sending anything.
 */
export async function admitCallFiles(
  specs: readonly string[],
  params: Readonly<Record<string, unknown>>,
): Promise<readonly CallFile[]> {
  const files: CallFile[] = []
  for (const spec of specs) {
    const input = parseFileInput(spec)
    files.push(Object.freeze({ ...input, file: await localFile(input.path) }))
  }
  withPlannedFiles(params, files)
  return Object.freeze(files)
}

/** The input a dry run shows: each file field holds a placeholder naming the file it would upload. */
function withPlannedFiles(
  params: Readonly<Record<string, unknown>>,
  files: readonly CallFile[],
): Record<string, unknown> {
  return withReceipts(
    params,
    files,
    files.map((file) => `<receipt of ${file.path}>`),
  )
}

/** A copy of `params` with each file's receipt at its field. */
function withReceipts(
  params: Readonly<Record<string, unknown>>,
  files: readonly CallFile[],
  receipts: readonly (string | Uploaded)[],
): Record<string, unknown> {
  if (files.length === 0) return params as Record<string, unknown>
  const input = structuredClone(params) as Record<string, unknown>
  files.forEach((file, index) => {
    const receipt = receipts[index]!
    injectAt(input, file.pointer, typeof receipt === 'string' ? receipt : receipt.receipt)
  })
  return input
}

/**
 * Upload each file as the caller, so its receipt names the user the callable's Domain acts for. A
 * file field the installed callable declares is checked first.
 */
export async function uploadCallFiles(
  caller: Pick<ConnectionContext, 'session'>,
  path: Path,
  files: readonly CallFile[],
): Promise<readonly Uploaded[]> {
  const input = await declaredInput(caller, path)
  for (const file of files) {
    checkFileContract(file.pointer, file.file, fileContract(schemaAt(input, file.pointer)))
  }
  const uploaded: Uploaded[] = []
  for (const { file } of files) {
    uploaded.push(
      await uploadFile(caller.session, file).catch((error: unknown) => {
        throw uploadUnconfirmed(file.path, error)
      }),
    )
  }
  return Object.freeze(uploaded)
}

/**
 * An upload of unknown outcome says nothing of the call it serves, which was not sent. The client
 * gives the failure of its last attempt as the cause: a refusal for good is told as it is, since
 * another run would meet it again, and any other one says to run the command again.
 */
function uploadUnconfirmed(path: string, error: unknown): unknown {
  if (!(error instanceof ResponseError) || error.code !== OUTCOME_UNKNOWN) return error
  const last = error.cause instanceof Error ? error.cause : error
  if (last instanceof ResponseError && !outcomeUnknown(last.code)) return last
  const { code, reason } = last instanceof ResponseError ? last : error
  const failure = new AstraleError(
    'FILE_UPLOAD_UNCONFIRMED',
    `The upload of ${path} was not confirmed: ${last.message}`,
    'Run the same command again: the Kernel stores the same bytes once.',
    { cause: error },
  )
  failure.details = { code, ...(reason === undefined ? {} : { reason }) }
  return failure
}

/**
 * The input schema the installed callable declares, or undefined when it cannot be read here: the
 * call then reports what the Kernel decides.
 */
async function declaredInput(
  caller: Pick<ConnectionContext, 'session'>,
  path: Path,
): Promise<unknown> {
  // Only a call that uploads files reads a declaration, which loads the SDK's Schema entry and so
  // compiles the Kernel Schema: every other call starts without it.
  const { resolveCallableFromBundle } = await import('./introspect-callable')
  let bundle: unknown
  try {
    // The Schema API answers `{ domain, bundle }`: the declarations live in its `bundle`.
    bundle = (await caller.session.schema.bundle(parseIntrospectTarget(path.raw).origin)).bundle
  } catch {
    return undefined
  }
  // Read the declaration as published first: a client older than the Kernel refuses the value
  // kinds it does not know yet, such as a file field, when it admits the whole bundle.
  const declared = declaredCallableInput(bundle, path)
  if (declared !== undefined) return declared
  try {
    return resolveCallableFromBundle(path, bundle)?.callable.input
  } catch {
    return undefined
  }
}

/** The input a bundle's root declares for the Function or own Method `path` names. */
function declaredCallableInput(bundle: unknown, path: Path): unknown {
  const root = field(bundle, 'root')
  const last = path.ast.steps.at(-1)
  if (last?.kind === 'projection' && last.projection.kind === 'function') {
    return field(field(field(root, 'functions'), last.projection.name), 'input')
  }
  if (last?.kind !== 'method') return undefined
  const owner = path.ast.steps.at(-2)
  const className =
    last.dispatch === 'instance'
      ? ClassKey.ref(last.class).name
      : owner?.kind === 'projection' && owner.projection.kind === 'class'
        ? owner.projection.name
        : undefined
  if (className === undefined) return undefined
  const methods = field(field(field(root, 'classes'), className), 'methods')
  return field(field(methods, last.name), 'input')
}

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined
}

function withCallerSession<Value>(
  opts: CallOpts,
  admin: AdminTargetSelection | undefined,
  action: (context: ConnectionContext) => Promise<Value>,
): Promise<Value> {
  return admin === undefined
    ? withClientSession(opts, action, { principal: 'caller' })
    : withAdminClientSession(
        {
          ...opts,
          admin: admin.admin,
          adminUrl: admin.adminUrl,
          domainIssuer: admin.domainIssuer,
        },
        action,
        { principal: 'caller' },
      )
}

/**
 * The Admin kernel this call runs on, selected like `domain` commands select it, or undefined for
 * the instance -i/--url/active select. A contradictory selection is a usage error (exit 2),
 * refused before stdin, a --data file or any Kernel is read.
 */
export function adminCallTarget(opts: CallOpts): AdminTargetSelection | undefined {
  if (opts.domainIssuer !== undefined && opts.adminUrl === undefined) {
    throw usageError(
      '--domain-issuer requires --admin-url',
      'It names the Admin Domain issuer of an explicit Admin kernel URL.',
    )
  }
  if (opts.admin === undefined && opts.adminUrl === undefined) return undefined
  if (opts.admin !== undefined && opts.adminUrl !== undefined) {
    throw usageError(
      '--admin cannot be used with --admin-url',
      'Select the Admin kernel by bookmark (--admin [<bookmark>]) or by URL (--admin-url <url>).',
    )
  }
  const selectors = [
    opts.instance === undefined ? null : '-i/--instance',
    opts.url === undefined ? null : '--url',
  ].filter((selector): selector is string => selector !== null)
  if (selectors.length > 0) {
    const flag = opts.admin === undefined ? '--admin-url' : '--admin'
    const selected = selectors.join(' and ')
    throw usageError(
      `${selected} cannot be used with ${flag}`,
      `${selected} ${selectors.length > 1 ? 'select' : 'selects'} an instance; ${flag} selects the Admin kernel.`,
    )
  }
  if (typeof opts.admin === 'string' && looksLikeParam(opts.admin)) {
    throw usageError(
      `--admin took the param "${opts.admin}" as its bookmark`,
      'Put key=value params before --admin, or write --admin= for the configured Admin kernel.',
    )
  }
  return Object.freeze({
    ...(typeof opts.admin === 'string' ? { admin: opts.admin } : {}),
    ...(opts.adminUrl === undefined ? {} : { adminUrl: opts.adminUrl }),
    ...(opts.domainIssuer === undefined ? {} : { domainIssuer: opts.domainIssuer }),
  })
}

/** `--admin [bookmark]` takes an optional value, so a key=value param written after it lands there. */
function looksLikeParam(value: string): boolean {
  const eqIdx = value.indexOf('=')
  return eqIdx > 0 && PARAM_KEY_RE.test(value.slice(0, eqIdx))
}

function usageError(message: string, hint: string): CommanderError {
  return new CommanderError(2, 'commander.conflictingOption', `error: ${message}\n${hint}`)
}

/**
 * A durable call's outcome as the call's own answer: its value once it completed, else the failure
 * a plain call would have thrown.
 */
function endedCall(
  id: string,
  outcome: Awaited<ReturnType<ConnectionContext['session']['execution']['result']>>,
  sent: SentCall,
): MaterializedCallResult {
  switch (outcome.kind) {
    case 'completed':
      return { kind: 'value', value: outcome.value } as MaterializedCallResult
    case 'failed': {
      const { code, message, details } = outcome.error
      const error = new RecordedFailure(code, message, `Execution ${id} ended failed.`, sent)
      if (details !== null && typeof details === 'object' && !Array.isArray(details)) {
        error.details = details as AstraleError['details']
      }
      throw error
    }
    case 'cancelled':
      throw new AstraleError('EXECUTION_CANCELLED', `Execution ${id} was cancelled.`)
  }
}

/** Drain a session-backed stream before the command-scoped Client Session closes. */
export async function materializeCallResult(
  result: CallResultInput,
): Promise<MaterializedCallResult> {
  if (result.kind === 'binary') {
    const body = await readBinaryBody(result.value.body)
    return Object.freeze({
      ...result,
      value: Object.freeze({ ...result.value, body }),
    })
  }
  if (result.kind !== 'stream') return result
  const values: unknown[] = []
  for await (const value of result.stream) values.push(value)
  return Object.freeze({ kind: 'stream', values: Object.freeze(values) })
}

// ── Param parsing ───────────────────────────────────────────

/**
 * The Kernel client sends only portable Values: refuse anything else as the caller's input, naming
 * its path (a string with U+0000 or an unpaired surrogate, a non-finite number).
 */
export function admitCallInput(params: Record<string, unknown>): Record<string, unknown> {
  try {
    acceptImmutable(params)
  } catch (error) {
    if (error instanceof BoundaryError)
      throw new TypeError(`Call input cannot be sent: ${error.message}.`)
    throw error
  }
  return params
}

export async function parseParams(
  rawParams: string[],
  dataFlag?: string,
  timeout?: string,
): Promise<Record<string, unknown>> {
  if (dataFlag !== undefined) {
    if (rawParams.length > 0) {
      log.warn('--data provided, ignoring key=value params')
    }
    return parseData(dataFlag)
  }

  if (rawParams.length > 0) {
    return parseKeyValue(rawParams)
  }

  if (process.stdin.isTTY) return {}
  const stdin = (await readStdinWithin(resolveTimeoutMs(timeout))).trim()
  if (stdin) {
    try {
      return JSON.parse(stdin)
    } catch {
      throw new TypeError('Invalid JSON from stdin')
    }
  }

  return {}
}

/**
 * `--data` holds inline JSON, `-` (read stdin) or `@<file>`. The last two keep a value out of argv
 * and shell history, so their contents are parsed like inline JSON but never echoed in an error.
 */
async function parseData(data: string): Promise<Record<string, unknown>> {
  if (data === '-') {
    if (process.stdin.isTTY) {
      throw new TypeError('--data - reads JSON from piped stdin, but stdin is a terminal')
    }
    return parseJson(await readStdin(), 'Invalid JSON from stdin (--data -)')
  }
  if (!data.startsWith('@')) return parseJson(data, `Invalid JSON in --data: ${data}`)
  const file = data.slice(1)
  if (file === '') throw new TypeError('--data @<file> requires a file path')
  let text: string
  try {
    text = await readFile(file, 'utf-8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    throw new TypeError(`Cannot read --data file ${file}${code === undefined ? '' : ` (${code})`}`)
  }
  return parseJson(text, `Invalid JSON in --data file ${file}`)
}

function parseJson(text: string, failure: string): Record<string, unknown> {
  try {
    return JSON.parse(text)
  } catch {
    throw new TypeError(failure)
  }
}

/** Nobody asked for this read: a parent that leaves stdin open must not hold the call. */
async function readStdinWithin(timeoutMs: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new AstraleError(
            'STDIN_TIMEOUT',
            `Stdin did not end within ${timeoutMs} ms. No request was sent.`,
            "Pass -d '{}' or redirect stdin: < /dev/null",
          ),
        ),
      Math.min(timeoutMs, MAXIMUM_TIMER_MS),
    )
  })
  try {
    return await Promise.race([readStdin(), expired])
  } finally {
    clearTimeout(timer)
  }
}

/** A longer timer fires at once. */
const MAXIMUM_TIMER_MS = 2 ** 31 - 1

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf-8')
}

// Top-level param keys are identifier-shaped: letters, digits, underscore,
// hyphen. No `:` (would catch httpie's `key:=value` syntax — not supported,
// use `--data '{...}'` instead) and no `.` (qualified prop keys appear
// inside nested objects, never as top-level CLI params).
const PARAM_KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/

function parseKeyValue(pairs: string[]): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=')
    if (eqIdx === -1) {
      throw new TypeError(`Invalid param "${pair}" — expected key=value format`)
    }
    const key = pair.slice(0, eqIdx)
    const raw = pair.slice(eqIdx + 1)
    if (!PARAM_KEY_RE.test(key)) {
      const hint = key.endsWith(':')
        ? ` (looks like httpie's "key:=value" syntax — Astrale CLI doesn't support it; use --data '{"${key.slice(0, -1)}":<value>}' for nested values)`
        : ` (keys must be identifier-shaped: letters, digits, underscore, hyphen)`
      throw new TypeError(`Invalid param key "${key}" in "${pair}"${hint}`)
    }
    result[key] = coerceValue(raw)
  }
  return result
}

function coerceValue(raw: string): unknown {
  if ((raw.startsWith('{') && raw.endsWith('}')) || (raw.startsWith('[') && raw.endsWith(']'))) {
    try {
      return JSON.parse(raw)
    } catch {
      /* fall through */
    }
  }
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (raw === 'null') return null
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw)
  return raw
}

export default {
  name: 'call',
  description: 'Call a kernel operation',
  afterHelpText: `
Behavior:
  Param priority (highest wins): --data > key=value > stdin > {}. If
  both --data and key=value are given, key=value is ignored (warned).
  --data takes inline JSON, - (read piped stdin) or @<file>; pass secrets
  as -d - or -d @<file> so their values never sit in argv or shell history.
  Otherwise stdin is read only when piped and no --data/key=value is
  present (ignored on a TTY), within --timeout. --dry-run admits the Path
  and prints the call input offline without resolving an instance; @self
  still requires authenticated expansion. Remote-bound functions auto-mint a
  worker-scoped credential from the callable Domain's installed Publication,
  preserving your authority. Kernel calls retain your principal; --creds
  overrides automatic exchange.

  Streaming binary bodies are consumed while the Client session remains live,
  then presented through the same --output, --raw, and --json paths as buffered
  binary. JSON retains the application HTTP status and text/base64 body.

Self-reference:
  @self expands to your nodeId on the active instance (path head or
  bare param value, e.g. node=@self). --data and stdin payloads are
  sent verbatim — pre-resolve manually to a literal @<nodeId> there
  (e.g. via 'astrale get @self --json'). Resolution authenticates to
  the selected Kernel and never trusts a local registration or JWT sub.

  Callable input/output lives on astrale introspect <path>.

Files:
  --file <field>=<file> uploads the file (at most 100 MiB, streamed from
  disk) as you, then puts its receipt string at that field of the input
  before calling: the Kernel checks it against the field, and the callable's
  Domain reads it and attaches it to its records. <field> is a top-level key (balance) or a JSON
  Pointer into the input (/attachments/0, /attachments/- appends). Repeat it
  for several files. The field must not already hold a value; the media type
  follows the file extension (use \`astrale upload --media-type\` and pass the
  receipt yourself for another one). When the installed callable declares the
  field as a file with a size or media type bound, a file it would refuse is
  refused before upload. --dry-run shows a placeholder and uploads nothing.
  Uploads happen right before the call because a receipt expires one hour
  after the upload: a refused or expired receipt means run the command again.

Durable callables:
  A callable declared durable answers with the Execution it started, so
  call prints that Execution's observation receipt instead of a value. The
  receipt holds no credential. Save it with --json > receipt.json and follow
  the run with astrale execution status|result receipt.json.

Unknown outcome:
  A lost answer, or an error that cannot tell whether the callable ran, leaves
  the outcome unknown, durable or not: check what the call changes before you
  repeat it.

  --wait waits for that outcome up to --timeout (110000 ms without it), which
  then bounds the whole call, and answers like a plain call: the value once
  it completed, the Kernel's error (exit 1) once it failed or was cancelled.
  Not ended yet when the wait ends, it prints the receipt and exits 75 (--json:
  the receipt on stdout, and "state" on stderr).

  A callable still at work may answer a value with retryAfterMs (a Services
  deployment answers {"kind":"retiring","retryAfterMs":...} to retire):
  --wait calls it again after that delay, within --timeout, and prints the
  first answer without retryAfterMs, or the last one when time runs out.

Admin kernel:
  --admin [<bookmark>] or --admin-url <url> runs the call on the Admin
  kernel, selected exactly like \`domain\` commands select it: the configured
  Admin target, an Admin bookmark, or a URL with its Admin Domain issuer
  (--domain-issuer). -i and --url select an instance and are refused with
  them (usage error, exit 2), as are --admin with --admin-url and
  --domain-issuer without --admin-url. The call itself is unchanged: it
  exchanges at its callable's declaring Domain as the Admin kernel's
  installation names it; the Admin Domain issuer only completes the Admin
  target. Put key=value params before --admin, or write --admin=<bookmark>.

Examples:
  $ astrale introspect /:kernel.astrale.ai:class.Identity:whois
  $ astrale call /:blog.acme.com:class.Author:list limit=10
  $ astrale call /:admin.astrale.ai:class.Instance:list --admin
  $ astrale call /:kernel.astrale.ai:function.journal --data '{"limit":5}' --json
  $ astrale call /:blog.acme.com:class.Author:create -d @author.json
  $ astrale call /:sextant.so:class.TrialBalance:import fiscalYear=2026 --file balance=./tb.csv
  $ astrale call /:mail.example:function.send -d @mail.json --file /attachments/-=./a.pdf
`,
  arguments: [
    {
      name: 'path',
      description:
        'Operation path (e.g., /:kernel.astrale.ai:class.Identity:whois or @node::domain.example:class.Resource.method.rename)',
    },
    { name: 'params...', description: 'Params as key=value pairs', required: false },
  ],
  options: [
    { flags: '-d, --data <json>', description: 'Params as JSON: inline, - (stdin), or @<file>' },
    {
      flags: '--file <field=file>',
      description:
        'Upload a file and put its receipt at an input field (key or JSON Pointer); repeatable',
      repeatable: true,
    },
    { flags: '-o, --output <file>', description: 'Write binary/raw output to a file' },
    { flags: '--dry-run', description: 'Show what would be sent without executing' },
    {
      flags: '--wait',
      description:
        "Wait for a durable call's outcome, or call again while it answers retryAfterMs, up to --timeout (110000 ms without it)",
    },
    WAIT_TIMEOUT_OPTION,
    {
      flags: '--admin [bookmark]',
      description: 'Call on the Admin kernel: the configured one, or this Admin bookmark',
    },
    { flags: '--admin-url <url>', description: 'Call on the Admin kernel at this URL' },
    {
      flags: '--domain-issuer <url>',
      description:
        'Admin Domain issuer of the --admin-url kernel; completes the Admin target as for domain commands',
    },
  ],
  action: async (path, params, opts) => {
    await callCommand(path as string, params as string[], opts)
  },
} satisfies CommandDefinition
