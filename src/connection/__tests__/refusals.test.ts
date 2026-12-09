import type { Fetch, GraphApi, RequestOptions } from '@astrale-os/sdk/client'

import { issuer } from '@astrale-os/sdk/auth'
import { createGraph, isMaintenanceSessionStale, ResponseError } from '@astrale-os/sdk/client'
import { ClientSession } from '@astrale-os/sdk/client/session'
import { Path } from '@astrale-os/sdk/graph/path'
import { describe, expect, test } from 'bun:test'

import {
  graphWithinTimeout,
  readThroughMaintenance,
  type RefusalClock,
  withinTimeout,
} from '../refusals'
import { createClientSessionOptions } from '../session'

const KERNEL = issuer.accept('https://kernel.example')
const INVOCATION = Object.freeze({ source: KERNEL, id: 'call-1' })
const CALL = Object.freeze({
  target: Path.parse('/:kernel.astrale.ai:function.whoami').raw,
  input: {},
})
const TIMEOUT_MS = 45_000

/** The Instance's refusal while a maintenance session admits only Root. */
function maintenance(retryAfterMs: number): ResponseError {
  return new ResponseError(5001, 'The Instance is in maintenance.', INVOCATION, {
    code: 'INSTANCE_MAINTENANCE',
    details: { retryAfterMs },
  })
}

/** A Host's refusal of an Instance it has not opened yet, marked when the Host dispatched none of it. */
function draining(marked: boolean): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 5001,
        message: 'Instance is unavailable; retry later.',
        data: { code: 'SERVER_DRAINING', details: { retryAfterMs: 50 } },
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
        ...(marked ? { 'x-astrale-undispatched': '?1' } : {}),
      },
    },
  )
}

function answer(init: RequestInit | undefined): Response {
  const { requestId } = JSON.parse(String(init?.body)) as { requestId: number }
  return new Response(JSON.stringify({ requestId, invocation: INVOCATION, result: 'answered' }), {
    headers: { 'cache-control': 'no-store', 'content-type': 'application/vnd.astrale+json' },
  })
}

/** A clock that only moves when an attempt answers or a read waits. */
function fakeClock(): RefusalClock & { advance(ms: number): void; readonly slept: number[] } {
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

/** An operation that records the arguments of each attempt and answers `answers` in order. */
function scripted(answers: readonly unknown[], clock?: ReturnType<typeof fakeClock>) {
  const attempts: unknown[][] = []
  const operation = async (...args: unknown[]) => {
    attempts.push(args)
    clock?.advance(10)
    const next = answers[attempts.length - 1]
    if (next instanceof Error) throw next
    return next
  }
  return { attempts, operation }
}

/** A stand-in for a ClientSession: the wrapper reaches it only through its members. */
function fakeSession(members: Record<string, unknown>): ClientSession {
  return members as unknown as ClientSession
}

describe('refusals within --timeout', () => {
  /** @evidence TEST-CLI-CONNECTION-OPERATIONS-CARRY-TIMEOUT-BUDGET */
  test('every operation carries --timeout as its refusal budget, unless its caller gave one', async () => {
    const call = scripted(['called', 'called'])
    const result = scripted(['outcome'])
    const upload = scripted(['stored'])
    const watch = scripted(['watched'])
    const query = scripted(['rows'])
    const session = withinTimeout(
      fakeSession({
        issuer: KERNEL,
        call: call.operation,
        execution: { result: result.operation },
        content: { upload: upload.operation },
        schema: { installation: { watch: watch.operation } },
      }),
      TIMEOUT_MS,
    )
    const signal = new AbortController().signal
    await session.call(CALL)
    await session.call(CALL, { signal, refusalBudgetMs: 0 })
    await session.execution.result('execution-1' as never)
    await session.content.upload(new Uint8Array(1), { signal } as never)
    await session.schema.installation.watch('execution-2' as never, undefined, { timeoutMs: 9 })
    const graph = graphWithinTimeout({ query: query.operation } as unknown as GraphApi, TIMEOUT_MS)
    await graph.query({} as never)

    expect(session.issuer).toBe(KERNEL)
    expect(call.attempts).toEqual([
      [CALL, { refusalBudgetMs: TIMEOUT_MS }],
      [CALL, { signal, refusalBudgetMs: 0 }],
    ])
    expect(result.attempts).toEqual([['execution-1', undefined, { refusalBudgetMs: TIMEOUT_MS }]])
    expect(upload.attempts[0]![1]).toEqual({ signal, refusalBudgetMs: TIMEOUT_MS })
    expect(watch.attempts).toEqual([
      ['execution-2', undefined, { timeoutMs: 9, refusalBudgetMs: TIMEOUT_MS }],
    ])
    expect(query.attempts).toEqual([[{}, { refusalBudgetMs: TIMEOUT_MS }]])
  })

  test('the Kernel Client alone sends again a refusal its Host marks, and an unmarked one surfaces at once', async () => {
    for (const marked of [true, false]) {
      let sent = 0
      const fetch: Fetch = async (_input, init) => {
        sent += 1
        return sent === 1 ? draining(marked) : answer(init)
      }
      const session = withinTimeout(
        new ClientSession(
          createClientSessionOptions(
            { url: `${KERNEL}/invoke`, kernelIssuer: KERNEL },
            fetch,
            undefined,
            TIMEOUT_MS,
            { read: () => undefined, write: () => undefined },
          ),
        ),
        TIMEOUT_MS,
      )
      try {
        if (marked) expect(await session.call(CALL)).toBe('answered')
        else
          expect(await session.call(CALL).catch((error: unknown) => error)).toMatchObject({
            code: 5001,
            reason: { code: 'SERVER_DRAINING' },
          })
        expect(sent).toBe(marked ? 2 : 1)
      } finally {
        session.close()
      }
    }
  })

  /** @evidence TEST-CLI-CONNECTION-READ-WAITS-OUT-MAINTENANCE */
  test('a read refused for maintenance waits the prescribed delay and is read again within its timeout', async () => {
    const clock = fakeClock()
    const view = scripted([maintenance(1_000), maintenance(2_000), 'view'], clock)
    const session = withinTimeout(fakeSession({ view: view.operation }), 10_000, clock)

    expect(await session.view('/:notes.example.dev' as never)).toBe('view' as never)
    expect(clock.slept).toEqual([1_000, 2_000])
    // Each attempt is sent with what is left of the read's timeout.
    expect(view.attempts.map((args) => (args[1] as RequestOptions).timeoutMs)).toEqual([
      undefined,
      10_000 - 1_010,
      10_000 - 3_020,
    ])

    // A read the Session sends as a plain call waits the same way.
    const journal = scripted([maintenance(500), 'page'], clock)
    expect(
      await readThroughMaintenance((options) => journal.operation(options), 5_000, {}, clock),
    ).toBe('page')
    expect(journal.attempts).toHaveLength(2)
  })

  /** @evidence TEST-CLI-CONNECTION-READ-SURFACES-MAINTENANCE-BEFORE-DEADLINE */
  test('a read surfaces the maintenance refusal once its next attempt could not end in time', async () => {
    const clock = fakeClock()
    const last = maintenance(1_000)
    const whoami = scripted([maintenance(1_000), last, 'identity'], clock)
    const session = withinTimeout(fakeSession({ auth: { whoami: whoami.operation } }), 1_500, clock)

    expect(await session.auth.whoami().catch((error: unknown) => error)).toBe(last)
    expect(whoami.attempts).toHaveLength(2)

    // A cancelled read is not read again.
    const controller = new AbortController()
    controller.abort()
    const cancelled = scripted([maintenance(10), 'identity'], clock)
    const reader = withinTimeout(fakeSession({ auth: { whoami: cancelled.operation } }), 2_500)
    await expect(reader.auth.whoami({ signal: controller.signal })).rejects.toThrow()
    expect(cancelled.attempts).toHaveLength(1)
  })

  /** @evidence TEST-CLI-CONNECTION-NEVER-RESENDS-WRITE-ON-MAINTENANCE */
  test('a write refused for maintenance, and MAINTENANCE_SESSION_STALE, surface at once', async () => {
    const clock = fakeClock()
    const refusal = maintenance(10)
    const call = scripted([refusal, 'called'], clock)
    const mutate = scripted([refusal, 'mutated'], clock)
    const session = withinTimeout(fakeSession({ call: call.operation }), TIMEOUT_MS, clock)
    const graph = graphWithinTimeout(
      { mutate: mutate.operation } as unknown as GraphApi,
      TIMEOUT_MS,
      clock,
    )

    expect(await session.call(CALL).catch((error: unknown) => error)).toBe(refusal)
    expect(await graph.mutate({} as never).catch((error: unknown) => error)).toBe(refusal)
    expect([call.attempts.length, mutate.attempts.length]).toEqual([1, 1])

    const stale = new ResponseError(4001, 'Another maintenance session owns it.', INVOCATION, {
      code: 'MAINTENANCE_SESSION_STALE',
      details: {},
    })
    expect(isMaintenanceSessionStale(stale)).toBe(true)
    const read = scripted([stale, 'view'], clock)
    const reader = withinTimeout(fakeSession({ view: read.operation }), TIMEOUT_MS, clock)
    expect(await reader.view('/:notes.example.dev' as never).catch((error: unknown) => error)).toBe(
      stale,
    )
    expect(read.attempts).toHaveLength(1)
    expect(clock.slept).toEqual([])
  })

  test('a CLI graph reads through the Session it was built on', async () => {
    const call = scripted([{ data: [] }])
    const session = withinTimeout(fakeSession({ call: call.operation }), TIMEOUT_MS)
    const graph = graphWithinTimeout(
      createGraph((request, options) => session.call(request, options)),
      TIMEOUT_MS,
    )
    await graph.get(Path.parse('/:notes.example.dev') as never).catch(() => undefined)
    expect(call.attempts[0]?.[1]).toMatchObject({ refusalBudgetMs: TIMEOUT_MS })
  })
})
