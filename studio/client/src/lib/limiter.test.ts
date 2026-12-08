import { describe, expect, test } from 'bun:test'

import { createLimiter } from './limiter'

const ticks = async (count: number) => {
  for (let index = 0; index < count; index += 1) await Promise.resolve()
}

/** A task the test finishes by hand, recording when it started. */
function gate(log: string[], name: string) {
  let finish!: () => void
  const done = new Promise<void>((resolve) => (finish = resolve))
  return {
    task: async () => {
      log.push(name)
      await done
      return name
    },
    finish: () => finish(),
  }
}

describe('createLimiter', () => {
  test('runs at most `slots` tasks at once and starts the waiting ones in order', async () => {
    const run = createLimiter(2)
    const log: string[] = []
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => gate(log, name))
    const results = [a, b, c, d].map((entry) => run(entry!.task))
    await ticks(5)
    expect(log).toEqual(['a', 'b'])
    a!.finish()
    await ticks(5)
    expect(log).toEqual(['a', 'b', 'c'])
    b!.finish()
    c!.finish()
    d!.finish()
    expect(await Promise.all(results)).toEqual(['a', 'b', 'c', 'd'])
  })

  test('an urgent task goes ahead of the waiting ones', async () => {
    const run = createLimiter(1)
    const log: string[] = []
    const [first, waiting, urgent] = ['first', 'waiting', 'urgent'].map((name) => gate(log, name))
    const results = [run(first!.task), run(waiting!.task), run(urgent!.task, true)]
    await ticks(5)
    first!.finish()
    await ticks(5)
    expect(log).toEqual(['first', 'urgent'])
    urgent!.finish()
    await ticks(5)
    expect(log).toEqual(['first', 'urgent', 'waiting'])
    waiting!.finish()
    await Promise.all(results)
  })

  test("a reserved slot is an urgent task's alone: it never waits behind the others", async () => {
    const run = createLimiter(2, 1)
    const log: string[] = []
    const [a, b, urgent] = ['a', 'b', 'urgent'].map((name) => gate(log, name))
    const results = [run(a!.task), run(b!.task)]
    await ticks(5)
    // the others take the slots that are not reserved
    expect(log).toEqual(['a'])
    results.push(run(urgent!.task, true))
    await ticks(5)
    expect(log).toEqual(['a', 'urgent'])
    // the reserved slot, freed, waits for the next urgent task
    urgent!.finish()
    await ticks(5)
    expect(log).toEqual(['a', 'urgent'])
    a!.finish()
    await ticks(5)
    expect(log).toEqual(['a', 'urgent', 'b'])
    b!.finish()
    expect(await Promise.all(results)).toEqual(['a', 'b', 'urgent'])
  })

  test('a failing task frees its slot and keeps its error', async () => {
    const run = createLimiter(1)
    const failing = run(async () => {
      throw new Error('compare failed')
    })
    const next = run(async () => 'next')
    await expect(failing).rejects.toThrow('compare failed')
    expect(await next).toBe('next')
  })

  test('a new task arriving while a slot is handed over never runs beyond the slots', async () => {
    const slots = 3
    const run = createLimiter(slots, 1)
    let active = 0
    let peak = 0
    let seed = 7
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 5
    const submitted: Promise<unknown>[] = []
    for (let index = 0; index < 40; index += 1) {
      const delay = random()
      submitted.push(
        ticks(delay * 3 + (index % 4)).then(() =>
          run(async () => {
            active += 1
            peak = Math.max(peak, active)
            await ticks(random())
            active -= 1
          }, random() === 0),
        ),
      )
    }
    await Promise.all(submitted)
    expect(peak).toBe(slots)
    expect(active).toBe(0)
  })
})
