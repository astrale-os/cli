/**
 * A Studio started by a parent notices its end, whichever way it ends: the pipe it held on stdin
 * closes, or the process is handed to another parent. It is told once, and never after the watch
 * was stopped.
 */
import { expect, test } from 'bun:test'
import { PassThrough } from 'node:stream'

import { eitherLink, noParent, parentPidLink, stdinLink, type ParentLink } from './parent'

const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

/** A pipe standing in for stdin. */
const pipe = () => new PassThrough() as unknown as NodeJS.ReadStream & PassThrough

test('the parent is gone when the pipe it holds on stdin closes; what it writes is ignored', async () => {
  const stdin = pipe()
  const told: string[] = []
  stdinLink(stdin).watch((why) => told.push(why))
  stdin.write('anything at all\n')
  await settle()
  expect(told).toEqual([])
  stdin.end()
  await settle()
  expect(told).toEqual(['its app closed stdin'])
  // the close that follows the end tells nothing more
  stdin.destroy()
  await settle()
  expect(told).toHaveLength(1)
})

test('a stopped stdin watch tells nothing', async () => {
  const stdin = pipe()
  const told: string[] = []
  const stop = stdinLink(stdin).watch((why) => told.push(why))
  stop()
  stdin.end()
  stdin.destroy()
  await settle()
  expect(told).toEqual([])
})

test('the parent is gone when this process is handed to another one', async () => {
  let parent = 4100
  const told: string[] = []
  parentPidLink({ parentPid: () => parent, intervalMs: 2 }).watch((why) => told.push(why))
  await settle()
  expect(told).toEqual([])
  parent = 1
  await settle()
  expect(told).toEqual(['its parent process 4100 ended'])
  parent = 4200
  await settle()
  expect(told).toHaveLength(1)
})

test('a stopped parent watch tells nothing', async () => {
  let parent = 4100
  const told: string[] = []
  const stop = parentPidLink({ parentPid: () => parent, intervalMs: 2 }).watch((why) =>
    told.push(why),
  )
  stop()
  parent = 1
  await settle()
  expect(told).toEqual([])
})

/** A link its test ends by hand, and whether it is still watched. */
function manual() {
  let tell: ((why: string) => void) | undefined
  let watching = false
  const link: ParentLink = {
    watch(gone) {
      tell = gone
      watching = true
      return () => {
        watching = false
      }
    },
  }
  return { link, end: (why: string) => tell?.(why), watching: () => watching }
}

test('either link ends the watch, once, and stops the others', () => {
  const stdin = manual()
  const pid = manual()
  const told: string[] = []
  eitherLink(stdin.link, pid.link, noParent).watch((why) => told.push(why))
  expect([stdin.watching(), pid.watching()]).toEqual([true, true])
  pid.end('its parent process 4100 ended')
  stdin.end('its app closed stdin')
  expect(told).toEqual(['its parent process 4100 ended'])
  expect([stdin.watching(), pid.watching()]).toEqual([false, false])
})

test('stopping either link stops them all', () => {
  const stdin = manual()
  const pid = manual()
  const told: string[] = []
  eitherLink(stdin.link, pid.link).watch((why) => told.push(why))()
  expect([stdin.watching(), pid.watching()]).toEqual([false, false])
  stdin.end('its app closed stdin')
  expect(told).toEqual([])
})
