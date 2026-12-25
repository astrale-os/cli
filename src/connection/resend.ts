import type {
  Fetch,
  RequestOptions,
  Transport,
  TransportRequest,
  TransportResult,
} from '@astrale-os/sdk/client'
import type { ClientSessionOptions } from '@astrale-os/sdk/client/session'

import { Client, HttpTransport, ResponseError, retryAfterOf } from '@astrale-os/sdk/client'

import { markPassedOn, markSentAgain, markUndispatched, undispatched } from './reasons'

/**
 * The pause the Kernel's refusals ask for (`Retry-After: 1`). An invocation is resent at most once
 * per such pause of its timeout, so the bound never shortens a wait the Kernel paces, and a
 * refusal that keeps asking for no pause cannot turn into a flood.
 */
const RESEND_PACE_MS = 1_000

/** Time as the resending Transport reads and waits it. */
export interface ResendClock {
  readonly now: () => number
  /** Resolve after `ms`, or as soon as `signal` aborts. */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
}

const SYSTEM_CLOCK: ResendClock = Object.freeze({
  now: () => Date.now(),
  sleep: (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      signal?.addEventListener('abort', done, { once: true })
    }),
})

/**
 * Whether the refusal that ended a send of `input` proves that nothing of it ran. Only a Protocol
 * retry reason (`SERVER_DRAINING`, `CAPACITY_EXHAUSTED`, `INSTANCE_MAINTENANCE`) is asked about, and
 * who answered decides:
 * - a Domain, the destination of a routed request: only when the hop that answered declared that it
 *   dispatched none of it. Without that declaration the refusal can be the one a dependency gave the
 *   Function after it wrote, passed on as its own answer;
 * - the Kernel: always. It runs no Function of a Domain served elsewhere, and its own refusals
 *   precede what they refuse, but it does not declare each of them.
 */
function ranNothing(input: TransportRequest, refusal: unknown): boolean {
  return !toDomain(input) || undispatched(refusal)
}

/** Whether a request goes to the Domain the Kernel routed it to, and not to the Kernel itself. */
function toDomain({ routing }: TransportRequest): boolean {
  return routing?.kind === 'via'
}

/**
 * A Transport that sends an invocation again when it was refused for now, with a delay that
 * `retryAfterOf` returns, and that refusal proves that nothing of it ran ({@link ranNothing}). It
 * waits that delay, then resends the same request with what is left of its timeout. It stops when
 * the next attempt could not end before the request's deadline, judging by the attempt just refused,
 * when the request is cancelled, or when the resends reach their bound; the last refusal then
 * surfaces unchanged. Every other failure surfaces at once: a transport failure whose outcome is
 * unknown, OUTCOME_UNKNOWN, and every refusal without a retry delay or without that proof.
 *
 * The Kernel Client has a rule of its own, above this one: it resends only what the hop declared it
 * did not dispatch. It cannot serve alone. It never sends again a refusal the Kernel does not declare,
 * such as its maintenance, and it gives up once less than a whole Host hold is left of the deadline,
 * which a command's `--timeout` often is from the start.
 *
 * That the Kernel ran nothing does not prove that it recorded nothing: its refusal can follow the
 * write of an Execution whose own answer it lost. The failure that ends a request sent again to the
 * Kernel is marked as one, so that it is never read as the answer to every send. One sent again to a
 * Domain needs no mark: each send before the last was declared undispatched.
 */
export function resendingRefusals(
  transport: Transport,
  timeoutMs: number,
  clock: ResendClock = SYSTEM_CLOCK,
): Transport {
  // The Client can dispatch one request again itself, after this transport gave up on it.
  const again = new WeakSet<TransportRequest>()
  return Object.freeze({
    async dispatch(input: TransportRequest, options?: RequestOptions): Promise<TransportResult> {
      const budgetMs = options?.timeoutMs ?? timeoutMs
      const deadline = clock.now() + budgetMs
      const resends = Math.ceil(budgetMs / RESEND_PACE_MS)
      const cancelled = () => options?.signal?.aborted === true
      let sending = options
      for (let resent = 0; ; resent += 1) {
        const sent = clock.now()
        try {
          return await transport.dispatch(input, sending)
        } catch (refusal) {
          if (again.has(input)) markSentAgain(refusal)
          const delayMs = retryAfterOf(refusal)
          const refused = clock.now()
          if (
            delayMs === undefined ||
            !ranNothing(input, refusal) ||
            resent >= resends ||
            cancelled() ||
            refused + delayMs + (refused - sent) >= deadline
          ) {
            throw refusal
          }
          await clock.sleep(delayMs, options?.signal)
          const remainingMs = deadline - clock.now()
          if (cancelled() || remainingMs <= 0) throw refusal
          sending = { ...options, timeoutMs: remainingMs }
          if (!toDomain(input)) again.add(input)
        }
      }
    },
    ...(transport.close === undefined ? {} : { close: () => transport.close?.() }),
  })
}

/** The response field, and its one value, in which a hop declares that it dispatched nothing. */
const UNDISPATCHED_FIELD = 'x-astrale-undispatched'
const UNDISPATCHED = '?1'

/**
 * HTTP to one address, which keeps beside each refusal for now of a Domain whether the response that
 * carried it declared that nothing was dispatched, or can be one that a Function passed on. The Client's own transport reads the same field but does
 * not tell it, so each send reads it from its own response, through a transport of its own.
 */
function declaringHttp(url: string, fetch: Fetch, timeoutMs: number): Transport {
  return Object.freeze({
    async dispatch(input: TransportRequest, options?: RequestOptions): Promise<TransportResult> {
      let declared = false
      const http = new HttpTransport({
        url,
        timeoutMs,
        fetch: async (...request) => {
          const response = await fetch(...request)
          declared = response.headers.get(UNDISPATCHED_FIELD) === UNDISPATCHED
          return response
        },
      })
      try {
        return await http.dispatch(input, options)
      } catch (failure) {
        if (toDomain(input) && failure instanceof ResponseError) {
          if (declared) markUndispatched(failure)
          else if (retryAfterOf(failure) !== undefined) markPassedOn(failure)
        }
        throw failure
      }
    },
  })
}

/**
 * The Client a CLI Session pools for each envelope target: HTTP, as every CLI Session sends its
 * envelopes, through {@link resendingRefusals}. Streaming and binary calls keep the Session's own
 * HTTP Client, so they are never resent.
 */
export function resendingClients(
  fetch: Fetch,
  timeoutMs: number,
  clock: ResendClock = SYSTEM_CLOCK,
): NonNullable<ClientSessionOptions['client']> {
  return (target) => {
    if (target.transport !== 'http') {
      throw new TypeError('A CLI Session sends its envelopes over HTTP only.')
    }
    return new Client({
      transport: resendingRefusals(declaringHttp(target.url, fetch, timeoutMs), timeoutMs, clock),
    })
  }
}
