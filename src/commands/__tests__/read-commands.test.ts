import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'

import * as connection from '../../connection'
import { captureProcess, ExitError } from './fixtures/process'

const io = captureProcess()
let queryResult: unknown
let selfFailure: unknown

const queryMock = mock(async (_ast: unknown, _options?: unknown) => queryResult)
const getOrThrowMock = mock(async (target: { readonly raw?: string; toString(): string }) => ({
  id: 'note-1',
  class: 'notes.example.dev:class.Note',
  props: { 'notes.example.dev:class.Note.property.title': 'Hello' },
  target: target.raw ?? target.toString(),
}))
const mutateMock = mock(async (_mutation: unknown) => ({ createdNodes: { note: 'note-1' } }))
const expandSelfInPathMock = mock(async (path: string, _context: unknown) => {
  if (selfFailure !== undefined) throw selfFailure
  if (path !== '@self') return { path, meta: undefined }
  const meta = { original: path, expanded: '@expanded-self', selfId: 'expanded-self' }
  return { path: meta.expanded, meta }
})
const commandContext = {
  graph: { query: queryMock, getOrThrow: getOrThrowMock, mutate: mutateMock },
}
const runKernelCommandMock = mock(
  async (run: {
    opts: Record<string, unknown>
    fn: (context: typeof commandContext) => Promise<unknown>
    format?: (result: unknown, opts: Record<string, unknown>, machine: boolean) => unknown
  }) => {
    const result = await run.fn(commandContext)
    await run.format?.(result, run.opts, true)
  },
)

// Bun patches an already-loaded module in place, and the patch reaches ./self through the
// re-export: restore the real exports so later suites (connection/__tests__/self) see them.
const realConnection = { ...connection }
afterAll(() => {
  mock.module('../../connection', () => realConnection)
})

mock.module('../../connection', () => ({
  expandSelfInPath: expandSelfInPathMock,
  runKernelCommand: runKernelCommandMock,
  withSelfHint: async (action: () => Promise<unknown>) => action(),
}))

beforeEach(() => {
  queryResult = { result: { kind: 'graph', graph: { nodes: [], edges: [] } }, page: {} }
  selfFailure = undefined
  for (const fn of [queryMock, getOrThrowMock, mutateMock]) fn.mockClear()
  expandSelfInPathMock.mockClear()
  runKernelCommandMock.mockClear()
})

const plain = (value: unknown) => JSON.parse(JSON.stringify(value))

describe('query command', () => {
  /** @evidence TEST-CLI-QUERY-DISPATCHES-QUERY-V7 */
  test('dispatches sources, --class and --edge as Query v7 with their page sizes and cursor', async () => {
    const { queryCommand } = await import('../query')
    queryResult = { facts: [], list: { complete: true, items: [] } }

    await queryCommand(['/:notes.example.dev:class.Note'], {
      json: true,
      edge: '/:notes.example.dev:class.references',
      direction: 'incoming',
      limit: '25',
      cursor: 'next-page',
    })
    await queryCommand([], { json: true, class: ['/:issues.astrale.ai:class.Issue'], limit: '20' })

    expect(plain(queryMock.mock.calls)).toEqual([
      [
        {
          query: 'astrale.query/7',
          list: {
            nodes: ['notes.example.dev:class.Note'],
            select: 'value',
            with: [
              {
                name: 'linked',
                via: ['notes.example.dev:class.references'],
                direction: 'incoming',
                mode: 'optional',
                select: 'value',
                selectEdge: 'value',
              },
            ],
          },
        },
        {
          paging: {
            sizes: [
              { at: [], size: 25 },
              { at: ['linked'], size: 25 },
            ],
            after: 'next-page',
          },
        },
      ],
      [
        {
          query: 'astrale.query/7',
          list: { nodes: ['issues.astrale.ai:class.Issue'], select: 'value' },
        },
        { paging: { sizes: [{ at: [], size: 20 }] } },
      ],
    ])
    expect(io.stderr).not.toContain('deprecated')
  })

  test('shows an authored answer in the graph form, with its continuation', async () => {
    const { queryCommand } = await import('../query')
    queryResult = {
      facts: [{ fact: 'i1', values: { t: 'x' }, withheld: [] }],
      list: { complete: false, cursor: 'opaque-next-page', items: [{ fact: 'i1', class: 'c' }] },
    }

    await queryCommand([], { json: true, class: ['/:issues.astrale.ai:class.Issue'], limit: '1' })

    expect(JSON.parse(io.stdout)).toEqual({
      kind: 'graph',
      graph: { nodes: [{ id: 'i1', class: 'c', props: { t: 'x' } }], edges: [] },
      page: { next: 'opaque-next-page' },
    })
  })

  /** @evidence TEST-CLI-QUERY-WARNS-V6 */
  test('still reads a Query V6 document, with a deprecation warning', async () => {
    const { queryCommand } = await import('../query')
    const { prepareQuery } = await import('../../graph')
    const ast = prepareQuery({ sources: ['@a'] }).ast
    const result = { kind: 'graph', graph: { nodes: [], edges: [] } }
    queryResult = { result, page: { next: 'opaque-next-page' } }

    await queryCommand([], { json: true, ast: JSON.stringify(ast), limit: '1' })

    expect(plain(queryMock.mock.calls)).toEqual([[plain(ast), { page: { size: 1 } }]])
    expect(io.stderr).toContain('Warning: Query v6 is deprecated')
    expect(JSON.parse(io.stdout)).toEqual({
      ...result,
      page: { next: 'opaque-next-page' },
      deprecated: expect.stringContaining('Query v6 is deprecated'),
    })
  })

  test('resolves @self inside the command session and never relabels a transport failure', async () => {
    const { queryCommand } = await import('../query')
    const { getCommand } = await import('../get')
    await queryCommand(['@self'], { json: true, limit: '2' })
    io.stdout = ''
    await getCommand('@self', { json: true })
    expect(expandSelfInPathMock.mock.calls.map(([, context]) => context)).toEqual([
      commandContext,
      commandContext,
    ])
    expect(JSON.parse(io.stdout)).toMatchObject({ target: '@expanded-self' })

    const aggregate = new AggregateError([], '')
    selfFailure = aggregate
    await expect(queryCommand(['@self'], { json: true, limit: '2' })).rejects.toBe(aggregate)
    expect(io.stderr).not.toContain('INVALID_INPUT')
  })

  /** @evidence TEST-CLI-QUERY-REJECTS-V1-BEFORE-CONNECTION */
  test('rejects a legacy AST before opening the command connection', async () => {
    const { queryCommand } = await import('../query')

    await expect(
      queryCommand([], { json: true, ast: '{"version":1,"from":["/"]}' }),
    ).rejects.toEqual(new ExitError(1))

    expect(runKernelCommandMock).not.toHaveBeenCalled()
    expect(io.failure()).toMatchObject({
      error: 'INVALID_INPUT',
      message: 'Invalid input: expected "astrale.graph.query" at /format.',
    })
  })
})

describe('get and mutate commands', () => {
  /** @evidence TEST-CLI-GET-RETURNS-CANONICAL-NODE */
  test('get point-reads the target and does not synthesize Path or backend fields', async () => {
    const { getCommand } = await import('../get')

    await getCommand('/:notes.example.dev:class.Note', { json: true })

    const node = JSON.parse(io.stdout)
    expect(node).toMatchObject({ id: 'note-1', target: '/:notes.example.dev:class.Note' })
    expect(Object.keys(node).sort()).toEqual(['class', 'id', 'props', 'target'])
  })

  /** @evidence TEST-CLI-MUTATE-DISPATCHES-CANONICAL-V3 */
  test('mutate admits authoring input and dispatches one canonical Mutation V3 document', async () => {
    const { mutateCommand } = await import('../mutate')
    const operation = {
      op: 'node.create',
      as: 'note',
      class: 'notes.example.dev:class.Note',
      props: {},
    }

    await mutateCommand({
      json: true,
      data: JSON.stringify({ preconditions: [], operations: [operation] }),
    })

    expect(plain(mutateMock.mock.calls)).toEqual([
      [
        {
          format: 'astrale.graph.mutation',
          version: 'v3',
          preconditions: [],
          operations: [operation],
        },
      ],
    ])
    expect(JSON.parse(io.stdout)).toEqual({ createdNodes: { note: 'note-1' } })
  })
})
