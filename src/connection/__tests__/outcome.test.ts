import { ResponseError } from '@astrale-os/sdk/client'
import { describe, expect, test } from 'bun:test'

import { askUntilEnded, ExecutionPending, outcomeWithin, pendingSentence } from '../outcome'

const pending = () =>
  new ResponseError(4001 as never, 'Not finished.', 'read-1' as never, {
    code: 'EXECUTION_PENDING',
    details: {},
  })

/** A clock that moves only when a read or a pause takes its time. */
function clock() {
  let now = 0
  const slept: number[] = []
  return {
    now: () => now,
    sleep: async (ms: number) => {
      slept.push(ms)
      now += ms
    },
    spend: (ms: number) => void (now += ms),
    slept,
  }
}

/** Every ask of a wait on an Execution that has no run, each answered after `took` ms. */
async function asks(waitMs: number, timeoutMs: number | undefined, took = 10) {
  const time = clock()
  const asked: { at: number; waitMs: number; timeoutMs: number | undefined }[] = []
  const failure = await askUntilEnded(
    waitMs,
    timeoutMs,
    async (left, timeout) => {
      asked.push({ at: time.now(), waitMs: left, timeoutMs: timeout })
      time.spend(took)
      throw pending()
    },
    time,
  ).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(ResponseError)
  return { asked, ended: time.now(), slept: time.slept }
}

describe('a wait uses its time, and no more', () => {
  test('each ask takes what is left of the wait and of --timeout', async () => {
    const { asked } = await asks(5_000, 5_000)
    for (const { at, waitMs, timeoutMs } of asked) {
      expect(waitMs).toBe(5_000 - at)
      expect(timeoutMs).toBe(5_000 - at)
    }
    // Without --timeout, a run that starts late is not waited for past the wait.
    const plain = await asks(110_000, undefined)
    for (const { at, waitMs, timeoutMs } of plain.asked) {
      expect(waitMs).toBe(110_000 - at)
      expect(timeoutMs).toBeUndefined()
    }
    expect(plain.ended).toBeGreaterThanOrEqual(110_000)
    expect(plain.ended).toBeLessThan(110_100)
  })

  test.each([
    [5_000, 3_000],
    [2_999, 999],
    [3_500, 1_500],
  ])('--timeout %d asks until the time kept for its answer begins', async (timeout, waited) => {
    const { asked, ended, slept } = await asks(timeout, timeout)
    // The last pause and the last ask take what is left.
    expect(asked.at(-1)!.at).toBe(waited)
    expect(ended).toBe(waited + 10)
    expect(Math.max(...slept)).toBeLessThanOrEqual(1_000)
  })

  test('no time to wait, or no wait asked for, asks once', async () => {
    expect((await asks(1_500, 1_500)).asked).toHaveLength(1)
    expect((await asks(0, undefined)).asked).toHaveLength(1)
    expect((await asks(0, 60_000)).asked).toHaveLength(1)
  })
})

describe('the status read after a wait', () => {
  const read = async (waitMs: number, timeoutMs: number | undefined, status: () => unknown) => {
    const time = clock()
    const given: unknown[] = []
    const failure = await outcomeWithin(
      {
        result: async () => {
          time.spend(10)
          throw pending()
        },
        status: async (_execution: unknown, options: unknown) => {
          given.push(options)
          return status()
        },
      } as never,
      'execution-1' as never,
      { wait: { waitMs }, ...(timeoutMs === undefined ? {} : { options: { timeoutMs } }) },
      time,
    ).catch((error: unknown) => error)
    return { given: given[0] as { readonly timeoutMs: number }, failure, spent: time.now() }
  }
  const running = () => ({ state: 'running' })

  test('ends within the time of its command', async () => {
    for (const timeout of [800, 2_500, 5_000]) {
      const { given, spent } = await read(timeout, timeout, running)
      expect(given.timeoutMs).toBeGreaterThan(0)
      expect(spent + given.timeoutMs).toBeLessThanOrEqual(timeout)
    }
    // Without --timeout: as long as the Client gives the answer of a wait, and never a wait.
    expect((await read(110_000, undefined, running)).given.timeoutMs).toBeLessThanOrEqual(2_000)
    expect((await read(0, undefined, running)).given.timeoutMs).toBe(2_000)
    expect((await read(0, 60_000, running)).given.timeoutMs).toBe(2_000)
  })

  test('that fails leaves the state unknown, and the Execution pending', async () => {
    const { failure } = await read(0, undefined, () => {
      throw new Error('The connection closed.')
    })
    expect(failure).toBeInstanceOf(ExecutionPending)
    const { state } = failure as ExecutionPending
    expect(state).toBeUndefined()
    const said = pendingSentence('execution-1', state, true)
    expect(said).toBe(
      "Execution execution-1 has not ended yet: this command's wait (--timeout) ended first.",
    )
  })
})
