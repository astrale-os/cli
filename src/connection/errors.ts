import { AuthValueError } from '@astrale-os/sdk/auth'
import {
  ClientError,
  isInstanceUncertified,
  NodeUnavailableError,
  ProtocolError,
  ResponseError,
  SessionError,
  TransportError,
  type SessionFailure,
  type TransportContext,
} from '@astrale-os/sdk/client'
import { PathError } from '@astrale-os/sdk/graph/path'
import chalk from 'chalk'

import type { PendingFollowUp } from './command'

import { AstraleError } from '../errors'
import { pathHint } from '../lib/path-hint'
import { log, printFailureDebug } from '../lib/terminal/log'
import { isMachine, type MachineOpts } from '../lib/terminal/output'
import { RECEIPT_REFUSED_HINT, receiptRefused } from '../lib/upload'
import {
  EffectFailure,
  effectNotes,
  failureOf,
  installationCall,
  passedOnNotes,
  readNotes,
  NO_OUTCOME,
  RecordedFailure,
  type FailureNotes,
  type SentCall,
} from './effect'
import {
  IncompleteInstallation,
  lifecycleFailureNotes,
  OperationConflict,
  renderIncompleteInstallation,
  renderOperationConflict,
  type LifecycleContext,
} from './installation-result'
import { pendingSentence, type ExecutionPending } from './outcome'
import {
  ADDRESS_NOT_PUBLIC_HINT,
  CREDENTIAL_REFUSED,
  CREDENTIAL_REFUSED_HINT,
  functionInputIssues,
  operationConflict,
  OUTCOME_UNKNOWN,
  queryInputRepair,
  reasonCode,
  scheduleRefusalHint,
  schemaDataRemovalHint,
  schemaRefusal,
  unreadQuery,
  type Refused,
  type RequestGuards,
} from './reasons'
import { unreadableData } from './unreadable'

/**
 * Report a failure no command rendered, then exit 1: the binary's one report of whatever reached it.
 * A typed failure prints its code, an SDK failure the code of its kind, and any other value
 * UNEXPECTED_ERROR, with its evidence only under `debug`.
 */
export async function reportFailure(
  error: unknown,
  opts: MachineOpts & { readonly debug?: boolean } = {},
): Promise<never> {
  await formatKernelError(error, isMachine(opts), '', opts.debug)
  process.exit(1)
}

/** Present one failure of a Kernel-touching command: typed for humans, one JSON line on stderr for machines. */
export async function formatKernelError(
  error: unknown,
  machine: boolean,
  urlArg = '',
  debug = false,
  options: {
    /** Members the command adds beside a Kernel refusal's `--json` document, never over its own. */
    fields?: Readonly<Record<string, unknown>>
    /** An install or uninstall: its operation, and the Execution the Kernel answered, if any. */
    lifecycle?: LifecycleContext
    /** What the command knows of the one call it sends to a Domain, or that it only `reads`. */
    sent?: SentCall & { readonly reads?: true }
    /** What the command adds after a failure that leaves nothing unknown, as one before its send. */
    notes?: FailureNotes
  } = {},
): Promise<void> {
  const { lifecycle } = options
  if (error instanceof IncompleteInstallation) {
    renderIncompleteInstallation(error, machine, lifecycle, options.fields)
    return
  }
  // What its command knows of a call that can change something, beside how it failed.
  const effect =
    error instanceof EffectFailure
      ? effectNotes(error)
      : options.sent?.reads === true
        ? readNotes(error)
        : (options.notes ?? passedOnNotes(error, options.sent))
  const sent = sentCall(error)
  const refused = refusedBy(sent, lifecycle)
  error = failureOf(error)
  // A conflict over the operation is this command's refusal: it ran nothing.
  const conflict =
    error instanceof OperationConflict
      ? error
      : error instanceof ResponseError && operationConflict(error.reason)
        ? new OperationConflict(error)
        : undefined
  if (conflict !== undefined && lifecycle !== undefined) {
    renderOperationConflict(conflict, machine, lifecycle)
    if (debug) printFailureDebug(conflict.refusal, urlArg)
    return
  }
  const refusal = error instanceof OperationConflict ? error.refusal : error
  const failure = classifyFailure(refusal)
  const notes = lifecycle === undefined ? effect : lifecycleFailureNotes(lifecycle, refusal)
  renderFailure(failure, {
    machine,
    url: urlArg,
    fields: { ...options.fields, ...notes?.fields },
    notes,
    callable: sent?.callable,
    refused,
    guards: lifecycle?.guards,
  })
  if (!machine) {
    if (notes?.hint !== undefined) log.dim(`  ${notes.hint}`)
    for (const line of notes?.lines ?? []) log.dim(`  ${line}`)
  }
  if (debug) printFailureDebug(error, urlArg)
}

/** What the command that failed knows of the call it sent, when it states it. */
function sentCall(error: unknown): SentCall | undefined {
  return error instanceof EffectFailure || error instanceof RecordedFailure ? error.sent : undefined
}

/**
 * Whose refusal a failure is, the one place that decides it: an install or uninstall command's,
 * whatever it read, or a call's to the install or uninstall operation, its answer or the record of
 * its Execution, is the Kernel's install operations'; any other is another call's. A repair session
 * signal is answered as any signal of an Execution is, so it is another call's.
 */
function refusedBy(sent: SentCall | undefined, lifecycle: LifecycleContext | undefined): Refused {
  return lifecycle !== undefined || (sent !== undefined && installationCall(sent))
    ? 'installation'
    : 'call'
}

/**
 * Present a result read whose Execution has not ended: a neutral note, not a failure, and the
 * commands that wait for its outcome and read its status. `--json` keeps the Kernel's refusal on
 * stderr and adds `execution`, the `state` that was read, `follow` and `observe`.
 */
export async function renderPendingResult(
  { refusal, state }: ExecutionPending,
  pending: PendingFollowUp,
  machine: boolean,
  debug = false,
): Promise<void> {
  const { execution, follow, observe, waited } = pending
  if (machine) {
    await formatKernelError(refusal, true, undefined, debug, {
      fields: { execution, ...(state === undefined ? {} : { state }), follow, observe },
    })
    return
  }
  log.info(pendingSentence(execution, state, waited))
  log.dim(`  Wait for it: ${follow}`)
  log.dim(`  Read its status: ${observe}`)
}

type FailureDiagnostic =
  | {
      readonly kind: 'simple'
      readonly code: string
      readonly message: string
      readonly hint?: string
      readonly details?: Readonly<Record<string, unknown>>
    }
  | {
      readonly kind: 'response'
      readonly code: number
      readonly message: string
      readonly reason?: unknown
      /** INSTANCE_UNCERTIFIED: no validation covers the Instance's data, so nothing was read. */
      readonly uncertified?: true
    }
  | {
      readonly kind: 'transport'
      readonly code: 'CONNECTION_ERROR' | 'DISCONNECTED' | 'TIMEOUT' | 'TRANSPORT_ERROR'
      readonly message: string
      readonly phase: TransportError['phase']
      readonly context: TransportContext
    }

export function classifyFailure(error: unknown): FailureDiagnostic {
  // Received data this CLI's decoder refused, wherever it was decoded: typed, never internal.
  const typed = error instanceof AstraleError ? error : unreadableData(error)
  if (typed !== undefined) return simple(typed.code, typed.message, typed.hint, typed.details)
  if (error instanceof TransportError) {
    return {
      kind: 'transport',
      code: lifecycleCode(error.phase),
      message: error.message,
      phase: error.phase,
      context: error.context,
    }
  }
  if (error instanceof ResponseError) {
    return {
      kind: 'response',
      code: error.code,
      message: error.message,
      ...(error.reason === undefined ? {} : { reason: error.reason }),
      ...(isInstanceUncertified(error) ? { uncertified: true } : {}),
    }
  }
  if (error instanceof SessionError) return simple(lifecycleCode(error.failure), error.message)
  if (error instanceof ProtocolError) return simple('PROTOCOL_ERROR', error.message)
  if (error instanceof NodeUnavailableError)
    return simple(
      'NODE_UNAVAILABLE',
      error.message,
      'Check the instance and identity (-i/--as). Missing and inaccessible nodes have the same result; a Path also requires access to its intermediate nodes and edges.',
    )
  if (error instanceof PathError) return simple('PATH_INVALID', error.message, pathHint(error))
  if (error instanceof AuthValueError) return simple('AUTH_VALUE_INVALID', error.message)
  if (error instanceof ClientError) return simple('CLIENT_ERROR', error.message)
  return simple('UNEXPECTED_ERROR', 'The CLI encountered an unexpected internal failure.')
}

type TransportCode = Extract<FailureDiagnostic, { kind: 'transport' }>['code']

function lifecycleCode(value: TransportError['phase']): TransportCode
function lifecycleCode(value: SessionFailure): string
function lifecycleCode(value: TransportError['phase'] | SessionFailure): string {
  if (value === 'connect') return 'CONNECTION_ERROR'
  if (value === 'timeout') return 'TIMEOUT'
  if (value === 'closed') return 'DISCONNECTED'
  return value === 'cancelled' ? 'CANCELLED' : 'TRANSPORT_ERROR'
}

const simple = (
  code: string,
  message: string,
  hint?: string,
  details?: Readonly<Record<string, unknown>>,
): FailureDiagnostic => ({
  kind: 'simple',
  code,
  message,
  ...(hint === undefined ? {} : { hint }),
  ...(details === undefined ? {} : { details }),
})

/** What surrounds one failure: the output it goes to, and what its command knows of the request. */
interface Presentation {
  readonly machine: boolean
  readonly url: string
  readonly fields: Readonly<Record<string, unknown>>
  /** What the command that sent the request adds after the failure, if it does. */
  readonly notes: FailureNotes | undefined
  /** The Path of the callable the request called, when its command states it. */
  readonly callable: string | undefined
  /** Whose refusal it is, as {@link refusedBy} decides it. */
  readonly refused: Refused
  /** What the request expected, when it is an install. */
  readonly guards: RequestGuards | undefined
}

function renderFailure(failure: FailureDiagnostic, shown: Presentation): void {
  if (failure.kind === 'transport') return renderTransport(failure, shown)
  if (failure.kind === 'response') return renderResponse(failure, shown)
  const { machine, fields, notes } = shown
  if (machine)
    return writeRaw({
      ...fields,
      error: failure.code,
      message: failure.message,
      hint: joined(failure.hint, notes?.hint),
      details: failure.details,
    })
  log.error(`${chalk.bold(failure.code)}: ${failure.message}`)
  // The recorded failure of an Execution a plain call waited for.
  const refusal = schemaRefusal(shown.refused, failure.code, failure.details)
  for (const fact of refusal.facts) log.dim(`  ${fact}`)
  if (refusal.hint) log.dim(`  ${refusal.hint}`)
  if (failure.hint) log.dim(`  ${failure.hint}`)
}

function renderTransport(
  failure: Extract<FailureDiagnostic, { kind: 'transport' }>,
  { machine, url, fields, notes }: Presentation,
): void {
  if (machine) {
    writeRaw({
      ...fields,
      error: failure.code,
      message: failure.message,
      phase: failure.phase,
      transport: failure.context,
      ...(url === '' ? {} : { url }),
      ...(notes?.hint === undefined ? {} : { hint: notes.hint }),
    })
    return
  }
  log.error(`${chalk.bold(failure.code)}: ${failure.message}`)
  if (url) log.dim(`  target: ${url}`)
  log.dim(`  phase: ${failure.phase}`)
  // Lines of its own say what to do now: none of them is to send a new request and wait longer.
  if (notes !== undefined && notes.lines.length > 0) return
  if (failure.phase === 'connect') log.dim('  Check the target and run `astrale status`.')
  else if (failure.phase === 'timeout') log.dim('  Try increasing `--timeout`.')
  else if (
    notes === undefined &&
    failure.context.kind === 'invocation' &&
    failure.context.delivery === 'unknown'
  )
    log.dim('  Delivery is unknown; do not automatically retry a mutating call.')
}

/** The hints of one `--json` failure, as its one `hint`. */
function joined(...hints: readonly (string | undefined)[]): string | undefined {
  const said = hints.filter((hint) => hint !== undefined)
  return said.length === 0 ? undefined : said.join(' ')
}

/**
 * INSTANCE_UNCERTIFIED (kernel#2266): a break-glass release left data the active Schema may refute,
 * and the read met it. The Kernel refuses every such read until an operator validates the Instance,
 * so the CLI sends it once and never again.
 */
const INSTANCE_UNCERTIFIED_HINT =
  'Ask the Host operator to certify this Instance. The other way is for root to install its active release with --validation-scope full, which reads all of the stored data; ask the Host operator before you run it on a large Instance. Either lifts the mark. The Kernel refuses this read until then, so it was sent once and not retried.'

function renderResponse(
  failure: Extract<FailureDiagnostic, { kind: 'response' }>,
  { machine, fields, notes, callable, refused, guards }: Presentation,
): void {
  const uncertified = failure.uncertified === true
  const code = reasonCode(failure.reason)
  const issues = functionInputIssues(failure.reason)
  const unknown = notes?.unknown === true
  const removalHint = unknown ? undefined : schemaDataRemovalHint(failure.reason)
  const addressNotPublic = !unknown && code === 'SCHEMA_DOMAIN_ADDRESS_NOT_PUBLIC'
  const refusal = schemaRefusal(
    refused,
    code,
    (failure.reason as { details?: unknown } | undefined)?.details,
    guards,
    unknown,
  )
  const message = addressNotPublic
    ? ADDRESS_NOT_PUBLIC_HINT
    : removalHint && !machine
      ? 'Existing business data still uses schema definitions being removed.'
      : notes?.harmless === true && failure.code === OUTCOME_UNKNOWN && !machine
        ? NO_OUTCOME
        : failure.message
  const hint = uncertified
    ? INSTANCE_UNCERTIFIED_HINT
    : receiptRefused(failure.reason)
      ? RECEIPT_REFUSED_HINT
      : code === 'FUNCTION_INPUT_INVALID' && (machine || issues.length === 0)
        ? 'Use `astrale introspect <path>` to see the callable input.'
        : unreadQuery(failure.reason)
          ? 'Run `astrale query --help` for the Query v7 grammar and examples.'
          : (removalHint ??
            (failure.code === CREDENTIAL_REFUSED
              ? CREDENTIAL_REFUSED_HINT
              : code === 'EXECUTION_PENDING'
                ? 'The Execution has not ended yet: wait for it with --wait (up to --timeout), or read its status.'
                : addressNotPublic
                  ? undefined
                  : (refusal.hint ?? scheduleRefusalHint(failure, callable))))
  if (machine) {
    const said = joined(hint, notes?.hint)
    writeRaw({
      ...fields,
      error: 'RESPONSE_ERROR',
      code: failure.code,
      message,
      ...(failure.reason === undefined ? {} : { reason: failure.reason }),
      ...(said === undefined ? {} : { hint: said }),
    })
    return
  }
  const label = uncertified
    ? 'INSTANCE_UNCERTIFIED'
    : addressNotPublic
      ? 'SCHEMA_DOMAIN_ADDRESS_NOT_PUBLIC'
      : removalHint
        ? 'DATA_MIGRATION_REQUIRED'
        : `RESPONSE_ERROR(${failure.code})`
  log.error(`${chalk.bold(label)}: ${message}`)
  if (code && !addressNotPublic && !removalHint && !uncertified) log.dim(`  reason: ${code}`)
  for (const issue of issues)
    console.log(
      chalk.red(`  ${issue.path || '<input>'}: ${issue.message} (${chalk.dim(issue.code)})`),
    )
  const repair = queryInputRepair(failure.reason)
  if (repair?.phase === 'plan') log.dim(`  ${repair.path ?? '/'}  ${repair.issue}`)
  else if (repair?.phase === 'limit')
    log.dim(`  ${repair.path ?? '/'}  ${repair.limit} limit ${repair.actual}/${repair.maximum}`)
  else if (repair) log.dim(`  ${repair.path}  ${repair.phase} input`)
  for (const fact of refusal.facts) log.dim(`  ${fact}`)
  if (hint) log.dim(`  ${hint}`)
}

const writeRaw = (payload: Record<string, unknown>): void =>
  void process.stderr.write(`${JSON.stringify(payload)}\n`)
