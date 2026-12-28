import type { SchemaCall } from '@astrale-os/sdk/client/schema'
import type { ClientSession } from '@astrale-os/sdk/client/session'
import type { NodeId } from '@astrale-os/sdk/graph/node'

import { ResponseError } from '@astrale-os/sdk/client'

import { reasonCode } from './reasons'
import { DEFAULT_TIMEOUT_MS } from './timeouts'

/** The pause between two reads of an outcome the Kernel answered it does not hold yet. */
const ASK_AGAIN_MS = 1_000

/** The time the Client leaves the answer of a wait to come back before the call's timeout. */
const ANSWER_MARGIN_MS = 2_000

/** The time of a read that asks for no wait: one whole request, then half of one if it was lost. */
const READ_AGAIN_WITHIN_MS = 1.5 * DEFAULT_TIMEOUT_MS

type Executions = Pick<ClientSession['execution'], 'result' | 'status'>
type Outcome = Awaited<ReturnType<Executions['result']>>

/** What a wait for an outcome asks for, as `commandWait` splits it. */
interface Waiting {
  readonly wait: { readonly waitMs?: number }
  readonly options?: { readonly timeoutMs: number }
}

/** A result read that ended before its Execution did. */
export class ExecutionPending extends Error {
  constructor(
    /** The Kernel's answer, which says only that there is no outcome yet. */
    readonly refusal: ResponseError,
    /** The state read once the wait ended; absent when it could not be read. */
    readonly state?: string,
  ) {
    super(refusal.message, { cause: refusal })
  }
}

/** Whether a read failed only because its Execution has not ended: there is no outcome yet. */
export function executionPending(error: unknown): error is ResponseError {
  return error instanceof ResponseError && reasonCode(error.reason) === 'EXECUTION_PENDING'
}

/** Time as a wait reads and passes it. */
export interface WaitClock {
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
}

const SYSTEM_CLOCK: WaitClock = Object.freeze({
  now: () => Date.now(),
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
})

/**
 * Ask for an outcome until `waitMs` passed, or until the margin its answer keeps before
 * `timeoutMs`. The Kernel holds a wait only on a run: while a recorded Execution has none yet, which
 * its next pass starts, it answers at once that there is no outcome, and the Client takes an answer
 * that fast for the end of the wait. So a read that ends with time left is sent again after a pause,
 * for what is left; the last pause ends with the wait, and one last ask follows it. A wait of 0 asks
 * once.
 */
export async function askUntilEnded<Answer>(
  waitMs: number,
  timeoutMs: number | undefined,
  ask: (waitMs: number, timeoutMs: number | undefined) => Promise<Answer>,
  clock: WaitClock = SYSTEM_CLOCK,
): Promise<Answer> {
  const began = clock.now()
  const waited = Math.min(waitMs, (timeoutMs ?? Infinity) - ANSWER_MARGIN_MS)
  for (let spent = 0; ; spent = clock.now() - began) {
    try {
      return await ask(
        Math.max(0, waitMs - spent),
        timeoutMs === undefined ? undefined : Math.max(1, timeoutMs - spent),
      )
    } catch (error) {
      const left = waited - (clock.now() - began)
      if (!executionPending(error) || left <= 0) throw error
      await clock.sleep(Math.min(ASK_AGAIN_MS, left))
    }
  }
}

/** The end {@link boundedReads} put to a read: `last` is what the Kernel, or its silence, said. */
export class ReadEnded extends Error {
  constructor(readonly last: unknown) {
    super('The time of the read has passed.', { cause: last })
  }
}

/**
 * `dispatch`, for the reads that follow a recorded install or uninstall. A command given --timeout is
 * left as it is: the Client bounds every read by it. Without it, the Client sends a read that is not
 * answered up to eight times, each for the time of a whole request. Here the attempts of one read
 * share its time, which leaves room for a second one: past it, {@link ReadEnded} carries the last
 * refusal of the Kernel, or how the last attempt failed when it answered none.
 */
export function boundedReads(dispatch: SchemaCall, now: () => number = Date.now): SchemaCall {
  let bounds = false
  let read: { readonly target: string; readonly ends: number; last?: unknown } | undefined
  return async (call, options) => {
    if (!bounds) {
      const answer = await dispatch(call, options)
      bounds = answer.kind === 'execution' && options?.timeoutMs === undefined
      return answer
    }
    const target = String(call.target)
    if (read?.target !== target) {
      const { waitMs } = (call.input ?? {}) as { readonly waitMs?: unknown }
      const time = typeof waitMs === 'number' ? waitMs + ANSWER_MARGIN_MS : READ_AGAIN_WITHIN_MS
      read = { target, ends: now() + time }
    }
    const current = read
    const left = current.ends - now()
    // Not a failure of the wire, nor a refusal for now, which the Client would send again.
    if (left <= 0) throw new ReadEnded(current.last)
    try {
      const answer = await dispatch(call, {
        ...options,
        timeoutMs: Math.min(options?.timeoutMs ?? DEFAULT_TIMEOUT_MS, left),
      })
      read = undefined
      return answer
    } catch (error) {
      if (error instanceof ResponseError || !(current.last instanceof ResponseError)) {
        current.last = error
      }
      throw error
    }
  }
}

/**
 * The outcome of an Execution, waited for as `waiting` says. One that has not ended by then throws
 * {@link ExecutionPending} with its state: the Kernel's answer is the same whether it runs or has
 * not started. The status that tells is read in the time the answer of a wait may take, within the
 * command's own: a Kernel that does not answer it leaves the state unknown, never the command
 * waiting.
 */
export async function outcomeWithin(
  executions: Executions,
  execution: NodeId,
  { wait, options }: Waiting,
  clock: WaitClock = SYSTEM_CLOCK,
): Promise<Outcome> {
  const began = clock.now()
  const waitMs = wait.waitMs ?? 0
  try {
    return await askUntilEnded(
      waitMs,
      options?.timeoutMs,
      (left, timeoutMs) =>
        executions.result(
          execution,
          { waitMs: left },
          timeoutMs === undefined ? undefined : { timeoutMs },
        ),
      clock,
    )
  } catch (error) {
    if (!executionPending(error)) throw error
    const whole = options?.timeoutMs ?? (waitMs === 0 ? Infinity : waitMs + ANSWER_MARGIN_MS)
    const left = Math.min(ANSWER_MARGIN_MS, whole - (clock.now() - began))
    const status = await executions
      .status(execution, { timeoutMs: Math.max(1, left) })
      .catch(() => undefined)
    if (status?.outcome !== undefined) return status.outcome
    throw new ExecutionPending(error, status?.state)
  }
}

/** Whether the Kernel recorded an Execution whose run has not started. */
export function notStartedYet(state: string | undefined): boolean {
  return state === 'pending'
}

/**
 * Whether nothing runs an Execution that has no outcome, so that a wait learns nothing more of it: the
 * engine lost its run, never started it, or is between two of them.
 */
export function runLost(state: string | undefined): boolean {
  return state === 'expired'
}

/**
 * The sentence that says where an Execution without an outcome stands: only what its `state` says,
 * and nothing of its run when the state could not be read.
 */
export function pendingSentence(
  execution: string,
  state: string | undefined,
  waited: boolean,
): string {
  const stopped = waited ? WAIT_ENDED : 'this read did not wait (--wait).'
  if (notStartedYet(state)) {
    return `Execution ${execution} has not started yet: the Kernel recorded it, and ${stopped}`
  }
  if (runLost(state)) {
    return `Execution ${execution} is expired: nothing runs it now, and the Kernel holds no outcome of it.`
  }
  const stands = state === 'running' ? 'is still running' : 'has not ended yet'
  return `Execution ${execution} ${stands}: ${waited ? stopped : `it has no outcome yet, and ${stopped}`}`
}

/** Why a command stopped before its Execution ended. */
export const WAIT_ENDED = "this command's wait (--timeout) ended first."
