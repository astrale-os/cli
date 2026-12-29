import type {
  Installation,
  InstallResult,
  SchemaApi,
  Uninstallation,
  UninstallReceipt,
} from '@astrale-os/sdk/client/schema'
import type { ClientSession } from '@astrale-os/sdk/client/session'
import type { NodeId } from '@astrale-os/sdk/graph/node'

import { ResponseError, TransportError } from '@astrale-os/sdk/client'
import { createSchema } from '@astrale-os/sdk/client/schema'

import type { OperationRecovery } from './command'

import { shellCommand } from '../lib/shell-command'
import { log } from '../lib/terminal/log'
import { notSent, type FailureNotes } from './effect'
import { executionResultCommand, executionStatusCommand } from './execution'
import {
  askUntilEnded,
  boundedReads,
  notStartedYet,
  ReadEnded,
  runLost,
  WAIT_ENDED,
} from './outcome'
import {
  conflictDetails,
  migrationRequirements,
  migrationRules,
  operationConflict,
  reasonCode,
  requestState,
  schemaRefusal,
  type MigrationRequirement,
  type MigrationRule,
  type MigrationRules,
  type RequestGuards,
  type RequestState,
  type SchemaRefusal,
} from './reasons'
import { DEFAULT_TIMEOUT_MS } from './timeouts'

/** A successful call can still describe an unfinished or rejected installation. */
export class IncompleteInstallation extends Error {
  constructor(
    readonly installation: Installation | Uninstallation,
    readonly kind: 'install' | 'uninstall' = 'install',
  ) {
    super(`Installation ${installation.execution} is ${installation.status.state}.`)
  }
}

/**
 * Exit status of a Kernel command that failed: 2 when its durable install or uninstall Execution
 * ended `failed` (the Kernel refused it inside its run, and its error and report say why), 5 when
 * the Kernel refused it as a conflict over its operation or while another schema change holds the
 * Instance (the client spec's conflict code), else 1.
 */
export function failureExitCode(error: unknown): 1 | 2 | 5 {
  if (
    error instanceof OperationConflict ||
    (error instanceof ResponseError && reasonCode(error.reason) === 'SCHEMA_CHANGE_ACTIVE')
  ) {
    return 5
  }
  return error instanceof IncompleteInstallation &&
    error.installation.status.outcome?.kind === 'failed'
    ? 2
    : 1
}

export function installationResult(installation: Installation): InstallResult
export function installationResult(
  installation: Uninstallation,
  kind: 'uninstall',
): UninstallReceipt
export function installationResult(
  installation: Installation | Uninstallation,
  kind: 'install' | 'uninstall' = 'install',
): InstallResult | UninstallReceipt {
  if (installation.status.outcome?.kind !== 'completed' || installation.result === undefined) {
    throw new IncompleteInstallation(installation, kind)
  }
  return installation.result
}

/** The install and uninstall syscalls, as `announcingLifecycle` binds them. */
export type Lifecycle = Pick<SchemaApi, 'install' | 'uninstall'>

/**
 * The install and uninstall syscalls of one Session. The Client tells `started` the Execution the
 * Kernel answered, with its replay marker, before it waits for its outcome (`onStarted`).
 * A command interrupted while it waits, or that cannot read the outcome, still knows which
 * Execution the Kernel recorded.
 */
export function announcingLifecycle(
  session: Pick<ClientSession, 'dispatch'>,
  started: (execution: NodeId, replayed?: boolean) => void,
): Lifecycle {
  const dispatch = boundedReads((call, options) => session.dispatch(call, options))
  const schema = createSchema(
    async (call, options) => {
      // Of the calls the lifecycle sends, only the read of an outcome asks for a wait.
      const { waitMs } = (call.input ?? {}) as { readonly waitMs?: unknown }
      return typeof waitMs === 'number'
        ? askUntilEnded(waitMs, options?.timeoutMs, (left, timeoutMs) =>
            dispatch(
              { ...call, input: { waitMs: left } } as typeof call,
              timeoutMs === undefined ? options : { ...options, timeoutMs },
            ),
          )
        : dispatch(call, options)
    },
    // Only the lifecycle syscalls are exposed: the introspection limits bound nothing here.
    { maximumReleaseBytes: 1, maximumBundleBytes: 1 },
  )
  return Object.freeze({
    install: (request, options) =>
      schema.install(request, { ...options, onStarted: started }).catch(readFailure),
    uninstall: (request, options) =>
      schema.uninstall(request, { ...options, onStarted: started }).catch(readFailure),
  })
}

/** The failure of a read whose time passed is what the Kernel, or its silence, last said. */
function readFailure(error: unknown): never {
  throw error instanceof ReadEnded ? error.last : error
}

/** What an install or uninstall command knows of its operation beside how it ended. */
export interface LifecycleContext {
  readonly lifecycle: 'install' | 'uninstall'
  readonly recovery: OperationRecovery
  /**
   * The request sent is the one saved when the operation was first sent: nothing was read or
   * planned again, and how this send fails says nothing of the first one.
   */
  readonly savedRequest?: true
  /** What the request expected of the Domains it names. */
  readonly guards?: RequestGuards
  /** How many Domains the request names. */
  readonly entries?: number
  /** The install opens a Root maintenance session. */
  readonly maintenance?: true
  /** The install was only asked about: its command says itself that nothing was installed. */
  readonly dryRun?: true
  /** The Execution the Kernel answered for the operation; absent when it never answered one. */
  readonly started?: NodeId
  /** The Kernel's `replayed` marker on that answer, as it sent it; absent when it sent none. */
  readonly replayed?: boolean
}

/**
 * The one line that says the operation's answer is an Execution the Kernel had already recorded, only
 * when it marked it `replayed`: with its recorded outcome once `status` ended, even when its
 * Execution node was deleted since. The marker says nothing of its run: an Execution whose answer
 * was lost can have been started by this very call.
 */
export function replayLine(
  context: LifecycleContext,
  status?: { readonly state: string; readonly outcome?: unknown },
): string | undefined {
  const { replayed, started, recovery } = context
  if (started === undefined || replayed !== true) return undefined
  const recorded = `Operation ${recovery.operation} was already recorded as ${started}`
  if (status?.state === 'deleted') {
    return `${recorded}, deleted since: this is its recorded outcome.`
  }
  const ended =
    status?.outcome !== undefined ||
    ['completed', 'failed', 'cancelled'].includes(status?.state ?? '')
  return ended
    ? `${recorded}: this is its recorded outcome.`
    : `${recorded}: nothing was recorded again.`
}

/**
 * What `--json` says of the answer to an operation: `replayed`, the Kernel's marker as it sent it,
 * never inferred, and `savedRequest`, that the request sent was the saved one.
 */
export function answerMembers(context: LifecycleContext): {
  readonly replayed?: boolean
  readonly savedRequest?: true
} {
  return {
    ...(context.replayed === undefined ? {} : { replayed: context.replayed }),
    ...(context.savedRequest === undefined ? {} : { savedRequest: context.savedRequest }),
  }
}

/**
 * Present an install or uninstall the operator interrupted while the command waited: stopping this
 * process cancels nothing on the Kernel. Once the Kernel answered, the output names
 * the Execution and the commands that wait for it and read it; before, its outcome is unknown.
 */
export function renderInterruptedWait(context: LifecycleContext, machine: boolean): void {
  const { lifecycle, recovery, started } = context
  if (started === undefined) {
    const message = `Interrupted before the Kernel answered the ${lifecycle}.`
    const { fields, lines } = unknownOutcome(context)
    if (machine) {
      process.stderr.write(`${JSON.stringify({ error: 'INTERRUPTED', message, ...fields })}\n`)
      return
    }
    log.warn(message)
    for (const line of lines) log.dim(`  ${line}`)
    return
  }
  const observe = executionStatusCommand(started, recovery.target)
  const follow = executionResultCommand(started, recovery.target)
  if (machine) {
    process.stderr.write(
      `${JSON.stringify({
        error: 'INTERRUPTED',
        message: `Stopped waiting: the Kernel recorded the ${lifecycle}, and stopping here does not cancel it.`,
        execution: started,
        ...answerMembers(context),
        lifecycle,
        operation: recovery.operation,
        observe,
        follow,
      })}\n`,
    )
    return
  }
  log.warn(
    `Stopped waiting: the Kernel recorded the ${lifecycle} as ${started}, and stopping here does not cancel it.`,
  )
  const replayed = replayLine(context)
  if (replayed !== undefined) log.dim(`  ${replayed}`)
  log.dim(`  operation: ${recovery.operation}`)
  log.dim(`  Wait for it: ${follow}`)
  log.dim(`  Read this run: ${observe}`)
}

/** The commands a Root maintenance session accepts while it awaits its next command. */
function sessionCommands(installation: Installation, recovery: OperationRecovery) {
  const { execution, status } = installation
  const target = recovery.target ?? []
  return {
    observe: executionStatusCommand(execution, target),
    ...(status.detail?.command === undefined
      ? {}
      : {
          apply: shellCommand(['astrale', 'domain', 'installation', 'apply', execution, ...target]),
        }),
    cancel: shellCommand(['astrale', 'execution', 'cancel', execution, ...target]),
  }
}

/**
 * The `--json` answer of an install that opened a Root maintenance session awaiting its next
 * command: its Execution and status, the operation, and the commands the session accepts.
 */
export function openSessionReport(
  installation: Installation,
  context: LifecycleContext,
): Readonly<Record<string, unknown>> {
  const { recovery } = context
  return {
    execution: installation.execution,
    lifecycle: 'install',
    status: installation.status,
    ...answerMembers(context),
    operation: recovery.operation,
    ...sessionCommands(installation, recovery),
  }
}

/**
 * Present a Root maintenance session that awaits its next command, what `install --mode
 * maintenance` asked for: its id, the command index it awaits, that the Instance is closed to other
 * callers meanwhile, and the commands it accepts.
 */
export function renderOpenSession(installation: Installation, context: LifecycleContext): void {
  const { recovery } = context
  const command = installation.status.detail?.command
  const { observe, apply, cancel } = sessionCommands(installation, recovery)
  log.success(
    `Maintenance session ${installation.execution} awaits ${command === undefined ? 'Root' : `command ${command}`} (operation ${recovery.operation})`,
  )
  const replayed = replayLine(context, installation.status)
  if (replayed !== undefined) log.dim(`  ${replayed}`)
  log.dim(
    '  The Instance is closed to other callers until the session applies its target or cancels.',
  )
  log.dim('  Repair the data as Root, then:')
  log.dim(`  Read it:  ${observe}`)
  if (apply !== undefined) log.dim(`  Apply:    ${apply}`)
  log.dim(`  Cancel:   ${cancel} (attempts to return to the source schema)`)
}

/**
 * Whether an Execution can still end by itself: it has no outcome, its engine did not pause it after
 * its retries and still holds its run or is yet to start it. The command stopped waiting for it (`--no-wait`, or its deadline), which is not a failure.
 */
export function stillRunning(status: Installation['status'] | Uninstallation['status']): boolean {
  return (
    status.outcome === undefined &&
    status.state !== 'paused' &&
    status.state !== 'deleted' &&
    !runLost(status.state)
  )
}

/**
 * The `--json` answer of an install or uninstall still running when the command stopped waiting:
 * its Execution and status, the operation, and the commands that follow it. No `changed`: nothing
 * is installed yet.
 */
export function runningReport(
  installation: Installation | Uninstallation,
  context: LifecycleContext,
): Readonly<Record<string, unknown>> {
  const { lifecycle, recovery } = context
  const { execution, status } = installation
  return {
    execution,
    lifecycle,
    status,
    ...answerMembers(context),
    operation: recovery.operation,
    observe: executionStatusCommand(execution, recovery.target),
    follow: executionResultCommand(execution, recovery.target),
  }
}

/**
 * Present an install or uninstall still running when the command stopped waiting, `--no-wait` or
 * its deadline: it continues on the Kernel, and the commands that follow it.
 */
export function renderRunning(
  installation: Installation | Uninstallation,
  context: LifecycleContext,
  waited: boolean,
): void {
  const { lifecycle, recovery } = context
  const { execution, status } = installation
  const name = lifecycle === 'install' ? 'Installation' : 'Uninstallation'
  const stopped = waited ? WAIT_ENDED : '--no-wait returned without waiting.'
  log.info(
    notStartedYet(status.state)
      ? `${name} ${execution} has not started yet: the Kernel recorded it, and ${stopped}`
      : status.state === 'running'
        ? `${name} ${execution} ${waited ? 'still runs' : 'runs'} on the Kernel: ${stopped}`
        : `${name} ${execution} has not ended yet: ${stopped}`,
  )
  log.dim(
    `  execution: ${execution} (${status.state}${status.detail === undefined ? '' : `; ${status.detail.phase}`})`,
  )
  const replayed = replayLine(context, status)
  if (replayed !== undefined) log.dim(`  ${replayed}`)
  log.dim(`  operation: ${recovery.operation}`)
  log.dim(`  Wait for it: ${executionResultCommand(execution, recovery.target)}`)
  log.dim(`  Read this run: ${executionStatusCommand(execution, recovery.target)}`)
}

/** What each install class did to the stored data, as one completed install reports it. */
const CLASSES: Readonly<Record<string, string>> = {
  noop: 'nothing to change',
  immediate: 'applied at once, without reading the data',
  revalidate: 'the data was revalidated before the activation',
}

/**
 * One line naming the Execution that completed an install or uninstall and, for an install, its
 * class: `noop`, `immediate` or `revalidate`, with the pages a revalidation read.
 */
export function completedExecutionLine(installation: Installation | Uninstallation): string {
  const detail = installation.status.detail
  const meaning = detail?.class === undefined ? undefined : CLASSES[detail.class]
  const pages =
    detail?.class === 'revalidate' && detail.progress !== undefined
      ? `, ${detail.progress.pages} ${detail.progress.pages === 1 ? 'page' : 'pages'}`
      : ''
  return detail?.class === undefined
    ? `execution: ${installation.execution}`
    : `execution: ${installation.execution} (${detail.class}: ${meaning ?? detail.class}${pages})`
}

const DONE = { install: 'installed', uninstall: 'uninstalled' } as const

/** The recorded end of a change that had stopped, which the Kernel ended itself: no refusal. */
export const STOPPED = 'SCHEMA_CHANGE_TIMED_OUT'

/**
 * Present an install or uninstall that ended without a result, from its admitted Execution status:
 * what happened, whether its operation is used, and what to run next. An Execution that ended
 * (failed or cancelled) used its operation for good, so a new attempt needs a fresh operation.
 * `--json` keeps the status and the operation, and adds `observe`, and `fresh` once it ended.
 */
export function renderIncompleteInstallation(
  error: IncompleteInstallation,
  machine: boolean,
  context?: LifecycleContext,
  fields: Readonly<Record<string, unknown>> = {},
): void {
  const { execution, status } = error.installation
  const outcome = status.outcome
  const failure = outcome?.kind === 'failed' ? outcome.error : undefined
  const lost = outcome === undefined && runLost(status.state)
  const code =
    failure?.code ??
    (outcome?.kind === 'cancelled'
      ? 'INSTALLATION_CANCELLED'
      : lost
        ? 'INSTALLATION_EXPIRED'
        : 'INSTALLATION_PENDING')
  const message = failure?.message ?? error.message
  const recovery = context?.recovery
  const observe = executionStatusCommand(execution, recovery?.target)
  const ended = outcome !== undefined
  // Sent again as it was, that one ends the same way: its hint says what to change.
  const { cause } = (failure?.details ?? {}) as { readonly cause?: unknown }
  const fresh = ended && cause !== 'VALIDATION_CANNOT_RESUME' ? recovery?.fresh : undefined
  const replayed = context === undefined ? undefined : replayLine(context, status)
  const guards = context === undefined ? undefined : recordedGuards(context)
  const refusal = schemaRefusal('installation', failure?.code, failure?.details, guards)
  const expired = lost ? expiredLines(execution, context) : []
  const hint = lost ? expired.join(' ') : refusal.hint
  if (machine) {
    process.stderr.write(
      `${JSON.stringify({
        ...fields,
        error: code,
        message,
        execution,
        lifecycle: error.kind,
        status,
        ...(context === undefined ? {} : answerMembers(context)),
        ...(recovery === undefined ? {} : { operation: recovery.operation, observe }),
        ...(fresh === undefined ? {} : { fresh }),
        ...(hint === undefined ? {} : { hint }),
      })}\n`,
    )
    return
  }
  // A replayed end is the one recorded when the operation ran: the data may have changed since.
  const explained =
    failure === undefined
      ? undefined
      : explainFailure(error.kind, failure, refusal, recovery?.fresh, replayed !== undefined)
  log.error(`${code}: ${explained?.message ?? message}`)
  for (const line of explained?.lines ?? []) log.dim(`  ${line}`)
  for (const line of expired) log.dim(`  ${line}`)
  if (replayed !== undefined) log.dim(`  ${replayed}`)
  if (outcome?.kind === 'failed' && context?.dryRun !== true) {
    log.dim(
      outcome.error.code === STOPPED
        ? `  The Kernel ended the ${error.kind}, which had not committed: nothing was ${DONE[error.kind]}.`
        : `  The ${error.kind} ran and was refused: nothing was ${DONE[error.kind]}.`,
    )
  } else if (outcome?.kind === 'cancelled') {
    log.dim(`  The ${error.kind} was cancelled: nothing was ${DONE[error.kind]}.`)
  }
  log.dim(
    `  execution: ${execution} (${status.state}${status.detail === undefined ? '' : `; ${status.detail.phase}`})`,
  )
  if (status.detail?.phase === 'awaiting') {
    log.dim(
      `  Repair session is waiting for command:${status.detail.command}. Read its status before applying or cancelling.`,
    )
  }
  if (recovery !== undefined && replayed === undefined && context?.dryRun !== true) {
    log.dim(
      ended
        ? `  operation: ${recovery.operation} is used: this ${outcome.kind === 'failed' ? 'failure' : 'cancellation'} is its final outcome.`
        : `  operation: ${recovery.operation}`,
    )
  }
  if (!lost) log.dim(`  Read this run: ${observe}`)
  if (fresh !== undefined)
    log.dim(`  ${context?.dryRun ? 'Ask again' : 'Try again with a fresh operation'}: ${fresh}`)
}

/**
 * What an expired install or uninstall leaves to do, in four sentences at most. Nothing runs it when
 * its status is read, but on some released Kernels it can read so for a moment while another release
 * takes it over, then run again: its status is read again before anything ends it. Until it ends it
 * can hold the schema change of the Instance. Some of them refuse to cancel what nothing runs, and
 * the Kernel's own end, 12 hours after the request, leaves a maintenance session alone.
 */
function expiredLines(execution: NodeId, context: LifecycleContext | undefined): readonly string[] {
  const target = context?.recovery.target ?? []
  const list = shellCommand(['astrale', 'domain', 'list', ...target])
  const lines = [
    `Nothing runs it now and no outcome is recorded, so whether it changed the Instance is not known: check with ${list}`,
    `Some Kernel releases start such a run again by themselves: read it again in a few minutes with ${executionStatusCommand(execution, target)}`,
  ]
  if (context?.maintenance === true) {
    return [
      ...lines,
      'If it is still expired then, its session can hold the Instance closed to other callers: the Host operator can end it.',
    ]
  }
  const cancel = shellCommand(['astrale', 'execution', 'cancel', execution, ...target])
  return [
    ...lines,
    `Only if it is still expired then, end it, as it can keep every other install or uninstall from starting: ${cancel}`,
    'The Kernel normally ends it by itself within about 12 hours, also where it refuses that.',
  ]
}

/** The request an operation conflict names, as far as this command could read its Execution. */
export interface ConflictingRequest {
  readonly execution: string
  readonly lifecycle?: 'install' | 'uninstall'
  /** The mode an install was requested in. */
  readonly mode?: string
  readonly state?: string
  /** How its Execution ended, as the Kernel recorded it; absent while it has not ended. */
  readonly outcome?: Installation['status']['outcome'] | Uninstallation['status']['outcome']
  /** It was ended without keeping its request, and its Execution deleted: this one may be the same. */
  readonly unkept?: true
}

/**
 * An install or uninstall the Kernel refused because its operation id already names another
 * request of its principal: a refusal of this command, which ran nothing. `other` is that request,
 * when the Kernel named its Execution.
 */
export class OperationConflict extends Error {
  constructor(
    readonly refusal: ResponseError,
    readonly other?: ConflictingRequest,
  ) {
    super(refusal.message)
  }
}

/**
 * The failure an install or uninstall call ended with, an operation conflict made an
 * {@link OperationConflict} that reads the Execution it names: an install names its mode, an
 * uninstall none, unless its node was deleted. The reads take what is left of --timeout, `left`.
 * Any other failure is returned as it is.
 */
export async function conflictFailure(
  error: unknown,
  schema: Pick<SchemaApi, 'installation' | 'uninstallation'>,
  left?: () => number,
): Promise<unknown> {
  if (!(error instanceof ResponseError) || !operationConflict(error.reason)) return error
  const named = conflictDetails(error.reason)
  if (named.execution === undefined) return new OperationConflict(error)
  const execution = named.execution as NodeId
  // Nothing of it is left to read or to wait for.
  if (named.unkept === true) return new OperationConflict(error, { ...named, execution })
  // Without --timeout, a lost answer is asked again once, in half the time.
  const times = left === undefined ? [DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS / 2] : [left]
  let silent = false
  const read = async (reads: {
    readonly status: (
      execution: NodeId,
      options: { readonly timeoutMs: number },
    ) => Promise<Pick<ConflictingRequest, 'outcome' | 'state'>>
  }) => {
    for (const time of silent ? [] : times) {
      const timeoutMs = typeof time === 'number' ? time : Math.max(1, time())
      try {
        const { state, outcome } = await reads.status(execution, { timeoutMs })
        return { state, ...(outcome === undefined ? {} : { outcome }) }
      } catch (error) {
        if (!(error instanceof TransportError)) return undefined
      }
    }
    silent = true
    return undefined
  }
  if (named.mode !== undefined) {
    return new OperationConflict(error, {
      execution,
      lifecycle: 'install',
      mode: named.mode,
      ...(await read(schema.installation)),
    })
  }
  const status = (await read(schema.uninstallation)) ?? (await read(schema.installation))
  return new OperationConflict(error, {
    execution,
    ...(status === undefined || status.state === 'deleted'
      ? {}
      : { lifecycle: 'uninstall' as const }),
    ...status,
  })
}

/**
 * What the request an Execution recorded expected. The Kernel takes a request under a used operation
 * for the recorded one whatever the order of its Domains, and counts them in the recorded order: the
 * address of one among several is known only when this request is the recorded one.
 */
function recordedGuards({ guards, recovery, replayed }: LifecycleContext) {
  if (guards?.addresses === undefined) return guards
  const { addresses, ...expected } = guards
  const own = recovery.named !== true || replayed === false || addresses.length === 1
  return own ? guards : expected
}

/** The request an operation names: its Execution, then what it is, when known. */
function requestLabel({ execution, lifecycle, mode }: ConflictingRequest): string {
  const kind = mode === undefined ? lifecycle : `${mode} install`
  return kind === undefined ? execution : `${kind} ${execution}`
}

/** How the request an operation names ended, in the past tense, or how it stands. */
function recordedOutcome({ state, outcome }: ConflictingRequest): string {
  switch (outcome?.kind) {
    case 'completed':
      return 'it completed'
    case 'failed':
      return `it failed (${outcome.error.code}: ${outcome.error.message.replace(/\.$/u, '')})`
    case 'cancelled':
      return 'it was cancelled'
    default:
      return state === undefined
        ? 'its outcome could not be read'
        : state === 'deleted'
          ? 'its Execution was deleted'
          : `it is ${state}`
  }
}

/**
 * Present an operation conflict as the refusal of this command: the operation is already recorded
 * with another request, how that one ended, and that nothing started now. One the Kernel kept no
 * request of is not called another: it can be this very request, sent before. Only once it ended is a
 * fresh operation the way on: until then that request can still change the Instance after this one.
 * `--json` keeps the Kernel refusal and adds `conflict`, `observe` and then `fresh`, or `follow`.
 */
export function renderOperationConflict(
  error: OperationConflict,
  machine: boolean,
  context: LifecycleContext,
): void {
  const { lifecycle, recovery } = context
  const { other, refusal } = error
  const code = reasonCode(refusal.reason) ?? 'SCHEMA_OPERATION_CONFLICT'
  const unkept = other?.unkept === true
  const message = unkept
    ? `Operation ${recovery.operation} names a change that was ended without keeping its request, and whose Execution was deleted since. Nothing was started now.`
    : `Operation ${recovery.operation} is already recorded with another request` +
      (other === undefined ? '' : `, ${requestLabel(other)}: ${recordedOutcome(other)}`) +
      '. Nothing was started now.'
  const observe =
    other === undefined ? undefined : executionStatusCommand(other.execution, recovery.target)
  const ended = unkept || other?.outcome !== undefined || other?.state === 'deleted'
  const follow =
    other === undefined || ended
      ? undefined
      : executionResultCommand(other.execution, recovery.target)
  if (machine) {
    process.stderr.write(
      `${JSON.stringify({
        error: 'RESPONSE_ERROR',
        code: refusal.code,
        message: refusal.message,
        reason: refusal.reason,
        hint: message,
        lifecycle,
        operation: recovery.operation,
        ...answerMembers(context),
        ...(other === undefined ? {} : { conflict: other, observe }),
        ...(ended ? { fresh: recovery.fresh } : {}),
        ...(follow === undefined ? {} : { follow }),
      })}\n`,
    )
    return
  }
  log.error(`${code}: ${message}`)
  if (unkept) {
    log.dim(`  Run this ${lifecycle} with a fresh operation: ${recovery.fresh}`)
    return
  }
  if (observe !== undefined) log.dim(`  Read that request's run: ${observe}`)
  if (ended) {
    log.dim(
      `  If it is not what you asked for, run this ${lifecycle} with a fresh operation: ${recovery.fresh}`,
    )
  } else if (follow === undefined) {
    log.dim(`  Make sure that request ended before you send this ${lifecycle} again.`)
  } else {
    log.dim(`  Wait for it before you send this ${lifecycle} again: ${follow}`)
  }
}

/**
 * The lines a human reads, and the members `--json` adds, after an install or uninstall failed
 * other than by its Execution's outcome: what became of its operation, as {@link requestState}
 * decides it from the failure, and the one command that is right for it.
 */
export function lifecycleFailureNotes(context: LifecycleContext, error: unknown): FailureNotes {
  const state = lifecycleState(context, error)
  switch (state.kind) {
    case 'unsent':
      return notSent(context.lifecycle)
    case 'refused':
      return notStarted(context, state)
    case 'unknown':
      return unknownOutcome(context, state)
    case 'started':
      return startedUnread(context, state.execution)
  }
}

function lifecycleState(context: LifecycleContext, error: unknown): RequestState {
  return requestState(error, {
    ...(context.started === undefined ? {} : { execution: context.started }),
    sentBefore: context.savedRequest === true,
    installation: context.recovery.named === true ? 'named' : 'fresh',
    ...(context.entries === undefined ? {} : { entries: context.entries }),
  })
}

/**
 * Whether a failure leaves nothing to learn of its operation: its Execution ended, the operation is
 * recorded with another request, or nothing of this one ran, nor will unless it is sent again.
 */
export function outcomeKnown(context: LifecycleContext, error: unknown): boolean {
  if (error instanceof OperationConflict) return true
  if (error instanceof IncompleteInstallation) {
    const { state, outcome } = error.installation.status
    return outcome !== undefined || state === 'deleted'
  }
  const { kind } = lifecycleState(context, error)
  return kind === 'refused' || kind === 'unsent'
}

/**
 * The one sentence that says an install or uninstall did not start: only a `refused` state, which
 * {@link requestState} alone makes, lets it be said. That no Execution exists and that an operation
 * this command made is unused is said only of one that recorded nothing. An operation the operator
 * named may already name a request sent elsewhere, so it is kept.
 */
export function notStarted(
  { lifecycle, recovery, dryRun }: LifecycleContext,
  { recordedNothing }: Extract<RequestState, { readonly kind: 'refused' }>,
): FailureNotes {
  const { operation, named } = recovery
  const again = named === true ? recovery.resend : recovery.fresh
  return {
    fields: {
      ...(recordedNothing === true ? { execution: null } : {}),
      lifecycle,
      operation,
      ...(named === true ? { resend: again } : { fresh: again }),
    },
    lines: dryRun
      ? [`Ask again once that is resolved: ${again}`]
      : [
          recordedNothing === true
            ? `Not started: the Kernel refused this ${lifecycle} before creating an Execution, so operation ${operation} was not used.`
            : `Not started: the Kernel refused this ${lifecycle} and ran nothing of it.`,
          `Run it again once that is resolved: ${again}`,
        ],
  }
}

/**
 * An install or uninstall whose outcome is unknown: it may have started, or start later. Only its
 * own operation can tell, and starts it once if it never did; under a fresh operation both can run,
 * in any order. Once the Kernel named the Execution it recorded, that Execution tells.
 */
function unknownOutcome(
  context: LifecycleContext,
  state: Extract<RequestState, { readonly kind: 'unknown' }> = { kind: 'unknown' },
): FailureNotes {
  const { lifecycle, recovery } = context
  const { operation, resend, target } = recovery
  const { execution, startedNothing } = state
  const fields = { lifecycle, operation, ...answerMembers(context), resend }
  if (execution !== undefined) {
    const observe = executionStatusCommand(execution, target)
    const follow = executionResultCommand(execution, target)
    return {
      unknown: true,
      fields: { execution, ...fields, observe, follow },
      lines: [
        `Outcome unknown: the Kernel recorded this ${lifecycle} as ${execution}, and its run may have started.`,
        `operation: ${operation}`,
        `Wait for it: ${follow}`,
        `Read this run: ${observe}`,
      ],
    }
  }
  return {
    unknown: true,
    fields,
    lines: [
      `Outcome unknown: the ${lifecycle} may have started under operation ${operation}.${
        startedNothing === true ? ' This call started nothing; one sent before it may have.' : ''
      }`,
      `Get its outcome, or start it once if it never did: ${resend}`,
    ],
  }
}

function startedUnread(context: LifecycleContext, started: NodeId): FailureNotes {
  const { lifecycle, recovery } = context
  const observe = executionStatusCommand(started, recovery.target)
  const follow = executionResultCommand(started, recovery.target)
  return {
    unknown: true,
    fields: {
      execution: started,
      lifecycle,
      ...answerMembers(context),
      operation: recovery.operation,
      observe,
      follow,
    },
    lines: [
      `The Kernel recorded the ${lifecycle} as ${started}; this command could not read its outcome.`,
      `operation: ${recovery.operation}`,
      `Wait for it: ${follow}`,
      `Read this run: ${observe}`,
    ],
  }
}

/** A failure in the reader's terms: a headline replacing the Kernel's message, and what to do. */
interface ExplainedFailure {
  readonly message: string
  readonly lines: readonly string[]
}

/**
 * A failure in the reader's terms. A `recorded` one is a replayed end: it tells, in the past
 * tense, what the data was when the operation ran.
 */
function explainFailure(
  lifecycle: 'install' | 'uninstall',
  failure: { readonly code: string; readonly message: string; readonly details?: unknown },
  { facts, hint }: SchemaRefusal,
  fresh: string | undefined,
  recorded: boolean,
): ExplainedFailure | undefined {
  if (failure.code !== 'DATA_MIGRATION_REQUIRED') {
    return { message: failure.message, lines: hint === undefined ? facts : [...facts, hint] }
  }
  const requirements = migrationRequirements(failure.details)
  return lifecycle === 'uninstall'
    ? uninstallDataRemains(requirements, recorded)
    : installDataInvalid(migrationRules(failure.details), requirements, fresh, recorded)
}

/** Rules, and offenders of each, a human reads before the status shows them all. */
const SHOWN_RULES = 5
const SHOWN_OFFENDERS = 3

/**
 * An install refused for its stored data. When the data breaks rules of the target schema: which
 * rules, how many facts or values break each, the first of them, and the two ways forward: repair
 * the data and install again, or repair it in a Root maintenance session. When the Kernel could not
 * check the data, nothing says it needs a repair. Its headline replaces the Kernel's message, which
 * says the same less precisely; `--json` keeps that message.
 */
function installDataInvalid(
  { rules, truncated }: MigrationRules,
  requirements: readonly MigrationRequirement[],
  fresh: string | undefined,
  recorded: boolean,
): ExplainedFailure | undefined {
  if (rules.length === 0 && requirements.length === 0) return undefined
  const broken = rules.filter(({ verdict }) => verdict === 'refuted').length
  const migrates = requirements.some((requirement) => !unchecked(requirement))
  if (broken === 0 && !migrates) {
    return installDataUnchecked({ rules, truncated }, requirements, recorded)
  }
  const lines: string[] = []
  if (broken > 0) {
    lines.push(...ruleLines({ rules, truncated }, recorded))
  } else {
    for (const requirement of requirements) {
      lines.push(
        `  ${requirement.subject}: ${requirement.operation} (${requirement.reason})` +
          (requirement.work.observedFacts === undefined
            ? ''
            : `, ${facts(requirement.work.observedFacts)}`),
      )
    }
  }
  lines.push(
    recorded
      ? 'Repair what still breaks them, then install again with a fresh operation.'
      : 'Repair that data, then install again with a fresh operation.',
  )
  if (fresh !== undefined && !fresh.includes('--mode')) {
    lines.push(
      `Or repair it in a Root maintenance session, the Instance closed meanwhile: ${fresh.replace(' --dry-run', '')} --mode maintenance`,
    )
  }
  const count = `${broken}${truncated ? ' or more' : ''}`
  const noun = broken === 1 && !truncated ? 'rule' : 'rules'
  const message =
    broken > 0
      ? recorded
        ? `When it ran, the stored data broke ${count} ${noun} of the new schema:`
        : `The stored data breaks ${count} ${noun} of the new schema:`
      : recorded
        ? 'When it ran, the stored data had to be migrated before the new schema could activate:'
        : 'The stored data must be migrated before the new schema activates:'
  return { message, lines }
}

/** Whether the Kernel stopped before it could judge the data, which then may need no change. */
function unchecked({ operation, reason }: MigrationRequirement): boolean {
  return operation === 'validate-existing' && reason === 'budget-exceeded'
}

/**
 * An install refused because the check of the stored data did not finish: what was not checked and,
 * when a bound of the Host stopped it, who can raise that bound.
 */
function installDataUnchecked(
  report: MigrationRules,
  requirements: readonly MigrationRequirement[],
  recorded: boolean,
): ExplainedFailure {
  const subjects = requirements.flatMap(({ subject, work }) => {
    const limit = bound(work)
    if (limit !== undefined) {
      return [`  ${subject}: more to read than the Host allows one schema change (${limit})`]
    }
    return report.rules.length === 0 ? [`  ${subject}`] : []
  })
  return {
    message: recorded
      ? 'When it ran, the stored data could not be checked in full against the new schema:'
      : 'The stored data could not be checked in full against the new schema:',
    lines: [
      ...ruleLines(report, recorded),
      ...new Set(subjects),
      ...(requirements.some(({ work }) => bound(work) !== undefined)
        ? ['The Host operator must raise that bound, then install again with a fresh operation.']
        : []),
    ],
  }
}

/** The first rules of a report, one line each, then where to read the others. */
function ruleLines({ rules, truncated }: MigrationRules, recorded: boolean): readonly string[] {
  return [
    ...rules.slice(0, SHOWN_RULES).map((rule) => `  ${ruleLine(rule, recorded)}`),
    ...(rules.length > SHOWN_RULES || truncated
      ? ['  and more: the status of the run below lists every rule.']
      : []),
  ]
}

/**
 * One rule: what it requires, how much data breaks it, and the first offenders; as `recorded`
 * when the operation ran, in the past tense.
 */
function ruleLine(rule: MigrationRule, recorded: boolean): string {
  const was = recorded ? 'was ' : ''
  if (rule.verdict === 'undecided') {
    return `${rule.rule}: ${rule.family} rule ${was}not decided${rule.undecided === undefined ? '' : ` (${rule.undecided})`}`
  }
  const count =
    rule.count === undefined
      ? undefined
      : `${rule.count.bound === 'atLeast' ? 'at least ' : ''}${rule.count.value} ${
          rule.count.unit === 'facts'
            ? rule.count.value === 1
              ? 'fact'
              : 'facts'
            : rule.count.value === 1
              ? 'value'
              : 'values'
        }`
  const were = recorded ? (rule.count?.value === 1 ? 'was ' : 'were ') : ''
  const broken =
    rule.family === 'required'
      ? `required, ${was}missing on ${count ?? 'some facts'}`
      : rule.family === 'value'
        ? `${count ?? 'some values'} ${were}not allowed`
        : `${rule.family} rule ${was}broken by ${count ?? 'some facts'}`
  const shown = rule.offenders.slice(0, SHOWN_OFFENDERS)
  const more =
    rule.count?.bound === 'exact' && rule.count.value > shown.length
      ? ` and ${rule.count.value - shown.length} more`
      : rule.truncated || rule.offenders.length > shown.length
        ? ' and more'
        : ''
  return `${rule.rule}: ${broken}${shown.length === 0 ? '' : `: ${shown.join(', ')}${more}`}`
}

/**
 * An uninstall refused because data typed by its Domains remains: how much of which Class, and
 * what removes it, for each reason the Kernel states.
 */
function uninstallDataRemains(
  requirements: readonly MigrationRequirement[],
  recorded: boolean,
): ExplainedFailure | undefined {
  const removals = requirements.filter(({ operation }) => operation === 'remove-facts')
  if (removals.length === 0) return undefined
  const exceeded = removals.some(({ reason }) => reason === 'budget-exceeded')
  return {
    message: exceeded
      ? recorded
        ? 'When it ran, more data of the Domains to uninstall remained than one uninstall deletes.'
        : 'More data of the Domains to uninstall remains than one uninstall deletes.'
      : recorded
        ? 'When it ran, data of the Domains to uninstall remained.'
        : 'Data of the Domains to uninstall remains.',
    lines: [
      ...removals.map(
        (requirement) => `${requirement.subject}: ${remaining(requirement, recorded)}`,
      ),
      ...new Set(removals.flatMap((requirement) => removalStep(requirement, recorded))),
    ],
  }
}

/**
 * What removes the remaining data of one subject. `--destructive` deletes the data of the Domains
 * whatever its size, but neither the Edges that restrict the deletion of a Node they touch, nor
 * more Edges at the removed Nodes than the Host's bound.
 */
function removalStep({ reason, work }: MigrationRequirement, recorded: boolean): readonly string[] {
  const limit = bound(work)
  switch (reason) {
    case 'destructive-change':
      return [
        'A safe uninstall never deletes data: delete it, or uninstall with --destructive to delete it with the Domains.',
      ]
    case 'budget-exceeded':
      return limit === undefined
        ? []
        : [
            `Delete facts of each such Class until at most ${limit} of it remain, then uninstall again.`,
          ]
    case 'restricted-deletion':
      return ['Delete the Edges that restrict a deletion, then uninstall again.']
    case 'foreign-reference':
      return [
        `Data of other Domains ${recorded ? 'referenced' : 'references'} it: delete those references first.`,
      ]
    default:
      return []
  }
}

/** The bound the Kernel stopped at, present only on a requirement whose counts are lower bounds. */
function bound(work: MigrationRequirement['work']): string | undefined {
  const parts = [
    ...(work.maximumFacts === undefined ? [] : [facts(work.maximumFacts)]),
    ...(work.maximumBytes === undefined ? [] : [`${work.maximumBytes} bytes`]),
  ]
  return parts.length === 0 ? undefined : parts.join(' and ')
}

function facts(count: number): string {
  return `${count} ${count === 1 ? 'fact' : 'facts'}`
}

/**
 * How much of one subject remains, or remained when the operation ran (`recorded`): "at least"
 * once the Kernel stopped counting at the bound.
 */
function remaining({ reason, work }: MigrationRequirement, recorded: boolean): string {
  const above = bound(work) !== undefined
  const bytes =
    above &&
    work.observedBytes !== undefined &&
    work.maximumBytes !== undefined &&
    work.observedBytes > work.maximumBytes
      ? ` (at least ${work.observedBytes} bytes)`
      : ''
  const count =
    work.observedFacts === undefined
      ? 'data'
      : `${above ? 'at least ' : ''}${facts(work.observedFacts)}${bytes}`
  if (reason === 'foreign-reference') return `${count} referenced by data of other Domains.`
  if (reason === 'restricted-deletion') {
    return `${count} ${recorded ? 'restricted' : work.observedFacts === 1 ? 'restricts' : 'restrict'} the deletion of Nodes the uninstall removes.`
  }
  const one = work.observedFacts === undefined || work.observedFacts === 1
  return `${count} ${recorded ? 'remained' : one ? 'remains' : 'remain'}.`
}
