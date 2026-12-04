/**
 * Live acts as an instance's root only once that root is proven, opens no session otherwise, and
 * through the session it holds only reads: the graph's mutations are never reached.
 */
import { afterEach, expect, mock, test } from 'bun:test'

import type { RootAccess } from '../../shared/contracts/workspace'

let root: RootAccess = { status: 'none' }
/** Each session opened, as whom; and what the session's graph was asked. */
let sessions: { instance: string; as: string }[] = []
let queried: unknown[] = []
let mutated = 0
let closed = 0
let refuseSession: string | undefined

mock.module('./root', () => ({
  currentRootOf: async () => root,
  rootAccessOf: async () => new Map(),
}))
// each module keeps what the test does not replace
const target = await import('../../../src/connection/target')
const connection = await import('../../../src/connection')
mock.module('../../../src/connection/target', () => ({
  ...target,
  resolveConnectionTarget: async ({ instance }: { instance: string }) => ({
    url: `https://${instance}.example.test`,
    kernelIssuer: `https://${instance}.example.test`,
  }),
}))
mock.module('../../../src/connection', () => ({
  ...connection,
  withClientSession: async (
    options: { instance: string; as: string },
    run: (context: unknown) => Promise<void>,
  ) => {
    sessions.push(options)
    if (refuseSession) throw new Error(refuseSession)
    await run({
      target: { url: `https://${options.instance}.example.test` },
      session: { schema: { bundle: async () => ({ bundle: {} }) } },
      graph: {
        query: async (document: unknown) => {
          queried.push(document)
          return { count: 3, more: false }
        },
        mutate: async () => {
          mutated += 1
        },
      },
      auth: { token: 'not for Live' },
    })
    closed += 1
  },
}))

const { liveQuery, liveRead } = await import('./live')

afterEach(() => {
  root = { status: 'none' }
  sessions = []
  queried = []
  mutated = 0
  closed = 0
  refuseSession = undefined
})

const signal = new AbortController().signal
const count = {
  source: 'graph',
  method: 'count',
  input: { nodes: ['test.example:class.Task'] },
} as const

test('no root, or a root not proven: every read is refused, and no session is opened', async () => {
  expect(await liveRead('alpha', [count, count], signal)).toEqual([
    { ok: false, error: 'You hold no root identity on this instance.' },
    { ok: false, error: 'You hold no root identity on this instance.' },
  ])
  root = {
    status: 'unproven',
    identity: 'test-root',
    reason: 'The instance no longer publishes this root key.',
  }
  expect(await liveRead('alpha', [count], signal)).toEqual([
    { ok: false, error: 'The instance no longer publishes this root key.' },
  ])
  expect(
    await liveQuery({
      instance: 'alpha',
      root: '/nowhere',
      schema: '/nowhere/schema/index.ts',
      origin: 'test.example',
      file: 'queries/tasks.ts',
      exported: 'tasks',
      value: {},
      signal,
    }),
  ).toEqual({
    ok: false,
    kind: 'refused',
    error: 'The instance no longer publishes this root key.',
  })
  expect(sessions).toEqual([])
})

test('a proven root reads as itself, through Queries only', async () => {
  root = { status: 'proven', identity: 'test-root' }
  const answers = await liveRead(
    'beta',
    [
      // what is not a Class name is dropped, and a count reads no further than its bound
      {
        source: 'graph',
        method: 'count',
        input: { nodes: ['test.example:class.Task', 5, {}], upTo: 1e12 },
      },
      // a method outside the reads is refused on its own, the others answer
      { source: 'graph', method: 'mutate', input: {} },
      { source: 'finder', method: 'constructor', input: {} },
    ],
    signal,
  )
  expect(answers).toEqual([
    { ok: true, value: { value: 3, more: false } },
    { ok: false, error: 'No read mutate.' },
    { ok: false, error: 'No read constructor.' },
  ])
  expect(sessions).toEqual([{ instance: 'beta', as: 'test-root' }])
  expect(queried).toEqual([
    { query: 'astrale.query/7', count: { nodes: ['test.example:class.Task'] }, upTo: 10_000 },
  ])
  expect(mutated).toBe(0)
  // the session is kept for the next read
  await liveRead('beta', [count], signal)
  expect(sessions).toHaveLength(1)
})

test('a root that stops being proven closes its session', async () => {
  root = { status: 'proven', identity: 'test-root' }
  await liveRead('gamma', [count], signal)
  expect(closed).toBe(0)
  root = {
    status: 'unproven',
    identity: 'test-root',
    reason: 'The instance no longer publishes this root key.',
  }
  expect(await liveRead('gamma', [count], signal)).toEqual([
    { ok: false, error: 'The instance no longer publishes this root key.' },
  ])
  await Bun.sleep(0)
  expect(closed).toBe(1)
})

test('a session the instance refuses refuses the reads with its reason', async () => {
  root = { status: 'proven', identity: 'test-root' }
  refuseSession = 'The credential exchange was refused.'
  expect(await liveRead('delta', [count], signal)).toEqual([
    { ok: false, error: 'The credential exchange was refused.' },
  ])
})
