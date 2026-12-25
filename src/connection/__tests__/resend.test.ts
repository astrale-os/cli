import type { Fetch, RequestOptions, Transport, TransportResult } from '@astrale-os/sdk/client'

import { issuer } from '@astrale-os/sdk/auth'
import {
  isInstanceUncertified,
  ResponseError,
  retryAfterOf,
  TransportError,
} from '@astrale-os/sdk/client'
import { ClientSession } from '@astrale-os/sdk/client/session'
import { Path } from '@astrale-os/sdk/graph/path'
import { describe, expect, test } from 'bun:test'

import {
  refusedForNow,
  routedDomain,
  type WireAnswer,
} from '../../__tests__/fixtures/routed-domain'
import { passedOn, requestState, undispatched } from '../reasons'
import { type ResendClock, resendingRefusals } from '../resend'
import { createClientSessionOptions } from '../session'

const KERNEL = issuer.accept('https://kernel.example')
const INVOCATION = Object.freeze({ source: KERNEL, id: 'call-1' })
const CALL = Object.freeze({
  target: Path.parse('/:kernel.astrale.ai:function.whoami').raw,
  input: {},
})
const ANSWER = { kind: 'value', value: 'answered', invocation: INVOCATION } as TransportResult

/** The Host's refusal of an Instance it has not opened yet (kernel `host/kernel/routing/refusal.ts`). */
function hostRefusal(retryAfterMs: number): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 5001,
        message: 'Instance is unavailable; retry later.',
        data: { code: 'SERVER_DRAINING', details: { retryAfterMs } },
      },
      requestId: null,
      invocation: { source: KERNEL, id: crypto.randomUUID() },
    }),
    {
      status: 503,
      headers: {
        'cache-control': 'no-store',
        'retry-after': '1',
        'content-type': 'application/vnd.astrale+json',
      },
    },
  )
}

/** The Kernel's refusal of a read that met data no validation covers (kernel#2266). */
const UNCERTIFIED = Object.freeze({
  code: 4001,
  message:
    "This Instance's data has not been validated. An operator must validate it before this can be read.",
  data: { code: 'INSTANCE_UNCERTIFIED', details: {} },
})

function draining(retryAfterMs: number): ResponseError {
  return new ResponseError(5001, 'Instance is unavailable; retry later.', INVOCATION, {
    code: 'SERVER_DRAINING',
    details: { retryAfterMs },
  })
}

/** A clock that only moves when the transport answers or the resend waits. */
function fakeClock(): ResendClock & { advance(ms: number): void; readonly slept: number[] } {
  let now = 0
  const slept: number[] = []
  return {
    now: () => now,
    sleep: async (ms) => {
      slept.push(ms)
      now += ms
    },
    advance: (ms) => void (now += ms),
    slept,
  }
}

/** A transport that answers `answers` in order, each after a `roundTripMs` round trip. */
function scripted(
  clock: ReturnType<typeof fakeClock>,
  answers: readonly unknown[],
  roundTripMs = 5,
) {
  const sent: (RequestOptions | undefined)[] = []
  const transport: Transport = {
    dispatch: async (_input, options) => {
      sent.push(options)
      clock.advance(roundTripMs)
      const answer = answers[Math.min(sent.length, answers.length) - 1]
      if (answer instanceof Error) throw answer
      return answer as TransportResult
    },
  }
  return { transport, sent }
}

describe('refusal resends', () => {
  /** @evidence TEST-CLI-CONNECTION-RESENDS-REFUSAL-AFTER-ITS-DELAY */
  test('a CLI Session resends a draining refusal after its delay and returns the answer', async () => {
    const sent: number[] = []
    const fetch: Fetch = async (_input, init) => {
      sent.push(performance.now())
      if (sent.length <= 2) return hostRefusal(60)
      const { requestId } = JSON.parse(String(init?.body)) as { requestId: number }
      return new Response(
        JSON.stringify({ requestId, invocation: INVOCATION, result: 'answered' }),
        {
          headers: { 'cache-control': 'no-store', 'content-type': 'application/vnd.astrale+json' },
        },
      )
    }
    const session = new ClientSession(
      createClientSessionOptions(
        { url: `${KERNEL}/invoke`, kernelIssuer: KERNEL },
        fetch,
        undefined,
        5_000,
        {
          read: () => undefined,
          write: () => undefined,
        },
      ),
    )
    try {
      const started = performance.now()
      expect(await session.call(CALL)).toBe('answered')
      expect(performance.now() - started).toBeGreaterThanOrEqual(120)
      expect(sent).toHaveLength(3)
      expect(sent[1]! - sent[0]!).toBeGreaterThanOrEqual(60)
      expect(sent[2]! - sent[1]!).toBeGreaterThanOrEqual(60)
    } finally {
      session.close()
    }
  })

  test('a CLI Session sends a read refused INSTANCE_UNCERTIFIED once and surfaces it', async () => {
    let sent = 0
    const fetch: Fetch = async (_input, init) => {
      sent += 1
      const { requestId } = JSON.parse(String(init?.body)) as { requestId: number }
      return new Response(
        JSON.stringify({ error: UNCERTIFIED, requestId, invocation: INVOCATION }),
        {
          status: 409,
          headers: { 'cache-control': 'no-store', 'content-type': 'application/vnd.astrale+json' },
        },
      )
    }
    const session = new ClientSession(
      createClientSessionOptions(
        { url: `${KERNEL}/invoke`, kernelIssuer: KERNEL },
        fetch,
        undefined,
        5_000,
        { read: () => undefined, write: () => undefined },
      ),
    )
    try {
      const refusal = await session.call(CALL).catch((error: unknown) => error)
      expect(isInstanceUncertified(refusal)).toBe(true)
      expect(refusal).toMatchObject({ code: 4001, reason: UNCERTIFIED.data })
      expect(sent).toBe(1)
    } finally {
      session.close()
    }
  })

  /** @evidence TEST-CLI-CONNECTION-SURFACES-REFUSAL-BEFORE-DEADLINE */
  test('surfaces the last refusal unchanged once the next attempt could not end in time', async () => {
    const clock = fakeClock()
    const refusals = [draining(1_000), draining(1_000), draining(1_000), draining(1_000)]
    const { transport, sent } = scripted(clock, refusals)
    const pending = resendingRefusals(transport, 30_000, clock).dispatch(CALL as never, {
      timeoutMs: 3_500,
    })
    await expect(pending).rejects.toBe(refusals[3]!)
    // Sent at 0, 1005, 2010 and 3015; refused at 3020, when 1000 ms more and one round trip end
    // past the 3500 ms deadline.
    expect(clock.now()).toBe(3_020)
    expect(clock.slept).toEqual([1_000, 1_000, 1_000])
    expect(sent.map((options) => options?.timeoutMs)).toEqual([3_500, 2_495, 1_490, 485])
    expect(retryAfterOf(refusals[3])).toBe(1_000)
  })

  test('counts how long the last attempt took before it sends another', async () => {
    const clock = fakeClock()
    const { transport, sent } = scripted(clock, [draining(1_000), ANSWER], 600)
    // Refused at 600: another attempt would start at 1600 and, as long, end past the deadline.
    await expect(
      resendingRefusals(transport, 2_100, clock).dispatch(CALL as never),
    ).rejects.toBeInstanceOf(ResponseError)
    expect(sent).toHaveLength(1)
    expect(clock.slept).toEqual([])
  })

  /** @evidence TEST-CLI-CONNECTION-NEVER-RESENDS-UNSETTLED-OUTCOMES */
  test('never resends a failure whose outcome is unknown, nor a refusal without a delay', async () => {
    for (const failure of [
      new ResponseError(5000, 'Internal error.', INVOCATION),
      new ResponseError(5002, 'Outcome unknown.', INVOCATION),
      new ResponseError(5001, 'Backend unavailable.', INVOCATION),
      new ResponseError(4001, UNCERTIFIED.message, INVOCATION, UNCERTIFIED.data),
      TransportError.invocation('lost', { phase: 'receive', delivery: 'unknown' }),
    ]) {
      const clock = fakeClock()
      const { transport, sent } = scripted(clock, [failure, ANSWER])
      await expect(
        resendingRefusals(transport, 30_000, clock).dispatch(CALL as never),
      ).rejects.toBe(failure)
      expect(sent).toHaveLength(1)
      expect(clock.slept).toEqual([])
    }
  })

  /** @evidence TEST-CLI-CONNECTION-RESENT-IS-SENT-BEFORE */
  test('what ends a request the transport sent again says nothing of the sends before it', async () => {
    const data = (code: string, details: object) => ({ code, details }) as never
    const answer = (code: number, reason: string, details: object = {}) =>
      new ResponseError(code as never, 'Refused.', INVOCATION, data(reason, details))
    const dispatched = async (answers: readonly unknown[]) => {
      const clock = fakeClock()
      const { transport, sent } = scripted(clock, answers)
      const failure = await resendingRefusals(transport, 30_000, clock)
        .dispatch(CALL as never)
        .catch((error: unknown) => error)
      expect(sent).toHaveLength(answers.length)
      return failure
    }
    // Each ends a request sent once without its effect: by its code, by a proof, or never sent.
    const ends = () => [
      answer(4001, 'SCHEMA_CHANGE_ACTIVE', { cause: 'CHANGE_ACTIVE' }),
      answer(2004, 'FUNCTION_DENIED'),
      answer(5001, 'SCHEMA_BACKEND_FAILED', { cause: 'DEPLOYMENT_UNREACHABLE' }),
      answer(5001, 'SCHEMA_BACKEND_FAILED', { path: '/domains/0' }),
      TransportError.invocation('unsent', { phase: 'send', delivery: 'not-sent' }),
    ]
    for (const error of ends()) {
      const state = requestState(await dispatched([error]), { installation: 'fresh', entries: 1 })
      expect(['refused', 'unsent']).toContain(state.kind)
    }
    for (const reason of ['SERVER_DRAINING', 'CAPACITY_EXHAUSTED', 'INSTANCE_MAINTENANCE']) {
      for (const error of ends()) {
        const failure = await dispatched([answer(5001, reason, { retryAfterMs: 1_000 }), error])
        // The failure surfaces as it is: only what it proves changed.
        expect(failure).toBe(error)
        for (const known of [{ installation: 'fresh' }, { installation: 'named' }, {}] as const) {
          expect(requestState(failure, known)).toEqual({ kind: 'unknown' })
        }
      }
    }
  })

  test('a request the Client dispatches again after a resend is still one sent before', async () => {
    const clock = fakeClock()
    const active = new ResponseError(4001, 'Refused.', INVOCATION, {
      code: 'SCHEMA_CHANGE_ACTIVE',
      details: {},
    })
    const { transport } = scripted(clock, [draining(1_000), draining(1_000), active])
    const resending = resendingRefusals(transport, 30_000, clock)
    const send = () => resending.dispatch(CALL as never, { timeoutMs: 1_500 }).catch((e) => e)
    await send()
    expect(await send()).toBe(active)
    expect(requestState(active, { installation: 'fresh' })).toEqual({ kind: 'unknown' })
  })

  test('a CLI Session keeps that a request was sent again', async () => {
    let sends = 0
    const fetch: Fetch = async (_input, init) => {
      sends += 1
      if (sends === 1) return hostRefusal(10)
      const { requestId } = JSON.parse(String(init?.body)) as { requestId: number }
      const error = {
        code: 4001,
        message: 'Another schema change is active.',
        data: { code: 'SCHEMA_CHANGE_ACTIVE', details: {} },
      }
      return new Response(JSON.stringify({ requestId, invocation: INVOCATION, error }), {
        headers: { 'cache-control': 'no-store', 'content-type': 'application/vnd.astrale+json' },
      })
    }
    const session = new ClientSession(
      createClientSessionOptions(
        { url: `${KERNEL}/invoke`, kernelIssuer: KERNEL },
        fetch,
        undefined,
        5_000,
        { read: () => undefined, write: () => undefined },
      ),
    )
    try {
      const failure = await session.call(CALL).catch((error: unknown) => error)
      expect(failure).toMatchObject({ code: 4001 })
      expect(sends).toBe(2)
      expect(requestState(failure, { installation: 'fresh' })).toEqual({ kind: 'unknown' })
    } finally {
      session.close()
    }
  })

  /** @evidence TEST-CLI-CONNECTION-BOUNDS-REFUSAL-RESENDS */
  test('bounds resends to one per second of the timeout and stops on cancellation', async () => {
    const clock = fakeClock()
    const zero = draining(0)
    const { transport, sent } = scripted(clock, [zero], 0)
    await expect(resendingRefusals(transport, 3_000, clock).dispatch(CALL as never)).rejects.toBe(
      zero,
    )
    expect(sent).toHaveLength(4)

    const cancelled = new AbortController()
    const waiting = fakeClock()
    const refusal = draining(1_000)
    const once = scripted(waiting, [refusal, ANSWER])
    const sleeping: ResendClock = {
      now: waiting.now,
      sleep: async (ms, signal) => {
        cancelled.abort()
        expect(signal?.aborted).toBe(true)
        await waiting.sleep(ms)
      },
    }
    await expect(
      resendingRefusals(once.transport, 30_000, sleeping).dispatch(CALL as never, {
        signal: cancelled.signal,
      }),
    ).rejects.toBe(refusal)
    expect(once.sent).toHaveLength(1)
  })
})

const RETRY_REASONS = ['SERVER_DRAINING', 'CAPACITY_EXHAUSTED', 'INSTANCE_MAINTENANCE']

describe('refusals of a Domain on its own server', () => {
  /** @evidence TEST-CLI-CONNECTION-NEVER-RUNS-A-FUNCTION-TWICE */
  test.each(RETRY_REASONS)(
    'a Function refused %s after its write is not run again, and may have run',
    async (reason) => {
      let written = 0
      const { session, sends } = routedDomain({
        domain: () => (++written === 1 ? refusedForNow(reason) : { value: 'done' }),
      })
      try {
        const failure = await session.call(CALL).catch((error: unknown) => error)
        expect(written).toBe(1)
        expect(sends).toEqual({ kernel: 1, domain: 1 })
        expect(failure).toMatchObject({ code: 5001, reason: { code: reason } })
        expect(requestState(failure)).toEqual({ kind: 'unknown' })
      } finally {
        session.close()
      }
    },
  )

  /** @evidence TEST-CLI-CONNECTION-RESENDS-UNDISPATCHED */
  test.each(RETRY_REASONS)(
    'a send its hop declares undispatched (%s) is sent again until it answers',
    async (reason) => {
      const { session, sends } = routedDomain({
        domain: (send) => (send <= 2 ? refusedForNow(reason, true) : { value: 'done' }),
      })
      try {
        expect(await session.call(CALL)).toBe('done')
        expect(sends).toEqual({ kernel: 1, domain: 3 })
      } finally {
        session.close()
      }
    },
  )

  test('what ends a request declared undispatched so far is the answer to all of it', async () => {
    const denied = { error: { code: 2004, message: 'Access denied.' } }
    const ends = [
      [denied, 'refused'],
      [refusedForNow('SERVER_DRAINING'), 'unknown'],
    ] as const
    for (const [end, kind] of ends) {
      const { session, sends } = routedDomain({
        domain: (send) => (send === 1 ? refusedForNow('SERVER_DRAINING', true) : end),
      })
      const failure = await session.call(CALL).catch((error: unknown) => error)
      expect(sends.domain).toBe(2)
      expect(requestState(failure).kind).toBe(kind)
      session.close()
    }
  })

  test('a request declared undispatched until its deadline ran nothing', async () => {
    const { session, sends } = routedDomain({
      timeoutMs: 400,
      domain: () => refusedForNow('SERVER_DRAINING', true, 100),
    })
    const failure = await session.call(CALL).catch((error: unknown) => error)
    expect(sends.domain).toBe(2)
    expect(undispatched(failure)).toBe(true)
    expect(requestState(failure).kind).toBe('refused')
    session.close()
  })

  test('concurrent calls each keep the declaration of their own answer', async () => {
    const { session } = routedDomain({
      timeoutMs: 100,
      domain: (send) => refusedForNow('SERVER_DRAINING', send % 2 === 1 || undefined, 1_000),
    })
    const failures = await Promise.all(
      Array.from({ length: 6 }, () => session.call(CALL).catch((error: unknown) => error)),
    )
    expect(failures.filter((failure) => undispatched(failure))).toHaveLength(3)
    session.close()
  })

  test('only the one value of the declaration counts, and only beside a retry delay', async () => {
    const ended = async (answer: WireAnswer) => {
      const { session, sends } = routedDomain({ timeoutMs: 100, domain: () => answer })
      const failure = await session.call(CALL).catch((error: unknown) => error)
      session.close()
      return { failure, sends: sends.domain }
    }
    for (const declaration of ['?0', '1', 'true', '?1;a=1', '?1, ?1', '']) {
      const { failure, sends } = await ended({ ...refusedForNow('SERVER_DRAINING'), declaration })
      expect([declaration, sends, undispatched(failure)]).toEqual([declaration, 1, false])
      expect(requestState(failure).kind).toBe('unknown')
    }
    for (const error of [
      { code: 5000, message: 'Internal error.' },
      { code: 5001, message: 'Unavailable.' },
      { code: 5002, message: 'Unknown.' },
    ]) {
      const { failure } = await ended({ error, declaration: '?1' })
      expect([undispatched(failure), passedOn(failure)]).toEqual([false, false])
      expect(requestState(failure).kind).toBe('unknown')
    }
  })

  test('only a refusal for now of a Domain can be one a Function passed on', async () => {
    const refusal = refusedForNow('SERVER_DRAINING', undefined, 1_000)
    const denied = { error: { code: 2004, message: 'Access denied.' } }
    for (const [script, expected] of [
      [{ domain: () => refusal }, true],
      [{ domain: () => denied }, false],
      [{ domain: () => denied, kernel: () => refusal }, false],
    ] as const) {
      const { session } = routedDomain({ timeoutMs: 100, ...script })
      expect(passedOn(await session.call(CALL).catch((error: unknown) => error))).toBe(expected)
      session.close()
    }
  })

  /** @evidence TEST-CLI-CONNECTION-KERNEL-DECLARATION-NEEDS-PLAIN */
  test('a declaration of the Kernel proves that nothing is left behind only for a plain Function', async () => {
    const denied = { error: { code: 2004, message: 'Access denied.' } }
    const refusal = (declared?: true) => refusedForNow('SERVER_DRAINING', declared)
    const last = (declared?: true) => refusedForNow('SERVER_DRAINING', declared, 5_000)
    for (const [answers, plain] of [
      [[last(true)], 'refused'],
      [[refusal(true), denied], 'refused'],
      [[refusal(true), last(true)], 'refused'],
      [[last()], 'unknown'],
      [[refusal(), denied], 'unknown'],
      // One send that proves nothing is enough, whatever was declared before and after it.
      [[refusal(true), refusal(), last(true)], 'unknown'],
      [[refusal(), refusal(true), denied], 'unknown'],
    ] as const) {
      const { session, sends } = routedDomain({
        kernel: (send) => answers[send - 1],
        domain: () => ({ value: null }),
      })
      const failure = await session.call(CALL).catch((error: unknown) => error)
      session.close()
      expect(sends).toEqual({ kernel: answers.length, domain: 0 })
      expect(requestState(failure, { plain: true }).kind).toBe(plain)
      // An install, an uninstall, and a callable the command does not know: the Kernel may record.
      for (const known of [{}, { installation: 'fresh' }, { installation: 'named' }] as const) {
        expect(requestState(failure, known).kind).toBe('unknown')
      }
    }
  })

  test('the Kernel does not declare each refusal: a request it refused is still sent again', async () => {
    const { session, sends } = routedDomain({
      kernel: (send) => (send === 1 ? refusedForNow('INSTANCE_MAINTENANCE') : undefined),
      domain: () => ({ value: 'done' }),
    })
    expect(await session.call(CALL)).toBe('done')
    expect(sends).toEqual({ kernel: 2, domain: 1 })
    session.close()
  })
})
