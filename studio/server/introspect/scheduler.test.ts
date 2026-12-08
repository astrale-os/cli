import { expect, setSystemTime, test } from 'bun:test'

import { IntrospectionScheduler } from './scheduler'
import { IntrospectionTimer, introspectionTimings } from './timing'

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  return {
    promise: new Promise<void>((done) => (resolve = done)),
    resolve,
  }
}

/** Let the scheduler's queued turn, and the promises it starts, settle. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

test('never runs more than two introspections at once', async () => {
  const scheduler = new IntrospectionScheduler(2)
  const releases = [deferred(), deferred(), deferred(), deferred()]
  let active = 0
  let peak = 0
  const started: number[] = []
  const jobs = releases.map((release, index) =>
    scheduler.schedule('background', async () => {
      started.push(index)
      active++
      peak = Math.max(peak, active)
      await release.promise
      active--
    }),
  )

  await turn()
  expect(started).toEqual([0, 1])
  releases[0]!.resolve()
  releases[1]!.resolve()
  await turn()
  await turn()
  releases[2]!.resolve()
  releases[3]!.resolve()
  await Promise.all(jobs.map(({ promise }) => promise))

  expect(peak).toBe(2)
})

test('a visible Domain overtakes queued background indexing', async () => {
  const scheduler = new IntrospectionScheduler(1)
  const first = deferred()
  const order: string[] = []
  const running = scheduler.schedule('background', async () => {
    await first.promise
    order.push('running')
  })
  const waiting = scheduler.schedule('background', () => {
    order.push('waiting')
  })
  const visible = scheduler.schedule('background', () => {
    order.push('visible')
  })

  await turn()
  visible.promote()
  first.resolve()
  await Promise.all([running.promise, waiting.promise, visible.promise])

  expect(order).toEqual(['running', 'visible', 'waiting'])
})

test('what reaches the event loop while a job runs is served before the next job starts', async () => {
  const scheduler = new IntrospectionScheduler(1)
  const order: string[] = []
  const jobs = ['first', 'second'].map((name) =>
    scheduler.schedule('background', () => {
      if (name === 'first') setImmediate(() => order.push('request'))
      order.push(name)
    }),
  )
  await Promise.all(jobs.map(({ promise }) => promise))
  expect(order).toEqual(['first', 'request', 'second'])
})

test('the latest timing of each Domain is listed in the order it was queued', () => {
  setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
  const timers = [new IntrospectionTimer('timed-b')]
  setSystemTime(new Date('2026-12-01T00:00:01.000Z'))
  timers.push(new IntrospectionTimer('timed-a'))
  // queued again: its latest run comes last
  setSystemTime(new Date('2026-12-01T00:00:02.000Z'))
  timers.push(new IntrospectionTimer('timed-b'))
  setSystemTime()
  expect(introspectionTimings().map(({ domainId }) => domainId)).toEqual(['timed-a', 'timed-b'])
})
