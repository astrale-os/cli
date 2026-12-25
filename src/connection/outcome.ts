import type { ClientSession } from '@astrale-os/sdk/client/session'
import type { NodeId } from '@astrale-os/sdk/graph/node'

import { ResponseError } from '@astrale-os/sdk/client'

import { reasonCode } from './reasons'

/** The pause between two reads of an outcome the Kernel answered it does not hold yet. */
const ASK_AGAIN_MS = 1_000

/** The time the Client leaves the answer of a wait to come back before the call's timeout. */
const ANSWER_MARGIN_MS = 2_000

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

/**
 * Ask for an outcome until `waitMs` passed. The Kernel holds a wait only on a run: while a recorded
 * Execution has none yet, which its next pass starts, it answers at once that there is no outcome,
 * and the Client takes an answer that fast for the end of the wait. So a read that ends with time
 * left is sent again, after a pause, for what is left. A wait of 0 asks once.
 */
export async function askUntilEnded<Answer>(
  waitMs: number,
  timeoutMs: number | undefined,
  ask: (waitMs: number, timeoutMs: number | undefined) => Promise<Answer>,
): Promise<Answer> {
  const began = Date.now()
  const waited = Math.min(waitMs, (timeoutMs ?? Infinity) - ANSWER_MARGIN_MS)
  for (let spent = 0; ; spent = Date.now() - began) {
    try {
      return await ask(
        Math.max(0, waitMs - spent),
        timeoutMs === undefined ? undefined : Math.max(1, timeoutMs - spent),
      )
    } catch (error) {
      if (!executionPending(error) || waited - (Date.now() - began) < ASK_AGAIN_MS) throw error
      await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS))
    }
  }
}

/**
 * The outcome of an Execution, waited for as `waiting` says. One that has not ended by then throws
 * {@link ExecutionPending} with its state: the Kernel's answer is the same whether it runs or has
 * not started.
 */
export async function outcomeWithin(
  executions: Executions,
  execution: NodeId,
  { wait, options }: Waiting,
): Promise<Outcome> {
  const began = Date.now()
  try {
    return await askUntilEnded(wait.waitMs ?? 0, options?.timeoutMs, (waitMs, timeoutMs) =>
      executions.result(execution, { waitMs }, timeoutMs === undefined ? undefined : { timeoutMs }),
    )
  } catch (error) {
    if (!executionPending(error)) throw error
    const left =
      options === undefined
        ? undefined
        : { timeoutMs: Math.max(1, options.timeoutMs - (Date.now() - began)) }
    const status = await executions.status(execution, left).catch(() => undefined)
    if (status?.outcome !== undefined) return status.outcome
    throw new ExecutionPending(error, status?.state)
  }
}

/** Whether the Kernel recorded an Execution whose run has not started. */
export function notStartedYet(state: string | undefined): boolean {
  return state === 'pending'
}

/** The sentence that says where an Execution without an outcome stands. */
export function pendingSentence(execution: string, state: string | undefined, waited: boolean) {
  const stopped = waited
    ? 'its outcome did not come within --timeout.'
    : 'this read did not wait (--wait).'
  if (notStartedYet(state)) {
    return `Execution ${execution} has not started yet: the Kernel recorded it, and ${stopped}`
  }
  const stands = state === 'running' ? 'is still running' : 'has not ended yet'
  return `Execution ${execution} ${stands}: ${waited ? stopped : `it has no outcome yet, and ${stopped}`}`
}
