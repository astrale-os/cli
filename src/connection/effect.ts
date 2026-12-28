import type { NodeId } from '@astrale-os/sdk/graph/node'

import { TransportError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { install, uninstall } from '@astrale-os/sdk/schema/references'

import type { ExecutionReceipt } from './execution'

import { AstraleError } from '../errors'
import { executionResultCommand, executionStatusCommand } from './execution'
import { MAY_HAVE_RUN, MAY_HAVE_RUN_HINT, passedOn, requestState, unanswered } from './reasons'

/** What a command knows of a call it sent that can change something. */
export interface SentCall {
  /** The Path of the callable it called. */
  readonly callable?: string
  /** How many Domains a call of the install or uninstall operation names. */
  readonly entries?: number
  /** The observation receipt of the Execution the Kernel answered, once it answered one. */
  readonly receipt?: ExecutionReceipt
  /** The flags that select the same Instance and identity, for the command that follows it. */
  readonly target?: readonly string[]
  /** The command that shows whether the call ran. */
  readonly check?: string
  /** What to do about a call that may have run, when its command knows more than to check first. */
  readonly again?: string
  /** An earlier send of the same call may have run, whatever this failure says of the last one. */
  readonly sentBefore?: boolean
  /** The command sent the same call before and it was answered, so more than this send is known. */
  readonly repeated?: true
  /** The operation that identifies a creation to Admin, and the command that sends it again. */
  readonly operation?: { readonly id: string; readonly resend: string }
}

/** The Paths of the Kernel's install and uninstall operations. */
const INSTALLATION_CALLABLES: ReadonlySet<string> = new Set(
  [install, uninstall].map((ref) => Path.project(ref).raw),
)

/** Whether a call is the Kernel's install or uninstall operation, whichever command sent it. */
export function installationCall({ callable }: SentCall): boolean {
  return callable !== undefined && INSTALLATION_CALLABLES.has(callable)
}

/**
 * The failure of a call that can change something and that no operation id identifies to the Kernel,
 * so the CLI can neither ask what became of it nor send it again.
 */
export class EffectFailure extends Error {
  constructor(
    readonly failure: unknown,
    readonly sent: SentCall,
  ) {
    super(failure instanceof Error ? failure.message : String(failure), { cause: failure })
  }
}

/** Send such a call, or read what it started: its failure says what became of it. */
export async function reportingEffect<Value>(
  sent: SentCall,
  send: () => Promise<Value>,
): Promise<Value> {
  try {
    return await send()
  } catch (error) {
    throw new EffectFailure(error, sent)
  }
}

/** The failure the Execution of a call recorded, read by the command that sent the call. */
export class RecordedFailure extends AstraleError {
  constructor(
    code: string,
    message: string,
    hint: string,
    readonly sent: SentCall,
  ) {
    super(code, message, hint)
  }
}

/** The failure that ended a command, without what its command knew of the call. */
export function failureOf(error: unknown): unknown {
  return error instanceof EffectFailure ? error.failure : error
}

/** What a failure adds for the command that sent the request: `--json` members and human lines. */
export interface FailureNotes {
  readonly fields: Readonly<Record<string, unknown>>
  readonly lines: readonly string[]
  /** A next step, shown after the failure's own and joined to it in `--json`. */
  readonly hint?: string
  /**
   * What became of the request is not known: a next step written for a refusal, which nothing
   * outlives, does not hold.
   */
  readonly unknown?: true
  /** Nothing the command sent can have changed anything: a message not to retry does not hold. */
  readonly harmless?: true
}

/**
 * What a command that failed before it sent its request says of it, the one place that says so. It
 * speaks of this command alone: the same request may have been sent by another.
 */
export function notSent(request: 'call' | 'install' | 'uninstall'): FailureNotes {
  return {
    fields: {},
    lines: [],
    hint: `This command did not send the ${request}.`,
    harmless: true,
  }
}

/** What a person reads in place of a Kernel message not to retry, where a retry is safe. */
export const NO_OUTCOME = 'The Kernel could not say how this request ended.'

/** What a command that only reads adds when it was given no answer: nothing it did needs a check. */
export function readNotes(failure: unknown): FailureNotes | undefined {
  const lost = failure instanceof TransportError && requestState(failure).kind === 'unknown'
  if (!lost && !unanswered(failure)) return undefined
  return {
    fields: {},
    lines: [],
    hint: 'This command only reads: it changed nothing, and you can run it again.',
    harmless: true,
  }
}

/** What to say of such a call once it failed: whether it was sent, and nothing of one refused. */
export function effectNotes({ failure, sent }: EffectFailure): FailureNotes {
  const { receipt, check, entries } = sent
  // The caller of an install operation chose its operation: a call sent before may use it too.
  const state = requestState(failure, {
    ...(sent.sentBefore === undefined ? {} : { sentBefore: sent.sentBefore }),
    ...(receipt === undefined ? {} : { execution: receipt.id }),
    ...(installationCall(sent) ? { installation: 'named' as const } : {}),
    ...(entries === undefined ? {} : { entries }),
  })
  switch (state.kind) {
    case 'unsent':
      if (sent.repeated !== true) return notSent('call')
    // falls through
    case 'refused':
      return { fields: {}, lines: [] }
    case 'unknown':
      if (state.execution !== undefined) return recordedCall(state.execution, sent.target)
      if (sent.operation !== undefined) return operationUnknown(sent.operation)
      if (state.startedNothing === true) {
        return { fields: {}, hint: SENT_BEFORE_HINT, lines: [], unknown: true }
      }
      return {
        fields: check === undefined ? {} : { observe: check },
        hint:
          sent.again !== undefined
            ? `${MAY_HAVE_RUN} ${sent.again}`
            : check === undefined
              ? MAY_HAVE_RUN_HINT
              : `${MAY_HAVE_RUN_HINT} ${check}`,
        lines: [],
        unknown: true,
      }
    case 'started':
      return startedCall(state.execution, receipt!, sent.target)
  }
}

/**
 * What a command adds to a refusal that a Function can have passed on after it wrote, when nothing
 * wrapped the call that met it: the one place that says so for every command. `known` is what the
 * command knows of the one call it sends to a Domain.
 */
export function passedOnNotes(failure: unknown, known: SentCall = {}): FailureNotes | undefined {
  return passedOn(failure) ? effectNotes(new EffectFailure(failure, known)) : undefined
}

/**
 * A creation whose outcome is unknown. Only its own operation can tell, and starts it once if it
 * never did; a new one can be refused for the name the first one took, or take it in its place.
 */
export function operationUnknown({ id, resend }: NonNullable<SentCall['operation']>): FailureNotes {
  return {
    fields: { operation: id, resend },
    lines: [
      `Outcome unknown: the creation may have started under operation ${id}.`,
      `Get its outcome, or start it once if it never did: ${resend}`,
    ],
    unknown: true,
  }
}

/** What to do about an install operation when only a call sent before this one may have run it. */
const SENT_BEFORE_HINT =
  'This call started nothing; one sent before it under the same operation may have: check before repeating it.'

/** A call of unknown outcome whose Execution the Kernel named: that Execution tells. */
function recordedCall(execution: NodeId, target: readonly string[] = []): FailureNotes {
  const observe = executionStatusCommand(execution, target)
  const follow = executionResultCommand(execution, target)
  return {
    fields: { execution, observe, follow },
    hint: `The Kernel recorded it as ${execution}, and its run may have started: do not repeat it to learn its outcome.`,
    lines: [`Wait for it: ${follow}`, `Read this run: ${observe}`],
    unknown: true,
  }
}

/** A call the Kernel recorded as an Execution whose outcome this command could not read. */
function startedCall(
  execution: NodeId,
  receipt: ExecutionReceipt,
  target: readonly string[] = [],
): FailureNotes {
  return {
    fields: { execution, receipt },
    lines: [
      `The Kernel recorded the call as ${execution}; this command could not read its outcome.`,
      `Its receipt: ${JSON.stringify(receipt)}`,
      `Save it as receipt.json, then wait for it: ${executionResultCommand('receipt.json', target)}`,
    ],
    unknown: true,
  }
}
