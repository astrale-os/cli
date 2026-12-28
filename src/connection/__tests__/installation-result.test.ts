import { ResponseError, SessionError } from '@astrale-os/sdk/client'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { stripVTControlCharacters } from 'node:util'

import type { LifecycleContext } from '../installation-result'
import type { RequestState } from '../reasons'

import { EffectFailure } from '../effect'
import { formatKernelError, renderPendingResult } from '../errors'
import {
  announcingLifecycle,
  conflictFailure,
  failureExitCode,
  IncompleteInstallation,
  notStarted,
  OperationConflict,
  outcomeKnown,
  renderIncompleteInstallation,
  renderInterruptedWait,
  renderRunning,
  runningReport,
  stillRunning,
} from '../installation-result'
import { ExecutionPending, executionPending } from '../outcome'
import { markSentAgain, requestState } from '../reasons'
import { transportFailure } from './failure-fixtures'

function installation(state: string, outcome?: unknown, createdAt = '2026-10-11T21:55:37.000Z') {
  return {
    execution: 'execution-1',
    status: { id: 'execution-1', state, createdAt, ...(outcome === undefined ? {} : { outcome }) },
  } as never
}

const REFUSED = {
  kind: 'failed',
  error: { code: 'DATA_MIGRATION_REQUIRED', message: 'Repair stored data.' },
}

const CONTEXT: LifecycleContext = {
  lifecycle: 'install',
  recovery: {
    operation: 'eb306c1d-b42e-47cd-a9ff-c771344c65f5',
    resend:
      'astrale domain install https://a.test -i app --operation eb306c1d-b42e-47cd-a9ff-c771344c65f5',
    fresh: 'astrale domain install https://a.test -i app',
    target: ['-i', 'app'],
  },
}

/** Everything a human reads, without styling, and the one JSON document a machine reads. */
async function shown(render: (machine: boolean) => unknown) {
  const lines: string[] = []
  const writes: string[] = []
  const original = { log: console.log, error: console.error, write: process.stderr.write }
  console.log = console.error = (...values: unknown[]) => void lines.push(values.join(' '))
  process.stderr.write = ((chunk: string) => {
    writes.push(chunk)
    return true
  }) as typeof process.stderr.write
  try {
    await render(false)
    await render(true)
  } finally {
    Object.assign(console, { log: original.log, error: original.error })
    process.stderr.write = original.write
  }
  return {
    text: stripVTControlCharacters(lines.join('\n')),
    json: JSON.parse(writes.join('')) as Record<string, unknown>,
  }
}

test('an installation that ended failed exits 2, the PRD exit of a rejected install', () => {
  expect(failureExitCode(new IncompleteInstallation(installation('failed', REFUSED)))).toBe(2)
  expect(
    failureExitCode(new IncompleteInstallation(installation('failed', REFUSED), 'uninstall')),
  ).toBe(2)
})

test('an unfinished, cancelled or non-installation failure keeps exit 1', () => {
  expect(failureExitCode(new IncompleteInstallation(installation('running')))).toBe(1)
  expect(
    failureExitCode(new IncompleteInstallation(installation('cancelled', { kind: 'cancelled' }))),
  ).toBe(1)
  expect(failureExitCode(new Error('transport failed'))).toBe(1)
})

test('the lifecycle names the Execution the Kernel answered before the Client waits for it', async () => {
  const started: string[] = []
  let finish = (_: unknown) => {}
  const outcome = new Promise((resolve) => (finish = resolve))
  const lifecycle = announcingLifecycle(
    {
      dispatch: async (call: { readonly target: unknown }) => {
        const target = String(call.target)
        if (target.includes('function.install'))
          return { kind: 'execution', execution: 'execution-1' }
        // The outcome arrives only once the test has seen the Execution announced.
        if (target.endsWith('.result')) return { kind: 'value', value: await outcome }
        return {
          kind: 'value',
          value: {
            id: 'execution-1',
            function: 'install-function',
            version: `sha256:${'a'.repeat(64)}`,
            state: 'failed',
            createdAt: '2026-10-11T21:55:37.000Z',
            outcome: REFUSED,
          },
        }
      },
    } as never,
    (execution) => started.push(execution),
  )
  const answer = lifecycle.install({ operation: CONTEXT.recovery.operation, domains: [] } as never)
  while (started.length === 0) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(started).toEqual(['execution-1'])
  finish(REFUSED)
  expect((await answer).status).toMatchObject({ state: 'failed' })
})

test('a call that ends before the Kernel answers an Execution announces none', async () => {
  for (const lifecycle of ['install', 'uninstall'] as const) {
    const lost = transportFailure('The connection closed.', 'receive', {
      kind: 'invocation',
      delivery: 'unknown',
    })
    const started: string[] = []
    const calls = announcingLifecycle(
      {
        dispatch: async () => {
          throw lost
        },
      } as never,
      (execution) => started.push(execution),
    )
    const request = { operation: CONTEXT.recovery.operation, domains: [], data: {} }
    expect(await calls[lifecycle](request as never).catch((error: unknown) => error)).toBe(lost)
    expect(started).toEqual([])
  }
})

test('an install whose status could not be read in time is unknown and keeps its Execution', async () => {
  const started: string[] = []
  const lifecycle = announcingLifecycle(
    {
      dispatch: async (call: { readonly target: unknown }) => {
        if (String(call.target).includes('function.install'))
          return { kind: 'execution', execution: 'execution-1' }
        throw new ResponseError(4005 as never, 'Too late.', 'read-1' as never)
      },
    } as never,
    (execution) => started.push(execution),
  )
  const error = await lifecycle
    .install({ operation: CONTEXT.recovery.operation, domains: [] } as never)
    .catch((failure: unknown) => failure)
  expect(started).toEqual(['execution-1'])
  // Read without what was announced, the failure itself names it.
  expect(requestState(error, { installation: 'fresh' }) as unknown).toEqual({
    kind: 'unknown',
    execution: 'execution-1',
  })
  const { text, json } = await shown((machine) =>
    formatKernelError(error, machine, undefined, false, {
      lifecycle: { ...CONTEXT, started: 'execution-1' as never },
    }),
  )
  expect(text).toContain('Wait for it: astrale execution result execution-1 --wait -i app')
  expect(text).not.toMatch(/fresh|not started|--operation/iu)
  expect(json).toMatchObject({ code: 5002, execution: 'execution-1' })
  expect(json).not.toHaveProperty('resend')
})

/** @evidence TEST-CLI-CONNECTION-INSTALL-WAIT-BEFORE-THE-RUN */
test('an install the Kernel recorded and has not started yet is waited for until it ends', async () => {
  let reads = 0
  const asked: { readonly waitMs: number; readonly timeoutMs: number }[] = []
  const lifecycle = announcingLifecycle(
    {
      dispatch: async (
        call: { readonly target: unknown; readonly input: { readonly waitMs: number } },
        options: { readonly timeoutMs: number },
      ) => {
        const target = String(call.target)
        if (target.includes('function.install'))
          return { kind: 'execution', execution: 'execution-1' }
        if (target.endsWith('.result')) {
          reads += 1
          asked.push({ waitMs: call.input.waitMs, timeoutMs: options.timeoutMs })
          // While no run exists the Kernel answers at once, whatever the wait asked.
          if (reads < 3) {
            throw new ResponseError(
              4001 as never,
              'The Execution has not finished yet; ask again later.',
              { source: 'https://kernel.test', id: 'read' } as never,
              { code: 'EXECUTION_PENDING', details: {} } as never,
            )
          }
          return { kind: 'value', value: REFUSED }
        }
        return {
          kind: 'value',
          value: {
            id: 'execution-1',
            function: 'install-function',
            version: `sha256:${'a'.repeat(64)}`,
            createdAt: '2026-10-11T21:55:37.000Z',
            ...(reads < 3 ? { state: 'pending' } : { state: 'failed', outcome: REFUSED }),
          },
        }
      },
    } as never,
    () => {},
  )
  const request = { operation: CONTEXT.recovery.operation, domains: [], waitMs: 20_000 }
  expect((await lifecycle.install(request as never)).status).toMatchObject({ state: 'failed' })
  expect(reads).toBe(3)
  // Each ask takes what is left of the wait and of its request, never the whole again.
  for (const [index, ask] of asked.entries()) {
    if (index === 0) continue
    expect(ask.waitMs).toBeLessThanOrEqual(asked[index - 1]!.waitMs - 900)
    expect(ask.timeoutMs).toBeLessThanOrEqual(asked[index - 1]!.timeoutMs - 900)
  }
})

describe('the reads that follow a recorded install or uninstall', () => {
  // The clock runs on, and each request moves it by what it took.
  const real = Date.now.bind(Date)
  let ahead = 0
  beforeEach(() => void spyOn(Date, 'now').mockImplementation(() => real() + ahead))
  afterEach(() => {
    mock.restore()
    ahead = 0
  })

  const SILENT = 'silent'
  /** How the wire meets one request: it takes `ms`, then answers, refuses, or lost the request. */
  type Meets =
    | typeof SILENT
    | { readonly ms?: number; readonly state?: string; readonly refuses?: string }

  /** One call over a wire whose time passes without the test waiting for it. */
  async function followed(
    { status, result = SILENT }: { status: readonly Meets[]; result?: Meets },
    {
      lifecycle = 'install',
      waitMs = 0,
      timeoutMs,
      mode,
    }: {
      lifecycle?: 'install' | 'uninstall'
      waitMs?: number
      timeoutMs?: number
      mode?: 'maintenance'
    } = {},
  ) {
    let spent = 0
    const reads: string[] = []
    const calls: (number | undefined)[] = []
    const take = (ms: number) => {
      spent += ms
      ahead += ms
    }
    const bound = announcingLifecycle(
      {
        dispatch: async (
          { target }: { readonly target: unknown },
          sent?: { readonly timeoutMs?: number },
        ) => {
          const path = String(target)
          if (path.includes(`function.${lifecycle}`)) {
            calls.push(sent?.timeoutMs)
            return { kind: 'execution', execution: 'execution-1' }
          }
          const read = path.endsWith('.result') ? 'result' : 'status'
          const nth = reads.filter((name) => name === read).length
          reads.push(read)
          const meets = read === 'result' ? result : status[Math.min(nth, status.length - 1)]!
          const time = sent?.timeoutMs ?? 30_000
          if (meets === SILENT || (meets.ms ?? 0) > time) {
            take(time)
            throw transportFailure(`request timed out after ${time}ms`, 'timeout', {
              kind: 'invocation',
              delivery: 'unknown',
            })
          }
          take(meets.ms ?? 0)
          if (meets.refuses !== undefined) {
            throw new ResponseError(
              5001 as never,
              'The Host cannot serve this now.',
              { source: 'https://kernel.test', id: 'read' } as never,
              { code: meets.refuses, details: { retryAfterMs: 1 } } as never,
            )
          }
          if (read === 'result') return { kind: 'value', value: REFUSED }
          return {
            kind: 'value',
            value: {
              id: 'execution-1',
              function: 'install-function',
              version: `sha256:${'a'.repeat(64)}`,
              state: meets.state ?? 'running',
              createdAt: '2026-10-11T21:55:37.000Z',
            },
          }
        },
      } as never,
      () => {},
    )
    const request = {
      operation: CONTEXT.recovery.operation,
      domains: [],
      data: {},
      waitMs,
      ...(mode === undefined ? {} : { mode }),
    }
    const options = timeoutMs === undefined ? undefined : { timeoutMs }
    const ended = await bound[lifecycle](request as never, options).then(
      ({ status: read }) => ({ state: read.state as string }),
      (failure: unknown) => ({ failure }),
    )
    const { text, json } = await shown((machine) =>
      'failure' in ended
        ? formatKernelError(ended.failure, machine, undefined, false, {
            lifecycle: { ...CONTEXT, lifecycle, started: 'execution-1' as never },
          })
        : machine && process.stderr.write('{}'),
    )
    return { ended, seconds: Math.round(spent / 1_000), reads, calls, text, json }
  }

  /** @evidence TEST-CLI-CONNECTION-INSTALL-READS-ARE-BOUNDED */
  test('a silent Kernel ends them: a second try, then the Execution and what follows it', async () => {
    for (const lifecycle of ['install', 'uninstall'] as const) {
      const { seconds, reads, text, json } = await followed({ status: [SILENT] }, { lifecycle })
      expect(seconds).toBeLessThanOrEqual(45)
      expect(reads).toEqual(['status', 'status'])
      expect(text).toContain('TIMEOUT: request timed out after')
      expect(text).toContain(`The Kernel recorded the ${lifecycle} as execution-1`)
      expect(text).toContain('Wait for it: astrale execution result execution-1 --wait -i app')
      expect(json).toMatchObject({ error: 'TIMEOUT', phase: 'timeout', execution: 'execution-1' })
    }
    const waited = await followed({ status: [SILENT] }, { waitMs: 110_000 })
    expect(waited.seconds).toBeLessThanOrEqual(157)
    expect(waited.reads).toEqual(['result', 'status', 'status'])
  }, 60_000)

  test('one lost status answer is asked again', async () => {
    const early = { result: {}, status: [SILENT, {}] } as const
    expect((await followed(early, { waitMs: 110_000 })).ended).toEqual({ state: 'running' })
    const { ended, reads } = await followed({ status: [SILENT, { ms: 5_000 }] })
    expect(ended).toEqual({ state: 'running' })
    expect(reads).toEqual(['status', 'status'])
  }, 60_000)

  test('--timeout above the time of one request is all theirs, and the call has it too', async () => {
    const slow = { result: { ms: 10_000 }, status: [{ ms: 100_000 }] }
    for (const waitMs of [0, 300_000]) {
      const { ended, calls } = await followed(slow, { waitMs, timeoutMs: 300_000 })
      expect(ended).toEqual({ state: 'running' })
      expect(calls[0]).toBeGreaterThan(299_000)
    }
    // Without it, the call takes the time of the Session.
    expect((await followed({ status: [{}] })).calls).toEqual([undefined])
  }, 60_000)

  test('--timeout still ends them', async () => {
    const { seconds, ended } = await followed(
      { status: [SILENT] },
      { waitMs: 5_000, timeoutMs: 5_000 },
    )
    expect(ended).toHaveProperty('failure')
    expect(seconds).toBe(5)
  }, 60_000)

  test('a Kernel that answers that it cannot serve now is not said silent', async () => {
    for (const refuses of ['SERVER_DRAINING', 'CAPACITY_EXHAUSTED']) {
      // The last try is cut short by the bound: what the Kernel answered before is what is known.
      const busy = { ms: 14_000, refuses }
      const { text, json, seconds } = await followed({ status: [busy, busy, busy, SILENT] })
      expect(seconds).toBeLessThanOrEqual(45)
      expect(text).toContain(`reason: ${refuses}`)
      expect(text).not.toMatch(/timed out|did not answer/u)
      expect(json).toMatchObject({ error: 'RESPONSE_ERROR', reason: { code: refuses } })
    }
    const passed = { ms: 12_000, refuses: 'SERVER_DRAINING' }
    expect((await followed({ status: [passed, passed, passed, {}] })).ended).toEqual({
      state: 'running',
    })
  }, 60_000)

  test('each answered read of a maintenance watch gives the next one its whole time', async () => {
    const draining = { ms: 20_000 }
    const { ended, reads } = await followed(
      { status: [draining, draining, draining, { ms: 20_000, state: 'paused' }] },
      { waitMs: 110_000, mode: 'maintenance' },
    )
    expect(ended).toEqual({ state: 'paused' })
    expect(reads).toHaveLength(4)
  }, 60_000)

  test('the request an operation conflict names is asked again once, or has all of --timeout', async () => {
    const conflict = new ResponseError(
      4001 as never,
      'Function execution conflicts with current state.',
      { source: 'https://kernel.test', id: 'conflict' } as never,
      { code: 'SCHEMA_OPERATION_CONFLICT', details: { execution: 'execution-9' } } as never,
    )
    const asks = async (lost: number, left?: () => number) => {
      const asked: number[] = []
      const status = async (_execution: unknown, { timeoutMs }: { readonly timeoutMs: number }) => {
        asked.push(timeoutMs)
        if (asked.length > lost) return { state: 'running' }
        throw transportFailure('Lost.', 'timeout', { kind: 'invocation', delivery: 'unknown' })
      }
      const schema = { installation: { status }, uninstallation: { status } } as never
      const failure = (await conflictFailure(conflict, schema, left)) as OperationConflict
      return { asked, state: failure.other?.state }
    }
    expect(await asks(1)).toEqual({ asked: [30_000, 15_000], state: 'running' })
    expect(await asks(9)).toEqual({ asked: [30_000, 15_000], state: undefined })
    expect(await asks(0, () => 300_000)).toEqual({ asked: [300_000], state: 'running' })
    // Each read has what is left of it then, never its whole time again.
    expect(await asks(0, () => -5)).toEqual({ asked: [1], state: 'running' })
  })
})

test('an install or uninstall that has not started when the wait ends says so', async () => {
  for (const [lifecycle, name] of [
    ['install', 'Installation'],
    ['uninstall', 'Uninstallation'],
  ] as const) {
    const context = { ...CONTEXT, lifecycle, started: 'execution-1' as never, replayed: true }
    const said = async (waited: boolean) =>
      (
        await shown((machine) =>
          machine
            ? process.stderr.write('{}')
            : renderRunning(installation('pending'), context, waited),
        )
      ).text
    expect(await said(true)).toContain(
      `${name} execution-1 has not started yet: the Kernel recorded it, and this command's wait (--timeout) ended first.`,
    )
    expect(await said(false)).toContain(
      `${name} execution-1 has not started yet: the Kernel recorded it, and --no-wait returned without waiting.`,
    )
    expect(await said(true)).toContain(
      `Operation ${CONTEXT.recovery.operation} was already recorded as execution-1: nothing was recorded again.`,
    )
    expect(await said(true)).not.toMatch(/still runs|already runs/u)
  }
})

test('only a running install is said to run: one whose Execution waits has not ended', async () => {
  const context = { ...CONTEXT, started: 'execution-1' as never }
  const said = async (state: string) =>
    (
      await shown((machine) =>
        machine ? process.stderr.write('{}') : renderRunning(installation(state), context, true),
      )
    ).text
  expect(await said('running')).toContain('Installation execution-1 still runs on the Kernel:')
  expect(await said('waiting')).toContain('Installation execution-1 has not ended yet:')
  expect(await said('waiting')).not.toMatch(/runs on the Kernel|still runs/u)
})

test("the lifecycle passes on the Kernel's replay marker only when it sends one", async () => {
  const markers: unknown[] = []
  for (const marker of [{ replayed: true }, { replayed: false }, {}]) {
    const lifecycle = announcingLifecycle(
      {
        dispatch: async (call: { readonly target: unknown }) =>
          String(call.target).includes('function.install')
            ? { kind: 'execution', execution: 'execution-1', ...marker }
            : { kind: 'value', value: { kind: 'failed', error: REFUSED.error } },
      } as never,
      (_execution, replayed) => markers.push(replayed),
    )
    await lifecycle
      .install({ operation: CONTEXT.recovery.operation, domains: [], waitMs: 0 } as never)
      .catch(() => undefined)
  }
  expect(markers).toEqual([true, false, undefined])
})

describe('an Execution that ended used its operation', () => {
  test('a failure says so, with the command that reads it and the one that tries again', async () => {
    const error = new IncompleteInstallation(installation('failed', REFUSED))
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(error, machine, CONTEXT),
    )
    expect(text).toContain('The install ran and was refused: nothing was installed.')
    expect(text).toContain(
      `operation: ${CONTEXT.recovery.operation} is used: this failure is its final outcome.`,
    )
    expect(text).toContain('Read this run: astrale execution status execution-1 -i app')
    expect(text).toContain(
      'Try again with a fresh operation: astrale domain install https://a.test -i app',
    )
    // Followed by its Execution, or tried again fresh: never the same operation again.
    expect(json).toMatchObject({
      error: 'DATA_MIGRATION_REQUIRED',
      execution: 'execution-1',
      operation: CONTEXT.recovery.operation,
      fresh: CONTEXT.recovery.fresh,
      observe: 'astrale execution status execution-1 -i app',
    })
    expect(json).not.toHaveProperty('target')
    expect(json).not.toHaveProperty('replay')
  })

  test('one the Kernel ended because it had stopped was not refused', async () => {
    const stopped = {
      kind: 'failed',
      error: { code: 'SCHEMA_CHANGE_TIMED_OUT', message: 'This change had stopped.', details: {} },
    }
    for (const lifecycle of ['install', 'uninstall'] as const) {
      const error = new IncompleteInstallation(installation('failed', stopped), lifecycle)
      const { text } = await shown((machine) =>
        renderIncompleteInstallation(error, machine, { ...CONTEXT, lifecycle }),
      )
      expect(text).toContain(
        `The Kernel ended the ${lifecycle}, which had not committed: nothing was ${lifecycle}ed.`,
      )
      expect(text).not.toMatch(/refused/u)
      expect(failureExitCode(error)).toBe(2)
    }
  })

  test('a change the Kernel ended is worded by the Kernel, not by its cause', async () => {
    const message = 'This change had stopped without committing.'
    const details = { cause: 'CHANGE_TIMED_OUT' }
    const error = { code: 'SCHEMA_CHANGE_TIMED_OUT', message, details }
    const ended = new IncompleteInstallation(installation('failed', { kind: 'failed', error }))
    const { text } = await shown((machine) => renderIncompleteInstallation(ended, machine, CONTEXT))
    expect(text).toContain(message)
    expect(text).not.toContain('cause:')
  })

  test('a validation that cannot resume names both ways out, never the install that stopped', async () => {
    const error = {
      code: 'SCHEMA_ACTIVATION_FAILED',
      message: 'Incremental validation stopped. Request full validation with a new operation ID.',
      details: { phase: 'validation', cause: 'VALIDATION_CANNOT_RESUME' },
    }
    const stopped = new IncompleteInstallation(installation('failed', { kind: 'failed', error }))
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(stopped, machine, CONTEXT),
    )
    const hint =
      'Ask the Host operator to certify this Instance. The other way is to install again with --validation-scope full, which reads all of the stored data; ask the Host operator before you run it on a large Instance.'
    expect(text).toContain(hint)
    expect(text).not.toContain(CONTEXT.recovery.fresh)
    expect(json).toMatchObject({ hint })
    expect(json).not.toHaveProperty('fresh')
  })

  test('an unfinished Execution is followed by its id, never by its operation', async () => {
    const error = new IncompleteInstallation(installation('running'), 'uninstall')
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(error, machine, { ...CONTEXT, lifecycle: 'uninstall' }),
    )
    expect(text).toContain('Read this run: astrale execution status execution-1 -i app')
    expect(text).not.toContain('--operation')
    expect(json).not.toHaveProperty('fresh')
  })
})

describe('a failure before any outcome says whether an Execution exists', () => {
  const active = () =>
    new ResponseError(
      4001 as never,
      'A session or another install or uninstall is changing the schema; retry after it ends.',
      { source: 'https://kernel.test', id: 'install' } as never,
      { code: 'SCHEMA_CHANGE_ACTIVE', details: {} } as never,
    )

  /** @evidence TEST-CLI-CONNECTION-RAN-NOTHING-IS-NOT-RECORDED-NOTHING */
  test('a refusal at dispatch ran nothing: run it again fresh, and nothing is said of a record', async () => {
    const { text, json } = await shown((machine) =>
      formatKernelError(active(), machine, undefined, false, { lifecycle: CONTEXT }),
    )
    expect(text).toContain('reason: SCHEMA_CHANGE_ACTIVE')
    expect(text).toContain('Not started: the Kernel refused this install and ran nothing of it.')
    expect(text).not.toMatch(/Execution|not used/u)
    expect(text).toContain(`Run it again once that is resolved: ${CONTEXT.recovery.fresh}`)
    // Another schema change holds the Instance: the client spec's conflict code.
    expect(failureExitCode(active())).toBe(5)
    expect(json).toMatchObject({
      error: 'RESPONSE_ERROR',
      reason: { code: 'SCHEMA_CHANGE_ACTIVE' },
      operation: CONTEXT.recovery.operation,
      fresh: CONTEXT.recovery.fresh,
    })
    expect(json).not.toHaveProperty('execution')
  })

  test('a conflict over the operation is never called an unused operation', async () => {
    const conflict = new ResponseError(
      4001 as never,
      'Function execution conflicts with current state.',
      { source: 'https://kernel.test', id: 'install' } as never,
      { code: 'IDEMPOTENCY_KEY_CONFLICT', details: {} } as never,
    )
    const { text, json } = await shown((machine) =>
      formatKernelError(conflict, machine, undefined, false, { lifecycle: CONTEXT }),
    )
    expect(text).not.toContain('not used')
    expect(text).toContain('Nothing was started now.')
    expect(json).not.toHaveProperty('execution')
  })

  test('an Execution whose outcome could not be read is said recorded, not running', async () => {
    const lost = transportFailure('Timed out.', 'timeout', {
      kind: 'invocation',
      delivery: 'unknown',
    })
    const started = { ...CONTEXT, started: 'execution-1' as never }
    const { text, json } = await shown((machine) =>
      formatKernelError(lost, machine, undefined, false, { lifecycle: started }),
    )
    expect(text).toContain(
      'The Kernel recorded the install as execution-1; this command could not read its outcome.',
    )
    expect(text).toContain('Read this run: astrale execution status execution-1 -i app')
    expect(text).toContain('Wait for it: astrale execution result execution-1 --wait -i app')
    expect(text).not.toContain('Delivery is unknown')
    expect(json).toMatchObject({
      error: 'TIMEOUT',
      execution: 'execution-1',
      operation: CONTEXT.recovery.operation,
      observe: 'astrale execution status execution-1 -i app',
      follow: 'astrale execution result execution-1 --wait -i app',
    })
  })
})

describe('an answer that leaves the outcome unknown never says that nothing started', () => {
  const answered = (code: number, reason: string) =>
    new ResponseError(
      code as never,
      'The Kernel does not say.',
      { source: 'https://kernel.test', id: 'lost' } as never,
      { code: reason, details: {} } as never,
    )
  const lost = transportFailure('The connection closed.', 'receive', {
    kind: 'invocation',
    delivery: 'unknown',
  })
  const failures = [
    ['OUTCOME_UNKNOWN (5002)', answered(5002, 'FUNCTION_OUTCOME_UNKNOWN')],
    ['DEADLINE_EXCEEDED (4005)', answered(4005, 'DEADLINE_EXCEEDED')],
    ['CANCELLED (4004)', answered(4004, 'CANCELLED')],
    ['INTERNAL_ERROR (5000)', answered(5000, 'INTERNAL_ERROR')],
    ['BACKEND_UNAVAILABLE (5001)', answered(5001, 'OF_A_LATER_KERNEL')],
    ['a dropped connection', lost],
    [
      "the CLI's own timeout",
      new SessionError('Session operation timed out.', { failure: 'timeout' }),
    ],
    ['an answer it cannot read', new TypeError('Kernel returned a non-durable install.')],
  ] as const

  /** @evidence TEST-CLI-CONNECTION-UNKNOWN-OUTCOME-KEEPS-OPERATION */
  for (const lifecycle of ['install', 'uninstall'] as const) {
    for (const [name, error] of failures) {
      test(`${name}: the ${lifecycle} may have started, and its own operation tells`, async () => {
        const { text, json } = await shown((machine) =>
          formatKernelError(error, machine, undefined, false, {
            lifecycle: { ...CONTEXT, lifecycle },
          }),
        )
        expect(text).toContain(
          `Outcome unknown: the ${lifecycle} may have started under operation ${CONTEXT.recovery.operation}.`,
        )
        expect(text).toContain(
          `Get its outcome, or start it once if it never did: ${CONTEXT.recovery.resend}`,
        )
        expect(text).not.toMatch(/not started|was not used|fresh|--timeout|Delivery is unknown/iu)
        expect(json).toMatchObject({
          lifecycle,
          operation: CONTEXT.recovery.operation,
          resend: CONTEXT.recovery.resend,
        })
        expect(json).not.toHaveProperty('execution')
        expect(json).not.toHaveProperty('fresh')
        expect(failureExitCode(error)).toBe(1)
        expect(outcomeKnown({ ...CONTEXT, lifecycle }, error)).toBe(false)
      })
    }
  }

  test('a refusal of a request sent again says nothing of the first one', async () => {
    const context = { ...CONTEXT, savedRequest: true as const }
    for (const error of [
      answered(4001, 'SCHEMA_CHANGE_ACTIVE'),
      transportFailure('Send failed.', 'send', { kind: 'invocation', delivery: 'not-sent' }),
    ]) {
      const { text, json } = await shown((machine) =>
        formatKernelError(error, machine, undefined, false, { lifecycle: context }),
      )
      expect(text).toContain('Outcome unknown: the install may have started under operation')
      expect(json).toMatchObject({ savedRequest: true, resend: CONTEXT.recovery.resend })
      expect(json).not.toHaveProperty('fresh')
      expect(outcomeKnown(context, error)).toBe(false)
      expect(outcomeKnown(CONTEXT, error)).toBe(true)
    }
  })

  /** @evidence TEST-CLI-CONNECTION-NOT-STARTED-NEEDS-REFUSAL */
  test('"not started" cannot be said of a state no refusal established', () => {
    const refused = requestState(answered(4001, 'SCHEMA_CHANGE_ACTIVE'))
    if (refused.kind !== 'refused') throw new Error('Expected a refusal.')
    expect(notStarted(CONTEXT, refused).lines[0]).toContain('Not started')
    // @ts-expect-error -- only requestState makes a refused state
    const asserted: RequestState = { kind: 'refused' }
    // @ts-expect-error -- nor can a command pass one it wrote itself
    const notes = () => notStarted(CONTEXT, { kind: 'refused' })
    expect([asserted, notes]).toHaveLength(2)
  })
})

describe('an uninstall refused for its remaining data says so in uninstall terms', () => {
  /** DATA_MIGRATION_REQUIRED as a beta.6 Kernel ends a safe uninstall, with `requirements`. */
  function refusedUninstall(
    requirements: readonly unknown[],
    message = 'Existing data requires an explicit migration before schema activation.',
  ) {
    return new IncompleteInstallation(
      installation('failed', {
        kind: 'failed',
        error: {
          code: 'DATA_MIGRATION_REQUIRED',
          message,
          details: { previous: 'sha256:p', target: 'sha256:t', requirements, report: {} },
        },
      }),
      'uninstall',
    )
  }
  const item = { kind: 'definition', ref: { kind: 'class', name: 'Item', origin: 'qa.test' } }
  const uninstall = { ...CONTEXT, lifecycle: 'uninstall' as const }

  test('data a safe uninstall would delete: how much of which Class, delete it or --destructive', async () => {
    const error = refusedUninstall([
      {
        operation: 'remove-facts',
        reason: 'destructive-change',
        subject: item,
        work: { observedFacts: 1 },
      },
    ])
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(error, machine, uninstall),
    )
    expect(text).toContain('DATA_MIGRATION_REQUIRED: Data of the Domains to uninstall remains.')
    expect(text).toContain('Item (qa.test): 1 fact remains.')
    expect(text).toContain(
      'A safe uninstall never deletes data: delete it, or uninstall with --destructive to delete it with the Domains.',
    )
    expect(text).toContain('nothing was uninstalled')
    expect(text).not.toContain('schema activation')
    // The machine document keeps the Kernel's own message and details.
    expect(json.message).toBe(
      'Existing data requires an explicit migration before schema activation.',
    )
  })

  /** What a person reads: the same under a message that states the data and one fixed per code. */
  const told = async (requirements: readonly unknown[]) => {
    const read = async (message?: string) => {
      const error = refusedUninstall(requirements, message)
      return (await shown((machine) => renderIncompleteInstallation(error, machine, uninstall)))
        .text
    }
    const text = await read('Uninstall refused: qa.test:class.Item still holds 3 facts.')
    expect(await read()).toBe(text)
    return text
  }

  /** The work of a Class the Kernel stopped counting at a bound. */
  const aboveBound = {
    maximumBytes: 10_000_000,
    maximumFacts: 10_000,
    observedBytes: 2_039_127,
    observedFacts: 10_001,
  }

  test('a safe uninstall of more data than the Kernel counts: at least that much, the same remedy', async () => {
    const text = await told([
      { operation: 'remove-facts', reason: 'destructive-change', subject: item, work: aboveBound },
    ])
    expect(text).toContain('DATA_MIGRATION_REQUIRED: Data of the Domains to uninstall remains.')
    expect(text).toContain('Item (qa.test): at least 10001 facts remain.')
    // --destructive deletes it whatever its size: nobody has to delete down to a bound first.
    expect(text).toContain('or uninstall with --destructive to delete it with the Domains.')
    expect(text).not.toContain('until at most')
  })

  test('more than one uninstall deletes: down to the bound first, which --destructive does not lift', async () => {
    const text = await told([
      { operation: 'remove-facts', reason: 'budget-exceeded', subject: item, work: aboveBound },
    ])
    expect(text).toContain(
      'DATA_MIGRATION_REQUIRED: More data of the Domains to uninstall remains than one uninstall deletes.',
    )
    expect(text).toContain('Item (qa.test): at least 10001 facts remain.')
    expect(text).toContain(
      'Delete facts of each such Class until at most 10000 facts and 10000000 bytes of it remain, then uninstall again.',
    )
    expect(text).not.toContain('--destructive')
  })

  test('Edges that restrict a deletion: delete them first, which --destructive does not do', async () => {
    const owns = { kind: 'definition', ref: { kind: 'class', name: 'Owns', origin: 'crm.test' } }
    const restricting = (observedFacts: number) =>
      told([
        {
          operation: 'remove-facts',
          reason: 'restricted-deletion',
          subject: owns,
          work: { observedFacts },
        },
      ])
    const text = await restricting(2)
    expect(text).toContain(
      'Owns (crm.test): 2 facts restrict the deletion of Nodes the uninstall removes.',
    )
    expect(text).toContain('Delete the Edges that restrict a deletion, then uninstall again.')
    expect(text).not.toContain('--destructive')
    expect(await restricting(1)).toContain('Owns (crm.test): 1 fact restricts the deletion')
  })

  test('a reason it does not know: what remains, and no step', async () => {
    const text = await told([
      {
        operation: 'remove-facts',
        reason: 'of-a-later-kernel',
        subject: item,
        work: { observedFacts: 2 },
      },
    ])
    expect(text).toContain('Item (qa.test): 2 facts remain.')
    expect(text).not.toMatch(/delete|--destructive/iu)
  })

  test('above the byte bound alone: at least that many bytes too', async () => {
    const text = await told([
      {
        operation: 'remove-facts',
        reason: 'budget-exceeded',
        subject: item,
        work: { ...aboveBound, observedFacts: 40, observedBytes: 10_000_001 },
      },
    ])
    expect(text).toContain('Item (qa.test): at least 40 facts (at least 10000001 bytes) remain.')
  })
})

describe('a replayed end is the recorded one, said once and in the past tense', () => {
  const replayed: LifecycleContext = {
    ...CONTEXT,
    started: 'execution-1' as never,
    replayed: true,
  }

  test('a replayed failure: its recorded outcome, no claim that it ran before, and the marker in --json', async () => {
    const error = new IncompleteInstallation(installation('failed', REFUSED))
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(error, machine, replayed),
    )
    expect(text).toContain(
      `Operation ${CONTEXT.recovery.operation} was already recorded as execution-1: this is its recorded outcome.`,
    )
    // The replay line already says the operation is used.
    expect(text).not.toContain('is used: running it again')
    expect(text).toContain(
      'Try again with a fresh operation: astrale domain install https://a.test -i app',
    )
    expect(json).toMatchObject({ execution: 'execution-1', replayed: true })
  })

  test('a replay whose Execution was deleted says so: its recorded outcome all the same', async () => {
    const deleted = installation('deleted', {
      kind: 'failed',
      error: { code: 'SCHEMA_INPUT_INVALID', message: 'Refused.' },
    })
    const { text } = await shown((machine) =>
      renderIncompleteInstallation(new IncompleteInstallation(deleted), machine, replayed),
    )
    expect(text).toContain(
      `Operation ${CONTEXT.recovery.operation} was already recorded as execution-1, deleted since: this is its recorded outcome.`,
    )
  })

  test('a fresh run the Kernel marks so never says it ran before', async () => {
    const error = new IncompleteInstallation(installation('failed', REFUSED))
    const fresh = { ...replayed, replayed: false }
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(error, machine, fresh),
    )
    expect(text).not.toContain('already recorded')
    expect(json.replayed).toBe(false)
  })

  test('recorded offenders and remaining data are told as they were when it ran', async () => {
    const install = new IncompleteInstallation(
      installation('failed', {
        kind: 'failed',
        error: {
          code: 'DATA_MIGRATION_REQUIRED',
          message: 'Existing data requires an explicit migration before schema activation.',
          details: {
            report: {
              rules: [
                {
                  class: { kind: 'class', name: 'Item', origin: 'qa.test' },
                  property: 'qa.test:class.Item.property.category',
                  family: 'required',
                  verdict: 'refuted',
                  count: { bound: 'exact', unit: 'facts', value: 2 },
                  offenders: [],
                  truncated: false,
                },
                {
                  class: { kind: 'class', name: 'Item', origin: 'qa.test' },
                  property: 'qa.test:class.Item.property.label',
                  family: 'value',
                  verdict: 'refuted',
                  count: { bound: 'exact', unit: 'values', value: 1 },
                  offenders: [{ observed: 'too long' }],
                  truncated: false,
                },
              ],
            },
          },
        },
      }),
    )
    const { text } = await shown((machine) =>
      renderIncompleteInstallation(install, machine, replayed),
    )
    expect(text).toContain(
      'DATA_MIGRATION_REQUIRED: When it ran, the stored data broke 2 rules of the new schema:',
    )
    expect(text).toContain('Item.category (qa.test): required, was missing on 2 facts')
    expect(text).toContain('Item.label (qa.test): 1 value was not allowed: "too long"')
    expect(text).toContain(
      'Repair what still breaks them, then install again with a fresh operation.',
    )

    const uninstall = new IncompleteInstallation(
      installation('failed', {
        kind: 'failed',
        error: {
          code: 'DATA_MIGRATION_REQUIRED',
          message: 'Uninstall refused.',
          details: {
            requirements: [
              {
                operation: 'remove-facts',
                reason: 'destructive-change',
                subject: {
                  kind: 'definition',
                  ref: { kind: 'class', name: 'Item', origin: 'qa.test' },
                },
                work: { observedFacts: 3 },
              },
            ],
          },
        },
      }),
      'uninstall',
    )
    const removal = await shown((machine) =>
      renderIncompleteInstallation(uninstall, machine, { ...replayed, lifecycle: 'uninstall' }),
    )
    expect(removal.text).toContain(
      'DATA_MIGRATION_REQUIRED: When it ran, data of the Domains to uninstall remained.',
    )
    expect(removal.text).toContain('Item (qa.test): 3 facts remained.')
  })

  test('a replayed Execution still running: it was already recorded, nothing was recorded again', async () => {
    const running = installation('running')
    const lines: string[] = []
    const original = console.log
    console.log = (...values: unknown[]) => void lines.push(values.join(' '))
    try {
      renderRunning(running, replayed, true)
    } finally {
      console.log = original
    }
    expect(stripVTControlCharacters(lines.join('\n'))).toContain(
      `Operation ${CONTEXT.recovery.operation} was already recorded as execution-1: nothing was recorded again.`,
    )
    expect(runningReport(running, replayed)).toMatchObject({
      replayed: true,
      follow: 'astrale execution result execution-1 --wait -i app',
    })
    expect(runningReport(running, replayed)).not.toHaveProperty('replay')
    expect(runningReport(running, CONTEXT)).not.toHaveProperty('replayed')
  })
})

describe('an install refused for its stored data summarizes the migration report', () => {
  const owner = (name: string) => ({ kind: 'class', name, origin: 'qa.test' })
  const facts = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      fact: { id: `0000000${index}-0000-4000-8000-000000000000`, kind: 'node' },
      property: 'qa.test:class.Item.property.category',
    }))
  const refused = new IncompleteInstallation(
    installation('failed', {
      kind: 'failed',
      error: {
        code: 'DATA_MIGRATION_REQUIRED',
        message: 'Existing data requires an explicit migration before schema activation.',
        details: {
          requirements: [
            {
              operation: 'populate-required',
              reason: 'invalid-existing',
              subject: { kind: 'property', key: 'qa.test:class.Item.property.category' },
              work: { observedFacts: 4 },
            },
          ],
          report: {
            complete: true,
            planned: 3,
            held: 1,
            truncated: false,
            rules: [
              {
                class: owner('Item'),
                property: 'qa.test:class.Item.property.category',
                family: 'required',
                reason: 'narrowed',
                verdict: 'refuted',
                count: { bound: 'exact', unit: 'facts', value: 4 },
                offenders: facts(4),
                truncated: false,
              },
              {
                class: owner('Item'),
                property: 'qa.test:class.Item.property.label',
                family: 'value',
                reason: 'narrowed',
                verdict: 'refuted',
                count: { bound: 'atLeast', unit: 'values', value: 2 },
                offenders: [{ observed: 'a label that is far too long' }, { observed: 'durable' }],
                truncated: true,
              },
            ],
          },
        },
      },
    }),
  )

  test('which rules break, how much data breaks each, the first offenders, and --mode maintenance', async () => {
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(refused, machine, CONTEXT),
    )
    // The summary is the headline: the Kernel's message says the same, so a human reads it once.
    expect(text).toContain(
      'DATA_MIGRATION_REQUIRED: The stored data breaks 2 rules of the new schema:',
    )
    expect(text).not.toContain('schema activation')
    expect(text).toContain(
      'Item.category (qa.test): required, missing on 4 facts: 00000000-0000-4000-8000-000000000000, ' +
        '00000001-0000-4000-8000-000000000000, 00000002-0000-4000-8000-000000000000 and 1 more',
    )
    expect(text).toContain(
      'Item.label (qa.test): at least 2 values not allowed: "a label that is far too long", "durable" and more',
    )
    expect(text).toContain('Repair that data, then install again with a fresh operation.')
    expect(text).toContain(
      'Or repair it in a Root maintenance session, the Instance closed meanwhile: astrale domain install https://a.test -i app --mode maintenance',
    )
    // The machine document keeps the Kernel's message and the whole report in the status.
    expect(json.message).toBe(
      'Existing data requires an explicit migration before schema activation.',
    )
    expect(json.status).toMatchObject({
      outcome: { error: { details: { report: { planned: 3 } } } },
    })
  })

  test('a maintenance install is never told to open a maintenance session', async () => {
    const maintenance = {
      ...CONTEXT,
      recovery: { ...CONTEXT.recovery, fresh: `${CONTEXT.recovery.fresh} --mode maintenance` },
    }
    const { text } = await shown((machine) =>
      renderIncompleteInstallation(refused, machine, maintenance),
    )
    expect(text).not.toContain('Or repair it in a Root maintenance session')
  })

  /** The same refusal with other details, for a check that did not finish. */
  const unfinished = async (details: unknown) => {
    const read = async (message: string) => {
      const error = { code: 'DATA_MIGRATION_REQUIRED', message, details }
      const { text, json } = await shown((machine) =>
        renderIncompleteInstallation(
          new IncompleteInstallation(installation('failed', { kind: 'failed', error })),
          machine,
          CONTEXT,
        ),
      )
      expect(json.message).toBe(message)
      return text
    }
    const text = await read('validate-existing qa.test. Migrate the data online.')
    expect(await read('Existing data requires an explicit migration.')).toBe(text)
    return text
  }
  const unchecked = (subject: unknown, work: unknown = {}) => ({
    operation: 'validate-existing',
    reason: 'budget-exceeded',
    subject,
    work,
  })
  const undecided = {
    class: owner('Item'),
    property: 'qa.test:class.Item.property.category',
    family: 'required',
    verdict: 'undecided',
    undecided: 'timeout',
    count: { bound: 'atLeast', unit: 'facts', value: 0 },
    offenders: [],
    truncated: false,
  }

  test('more data than the Host lets it read: nothing to repair, the bound to raise', async () => {
    const domain = { kind: 'domain', origin: 'qa.test' }
    const work = { observedFacts: 1603, maximumFacts: 1500 }
    const text = await unfinished({
      requirements: [unchecked(domain, work), unchecked(domain, work)],
    })
    expect(text).toContain(
      'DATA_MIGRATION_REQUIRED: The stored data could not be checked in full against the new schema:',
    )
    expect(
      text.match(/qa\.test: more to read than the Host allows one schema change \(1500 facts\)/gu),
    ).toHaveLength(1)
    expect(text).toContain(
      'The Host operator must raise that bound, then install again with a fresh operation.',
    )
    expect(text).not.toMatch(/repair|--mode maintenance/iu)
  })

  test('rules without a verdict: not broken, and nothing to repair', async () => {
    const text = await unfinished({
      requirements: [unchecked({ kind: 'definition', ref: owner('Item') })],
      report: { rules: [undecided], truncated: false },
    })
    expect(text).toContain('The stored data could not be checked in full against the new schema:')
    expect(text).toContain('Item.category (qa.test): required rule not decided (timeout)')
    expect(text).not.toMatch(/breaks|repair|raise|--mode maintenance/iu)
  })

  test('a broken rule beside one without a verdict: one is broken, and it needs a repair', async () => {
    const text = await unfinished({
      requirements: [unchecked({ kind: 'definition', ref: owner('Item') })],
      report: {
        rules: [undecided, { ...undecided, verdict: 'refuted', undecided: undefined }],
        truncated: false,
      },
    })
    expect(text).toContain('The stored data breaks 1 rule of the new schema:')
    expect(text).toContain('required rule not decided (timeout)')
    expect(text).toContain('Repair that data, then install again with a fresh operation.')
  })
})

describe('a refusal says what its details state, whatever its message', () => {
  const refused = async (
    code: string,
    message: string,
    details: unknown,
    lifecycle: 'install' | 'uninstall' = 'install',
  ) => {
    const outcome = { kind: 'failed', error: { code, message, details } }
    const error = new IncompleteInstallation(installation('failed', outcome), lifecycle)
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(error, machine, { ...CONTEXT, lifecycle }),
    )
    expect(text).toStartWith(`✖ ${code}: ${message}\n`)
    expect(json).toMatchObject({ error: code, message, status: { outcome } })
    return text
  }
  const revision = (digit: string) => `sha256:${digit.repeat(64)}`

  /** One code with the messages Kernels give it: composed from its cause, then fixed per code. */
  const REFUSALS = [
    {
      name: 'a scope toward a Kernel target: the Edge, and that only Root writes it',
      code: 'SCHEMA_REQUIREMENTS_UNSATISFIED',
      messages: [
        'Installer lacks the required authority. A scope toward a Kernel target installs only under Root.',
        'Domain installation requirements are not satisfied.',
      ],
      details: {
        denials: [
          {
            kind: 'create',
            edges: [
              {
                class: 'kernel.astrale.ai:class.scope_call',
                target: 'kernel.astrale.ai:function.mutate',
              },
            ],
          },
        ],
      },
      lines: [
        'denied: create kernel.astrale.ai:class.scope_call toward kernel.astrale.ai:function.mutate',
        'Only Root may do this (`--as root`).',
      ],
    },
    {
      name: 'a Role binding: the Edge, and what an Identity other than Root must hold',
      code: 'SCHEMA_REQUIREMENTS_UNSATISFIED',
      messages: [
        'Installer lacks the required authority. Install as Root, or as an Identity that holds can_grant_extension toward each denied Role (can_revoke_extension to remove a binding); only the installation of a Domain that names it granter of that Role writes this Edge.',
        'Domain installation requirements are not satisfied.',
      ],
      details: {
        denials: [
          {
            kind: 'create',
            edges: [
              { class: 'kernel.astrale.ai:class.extends_with', target: 'crm.test:core.editor' },
            ],
          },
        ],
      },
      lines: [
        'denied: create kernel.astrale.ai:class.extends_with toward crm.test:core.editor',
        'Root may do this (`--as root`), or an Identity that holds can_grant_extension toward each denied Role',
      ],
    },
    {
      name: 'a release in the legacy shape: the Operations',
      code: 'SCHEMA_REQUIREMENTS_UNSATISFIED',
      messages: [
        'Installer lacks required authority Operations.',
        'Domain installation requirements are not satisfied.',
      ],
      details: { denials: [{ kind: 'grant', operations: ['use', 'edit'] }] },
      lines: ['denied: grant use, edit', 'Root may do this (`--as root`).'],
    },
    {
      name: 'a moved revision: which Domain, the expected and the actual one',
      code: 'SCHEMA_REVISION_CONFLICT',
      messages: [
        'Domain crm.test revision guard failed.',
        'Domain revision conflicts with current state.',
      ],
      details: { phase: 'guard', origin: 'crm.test', expected: revision('1'), actual: null },
      lines: [`crm.test: expected ${revision('1')}, found none`],
    },
    {
      name: 'a moved Registry: another change came first',
      code: 'SCHEMA_REVISION_CONFLICT',
      messages: [
        'Another schema change moved the Registry this install was decided on; request it again.',
        'Domain revision conflicts with current state.',
      ],
      details: { phase: 'registry', expected: revision('1'), actual: revision('2') },
      lines: ['Another schema change was activated first: send a new request.'],
    },
    {
      name: 'a missing dependency: which Domain requires which',
      code: 'SCHEMA_DEPENDENCY_MISSING',
      messages: ['Domain crm.test requires proven ready mail.test.', 'Domain schema is invalid.'],
      details: {
        phase: 'dependency',
        origin: 'crm.test',
        dependency: 'mail.test',
        expected: revision('1'),
      },
      lines: [`crm.test requires mail.test at ${revision('1')}, installed and ready`],
    },
    {
      name: 'an invalid release: which Domain, and which part of it',
      code: 'SCHEMA_ARTIFACT_INVALID',
      messages: [
        'Domain crm.test is invalid on the closure it was built against: mail.test has no Class Thread.',
        'Domain schema is invalid.',
      ],
      details: { phase: 'bundle', origin: 'crm.test' },
      lines: ['Domain: crm.test', 'phase: bundle'],
    },
    {
      name: 'a deployment that no longer serves',
      code: 'SCHEMA_ARTIFACT_UNAVAILABLE',
      messages: ['Domain deployment is retired.', 'Domain Runtime artifact is unavailable.'],
      details: { phase: 'release', origin: 'crm.test', deployment: 'dep-1' },
      lines: ['Domain: crm.test', 'deployment: dep-1'],
    },
    {
      name: 'a purge that would break a count: the Edge Class, its end and the Purgeable Class',
      code: 'SCHEMA_PURGEABLE_MINIMUM',
      messages: [
        'Edge Class crm.test:class.about requires an Edge at its source endpoint that a purge of crm.test:class.Draft would erase.',
        'An Edge Class requires an Edge at one end that a purge of a Node at its other would erase.',
      ],
      details: {
        breaches: [
          { edge: 'crm.test:class.about', endpoint: 'source', purgeable: 'crm.test:class.Draft' },
        ],
      },
      lines: [
        'crm.test:class.about requires an Edge at its source endpoint that a purge of crm.test:class.Draft would erase',
      ],
    },
    {
      name: 'an address the Kernel cannot reach',
      code: 'SCHEMA_DOMAIN_ADDRESS_NOT_PUBLIC',
      messages: [
        'Remote Domain source does not resolve exclusively to public addresses.',
        'Remote Domain source is outside the public address scope.',
      ],
      details: { phase: 'release', requiredScope: 'public' },
      lines: ['Expose the Domain through a public HTTPS URL or public tunnel, then retry.'],
    },
    {
      name: 'a changed issuer: both issuers, and how to consent',
      code: 'SCHEMA_UPGRADE_INCOMPATIBLE',
      messages: [
        'Domain crm.test issuer cannot change across replacement.',
        'Schema operation is not supported.',
      ],
      details: {
        phase: 'upgrade',
        origin: 'crm.test',
        issue: 'issuer-changed',
        installedIssuer: 'https://old.test',
        replacementIssuer: 'https://new.test',
      },
      lines: [
        'installed issuer: https://old.test',
        'replacement issuer: https://new.test',
        '--allow-issuer-change=crm.test',
      ],
    },
    {
      name: 'a consent given for other issuers: what it named, and to plan the install again',
      code: 'SCHEMA_UPGRADE_INCOMPATIBLE',
      messages: [
        'Domain crm.test issuer consent does not match the installed and served issuers.',
        'Schema operation is not supported.',
      ],
      details: {
        phase: 'upgrade',
        origin: 'crm.test',
        issue: 'issuer-changed',
        installedIssuer: 'https://old.test',
        replacementIssuer: 'https://new.test',
        consented: { from: 'https://older.test', to: 'https://new.test' },
      },
      lines: [
        'consented: https://older.test -> https://new.test',
        'Run the install again to plan it from the current installation.',
      ],
    },
    {
      name: 'too many replaced issuers in flight: how many, and what ends them',
      code: 'SCHEMA_UPGRADE_INCOMPATIBLE',
      messages: [
        'Domain crm.test already keeps 8 replaced issuers in flight.',
        'Schema operation is not supported.',
      ],
      details: { phase: 'upgrade', origin: 'crm.test', issue: 'in-flight-limit', inFlight: 8 },
      lines: ['replaced issuers in flight: 8', 'or install again with --revoke-previous'],
    },
  ] as const

  for (const { name, code, messages, details, lines } of REFUSALS) {
    test(name, async () => {
      for (const message of messages) {
        const text = await refused(code, message, details)
        for (const line of lines) expect(text).toContain(line)
      }
    })
  }

  test('an uninstall names every dependent that blocks it', async () => {
    const target = { origin: 'mail.test', revision: revision('1') }
    const dependent = (...path: string[]) => ({
      domain: { origin: path[0], revision: revision('2') },
      path,
    })
    const details = {
      targets: [target],
      dependents: [
        dependent('crm.test', 'mail.test'),
        dependent('b.test', 'crm.test', 'mail.test'),
      ],
    }
    for (const message of [
      'Selected Domains have active dependents.',
      'Domain has active dependents.',
    ]) {
      const text = await refused('SCHEMA_DEPENDENTS_PRESENT', message, details, 'uninstall')
      expect(text).toContain('dependent: crm.test -> mail.test')
      expect(text).toContain('dependent: b.test -> crm.test -> mail.test')
      expect(text).toContain('Uninstall its dependents first, or in the same command.')
    }
  })

  test('an upgrade refused for a cause the Kernel does not state names its Domain, and no step', async () => {
    // A Core element changed on both sides, then a capability that names a Role the Core lacks.
    for (const message of [
      'Scalar merge reached an impossible recursive branch.',
      'Domain crm.test capability names the Role crm.test:core.editor, absent from its Core.',
      'Schema operation is not supported.',
    ]) {
      const stated = (details: unknown) => refused('SCHEMA_UPGRADE_INCOMPATIBLE', message, details)
      const bare = await stated({})
      expect(bare).not.toMatch(/uninstall|--destructive|immutable/iu)
      const named = await stated({ phase: 'upgrade', origin: 'crm.test' })
      expect(named.replace('  Domain: crm.test\n', '')).toBe(bare)
      // An issue it does not know is not stated either.
      const later = { phase: 'upgrade', origin: 'crm.test', issue: 'of-a-later-kernel' }
      expect(await stated(later)).toBe(named)
    }
  })

  test('a detail the Kernel did not state, or not in its shape, is never shown', async () => {
    const bare = await refused('SCHEMA_ARTIFACT_INVALID', 'Domain schema is invalid.', {})
    const unstated: readonly (readonly [string, unknown])[] = [
      ['SCHEMA_ARTIFACT_INVALID', null],
      ['SCHEMA_ARTIFACT_INVALID', { phase: 'artifact' }],
      ['SCHEMA_REQUIREMENTS_UNSATISFIED', { denials: [null, { kind: 'create', edges: [{}] }] }],
      ['SCHEMA_REVISION_CONFLICT', { phase: 'guard', origin: 'crm.test', expected: 1 }],
      ['SCHEMA_REVISION_CONFLICT', { phase: 'registry' }],
      ['SCHEMA_DEPENDENTS_PRESENT', { dependents: [{ path: ['crm.test'] }] }],
      ['SCHEMA_DEPENDENCY_MISSING', { origin: 'crm.test\u001b[2J' }],
      ['SCHEMA_OF_A_LATER_KERNEL', { origin: 'crm.test' }],
    ]
    for (const [code, details] of unstated) {
      const text = await refused(code, 'Domain schema is invalid.', details)
      expect(text).toBe(bare.replace('SCHEMA_ARTIFACT_INVALID', code))
    }
  })

  test('a long list is bounded, and says how much more there is', async () => {
    const edges = Array.from({ length: 40 }, (_, index) => ({
      class: 'kernel.astrale.ai:class.extends_with',
      target: `crm.test:core.role${index}`,
    }))
    const text = await refused('SCHEMA_REQUIREMENTS_UNSATISFIED', 'Not satisfied.', {
      denials: [{ kind: 'delete', edges }],
    })
    expect(text.match(/denied: delete/g)).toHaveLength(32)
    expect(text).toContain('and 8 more')
    expect(text).toContain('holds can_revoke_extension toward each denied Role')
  })
})

test('an interrupted wait tells a human what the Kernel recorded and how to follow it', async () => {
  const lines: string[] = []
  const original = { log: console.log, error: console.error }
  console.log = console.error = (...values: unknown[]) => void lines.push(values.join(' '))
  try {
    renderInterruptedWait({ ...CONTEXT, started: 'execution-1' as never, replayed: true }, false)
    renderInterruptedWait({ ...CONTEXT, lifecycle: 'uninstall' }, false)
  } finally {
    Object.assign(console, original)
  }
  const text = stripVTControlCharacters(lines.join('\n'))
  expect(text).toContain(
    'Stopped waiting: the Kernel recorded the install as execution-1, and stopping here does not cancel it.',
  )
  expect(text).toContain('Wait for it: astrale execution result execution-1 --wait -i app')
  expect(text).toContain(
    `Operation ${CONTEXT.recovery.operation} was already recorded as execution-1: nothing was recorded again.`,
  )
  // Its state was not read: nothing says that it runs.
  expect(text).not.toMatch(/already runs|continues/u)
  expect(text).toContain('Interrupted before the Kernel answered the uninstall.')
  expect(text).toContain(
    `Outcome unknown: the uninstall may have started under operation ${CONTEXT.recovery.operation}.`,
  )
  expect(text).toContain(
    `Get its outcome, or start it once if it never did: ${CONTEXT.recovery.resend}`,
  )
  expect(text).not.toContain('fresh')
})

describe('while the outcome is unknown, nothing advises a new install', () => {
  const NEW = /nothing was installed|install again|Run the install again|try again|then retry/iu
  const refusal = (code: number, reason: string, details: object) =>
    new ResponseError(
      code as never,
      'The Kernel refused.',
      { source: 'https://kernel.test', id: 'x' } as never,
      { code: reason, details } as never,
    )
  const refusals = () => [
    refusal(4001, 'SCHEMA_REVISION_CONFLICT', { cause: 'REVISION_NOT_EXPECTED' }),
    refusal(4001, 'SCHEMA_REVISION_CONFLICT', { cause: 'RELEASE_NOT_EXPECTED' }),
    refusal(5001, 'SCHEMA_BACKEND_FAILED', { cause: 'DEPLOYMENT_UNREACHABLE', path: '/domains/0' }),
    refusal(5001, 'SCHEMA_BACKEND_FAILED', { cause: 'RECORD_UNAVAILABLE' }),
    refusal(1003, 'SCHEMA_DOMAIN_ADDRESS_NOT_PUBLIC', { cause: 'ADDRESS_NOT_PUBLIC' }),
    refusal(4001, 'DATA_MIGRATION_REQUIRED', {
      requirements: [{ operation: 'remove-facts', reason: 'destructive-change' }],
    }),
  ]
  const context = { ...CONTEXT, entries: 1 }

  /** @evidence TEST-CLI-CONNECTION-UNKNOWN-OUTCOME-ADVISES-NO-NEW-INSTALL */
  test('neither the text nor the hint of --json does, whatever made it unknown', async () => {
    const resent = refusals().map((error) => (markSentAgain(error), error))
    const again = refusals()
    const unknown = refusals().map(({ reason }) => refusal(5002, reason!.code, reason!.details!))
    for (const [errors, lifecycle] of [
      [resent, context],
      [again, { ...context, savedRequest: true as const }],
      [unknown, context],
      [resent, { ...context, lifecycle: 'uninstall' as const }],
      // The outcome of a recorded one could not be read.
      [refusals(), { ...context, started: 'execution-1' as never }],
    ] as const) {
      for (const error of errors) {
        const { text, json } = await shown((machine) =>
          formatKernelError(error, machine, undefined, false, { lifecycle }),
        )
        expect(text).toMatch(/Outcome unknown|could not read its outcome/u)
        expect(text, `${error.code} ${JSON.stringify(error.reason)}`).not.toMatch(NEW)
        expect(json.hint ?? '').not.toMatch(NEW)
        expect(json).not.toHaveProperty('fresh')
        // The cause is still named: only its advice is held back.
        const { cause } = error.reason!.details as { readonly cause?: string }
        if (cause !== undefined) expect(text).toContain(`cause: ${cause}`)
      }
    }
  })

  test('a call of the install operation advises none either', async () => {
    const callable = '/:kernel.astrale.ai:function.install'
    for (const error of refusals()) {
      markSentAgain(error)
      const { text, json } = await shown((machine) =>
        formatKernelError(new EffectFailure(error, { callable }), machine),
      )
      expect(text).toContain('It may have run: check before repeating it.')
      expect(text).not.toMatch(NEW)
      expect(json.hint).toBe('It may have run: check before repeating it.')
    }
  })

  test('a refusal sent once keeps its advice', async () => {
    const [moved] = refusals()
    const { text, json } = await shown((machine) =>
      formatKernelError(moved!, machine, undefined, false, { lifecycle: context }),
    )
    expect(text).toContain('nothing was installed. Run the install again')
    expect(json.hint).toContain('nothing was installed. Run the install again')
  })

  test('an operation, a position and an id are taken only as what they are', async () => {
    const position = (path: string) => refusal(5001, 'SCHEMA_BACKEND_FAILED', { path })
    expect(outcomeKnown(context, position('/domains/0'))).toBe(true)
    // A position outside the request, or in one of unknown size, proves nothing.
    expect(outcomeKnown(context, position('/domains/1'))).toBe(false)
    expect(outcomeKnown(CONTEXT, position('/domains/0'))).toBe(false)
    // An id that reads as a flag never enters a printed command.
    const odd = refusal(5002, 'FUNCTION_OUTCOME_UNKNOWN', { execution: '--help' })
    const { text, json } = await shown((machine) =>
      formatKernelError(odd, machine, undefined, false, { lifecycle: context }),
    )
    expect(text).toContain(`start it once if it never did: ${CONTEXT.recovery.resend}`)
    expect(text).not.toContain('--help')
    expect(json).not.toHaveProperty('execution')
  })

  test('an Execution the engine lost is neither running nor ended', async () => {
    const lost = installation('expired')
    expect(stillRunning((lost as { status: never }).status)).toBe(false)
    const error = new IncompleteInstallation(lost)
    const { text, json } = await shown((machine) =>
      renderIncompleteInstallation(error, machine, CONTEXT),
    )
    const said = [
      'Nothing runs it now and no outcome is recorded, so whether it changed the Instance is not known: check with astrale domain list -i app',
      'Some Kernel releases start such a run again by themselves: read it again in a few minutes with astrale execution status execution-1 -i app',
      'Only if it is still expired then, end it, as it can keep every other install or uninstall from starting: astrale execution cancel execution-1 -i app',
      'The Kernel normally ends it by itself within about 12 hours, also where it refuses that.',
    ]
    expect(text).toContain('INSTALLATION_EXPIRED: Installation execution-1 is expired.')
    for (const line of said) expect(text).toContain(line)
    // The read comes before the cancel, and is not said twice.
    expect(text.indexOf('execution status')).toBeLessThan(text.indexOf('execution cancel'))
    expect(text.match(/execution status/gu)).toHaveLength(1)
    // It may never have started: nothing says that it ran, nor that the engine lost its run.
    expect(text).not.toMatch(/still runs|no longer|lost|Try again with a fresh/u)
    expect(json).toMatchObject({ error: 'INSTALLATION_EXPIRED', hint: said.join(' ') })
    expect(outcomeKnown(CONTEXT, error)).toBe(false)
    expect(failureExitCode(error)).toBe(1)
  })

  test('an expired maintenance install can hold the Instance, and no cancel is promised', async () => {
    const { text } = await shown((machine) =>
      renderIncompleteInstallation(new IncompleteInstallation(installation('expired')), machine, {
        ...CONTEXT,
        maintenance: true,
      }),
    )
    expect(text).toContain(
      'If it is still expired then, its session can hold the Instance closed to other callers: the Host operator can end it.',
    )
    expect(text).not.toMatch(/execution cancel|12 hours/u)
  })
})

describe('a conflict or a pending result says what to do next', () => {
  const refusal = (code: string, details: Record<string, string> = {}) =>
    new ResponseError(
      4001 as never,
      'Function execution conflicts with current state.',
      { source: 'https://kernel.test', id: 'conflict' } as never,
      { code, details } as never,
    )
  const uninstall = { ...CONTEXT, lifecycle: 'uninstall' as const }

  const conflictWith = (other: Partial<OperationConflict['other']>) =>
    new OperationConflict(
      refusal('SCHEMA_OPERATION_CONFLICT', {
        operation: CONTEXT.recovery.operation,
        execution: 'execution-9',
        mode: 'online',
      }),
      { execution: 'execution-9', lifecycle: 'install', mode: 'online', ...other },
    )
  const completed = { state: 'completed', outcome: { kind: 'completed', value: {} } } as never

  test('a conflict refuses this command and shows the recorded outcome it names', async () => {
    const conflict = conflictWith(completed)
    const { text, json } = await shown((machine) =>
      formatKernelError(conflict, machine, undefined, false, { lifecycle: CONTEXT }),
    )
    const message =
      `Operation ${CONTEXT.recovery.operation} is already recorded with another request, ` +
      'online install execution-9: it completed. Nothing was started now.'
    expect(text).toContain(`SCHEMA_OPERATION_CONFLICT: ${message}`)
    expect(text).toContain("Read that request's run: astrale execution status execution-9 -i app")
    expect(text).toContain(
      `If it is not what you asked for, run this install with a fresh operation: ${CONTEXT.recovery.fresh}`,
    )
    // The CLI cannot know that the recorded request is this one: no success, no replay.
    expect(text).not.toContain('already recorded as')
    expect(text).not.toContain('--operation')
    expect(json).toMatchObject({
      reason: { code: 'SCHEMA_OPERATION_CONFLICT' },
      hint: message,
      operation: CONTEXT.recovery.operation,
      conflict: {
        execution: 'execution-9',
        mode: 'online',
        state: 'completed',
        outcome: { kind: 'completed' },
      },
      observe: 'astrale execution status execution-9 -i app',
      fresh: CONTEXT.recovery.fresh,
    })
    expect(json).not.toHaveProperty('execution')
    expect(failureExitCode(conflict)).toBe(5)
  })

  test('a conflict with a request that has not ended advises to wait, never another operation', async () => {
    for (const [other, stands] of [
      [{ state: 'running' }, 'it is running'],
      [{}, 'its outcome could not be read'],
    ] as const) {
      const { text, json } = await shown((machine) =>
        formatKernelError(conflictWith(other), machine, undefined, false, { lifecycle: CONTEXT }),
      )
      expect(text).toContain(`online install execution-9: ${stands}. Nothing was started now.`)
      expect(text).toContain(
        'Wait for it before you send this install again: astrale execution result execution-9 --wait -i app',
      )
      expect(text).not.toContain('fresh')
      expect(json).not.toHaveProperty('fresh')
      expect(json).toMatchObject({
        follow: 'astrale execution result execution-9 --wait -i app',
      })
    }
    const failed = { state: 'failed', outcome: REFUSED } as never
    const { text } = await shown((machine) =>
      formatKernelError(conflictWith(failed), machine, undefined, false, { lifecycle: CONTEXT }),
    )
    expect(text).toContain('it failed (DATA_MIGRATION_REQUIRED: Repair stored data). Nothing')
  })

  test('a conflict reads the request it names: an install by its mode, else an uninstall', async () => {
    const statuses: Record<string, string> = { 'execution-9': 'running' }
    const reads = (accept: 'install' | 'uninstall') => ({
      status: async (execution: string) => {
        if (accept === 'uninstall' && execution === 'execution-install') throw new TypeError()
        return statuses[execution] === undefined ? completed : { state: statuses[execution] }
      },
    })
    const schema = { installation: reads('install'), uninstallation: reads('uninstall') } as never
    const named = (details: Record<string, string>) =>
      conflictFailure(refusal('SCHEMA_OPERATION_CONFLICT', details), schema)
    expect(await named({ execution: 'execution-9', mode: 'maintenance' })).toMatchObject({
      other: {
        execution: 'execution-9',
        lifecycle: 'install',
        mode: 'maintenance',
        state: 'running',
      },
    })
    expect(await named({ execution: 'execution-u' })).toMatchObject({
      other: {
        execution: 'execution-u',
        lifecycle: 'uninstall',
        state: 'completed',
        outcome: { kind: 'completed' },
      },
    })
    expect(((await named({})) as OperationConflict).other).toBeUndefined()
    const other = refusal('SCHEMA_CHANGE_ACTIVE')
    expect(await conflictFailure(other, schema)).toBe(other)
  })

  test('a change ended without its request is not called another one, nor waited for', async () => {
    const read = mock(async () => ({ state: 'deleted' }))
    const schema = { installation: { status: read }, uninstallation: { status: read } } as never
    const details = { execution: 'execution-9', mode: 'online', request: 'unkept' }
    const conflict = await conflictFailure(refusal('SCHEMA_OPERATION_CONFLICT', details), schema)
    expect(read).not.toHaveBeenCalled()
    const { text, json } = await shown((machine) =>
      formatKernelError(conflict, machine, undefined, false, { lifecycle: CONTEXT }),
    )
    const said = `Operation ${CONTEXT.recovery.operation} names a change that was ended without keeping its request, and whose Execution was deleted since. Nothing was started now.`
    expect(text).toContain(said)
    expect(text).toContain(`Run this install with a fresh operation: ${CONTEXT.recovery.fresh}`)
    expect(text).not.toMatch(/another request|Wait for it|--wait/u)
    expect(json).toMatchObject({ hint: said, fresh: CONTEXT.recovery.fresh })
    expect(json).not.toHaveProperty('follow')
  })

  test('a result read before the Execution ended says to wait for it', async () => {
    const { text, json } = await shown((machine) =>
      formatKernelError(refusal('EXECUTION_PENDING'), machine),
    )
    const hint =
      'The Execution has not ended yet: wait for it with --wait (up to --timeout), or read its status.'
    expect(text).toContain(hint)
    expect(json).toMatchObject({ reason: { code: 'EXECUTION_PENDING' }, hint })
  })

  test('a pending result is still running, not failed: what follows it', async () => {
    const pending = {
      execution: 'execution-1',
      follow: 'astrale execution result r.json --wait -i app',
      observe: 'astrale execution status r.json -i app',
      waited: true,
    }
    expect(executionPending(refusal('EXECUTION_PENDING'))).toBe(true)
    expect(executionPending(refusal('SCHEMA_CHANGE_ACTIVE'))).toBe(false)
    const { text, json } = await shown((machine) =>
      renderPendingResult(
        new ExecutionPending(refusal('EXECUTION_PENDING'), 'running'),
        pending,
        machine,
      ),
    )
    expect(text).toContain(
      "Execution execution-1 is still running: this command's wait (--timeout) ended first.",
    )
    expect(text).toContain(`Wait for it: ${pending.follow}`)
    expect(text).toContain(`Read its status: ${pending.observe}`)
    expect(text).not.toContain('RESPONSE_ERROR')
    // The machine document keeps the Kernel refusal and adds what follows the Execution.
    expect(json).toMatchObject({
      reason: { code: 'EXECUTION_PENDING' },
      execution: 'execution-1',
      state: 'running',
      follow: pending.follow,
      observe: pending.observe,
    })
  })

  test('outside install and uninstall, a key conflict gets no operation advice', async () => {
    const { json } = await shown((machine) =>
      formatKernelError(refusal('IDEMPOTENCY_KEY_CONFLICT'), machine),
    )
    expect(json).not.toHaveProperty('hint')
  })
})
