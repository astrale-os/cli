import type { QueryDocument } from '@astrale-os/sdk/query'

import { issuer } from '@astrale-os/sdk/auth'
import { ResponseError } from '@astrale-os/sdk/client'
import { describe, expect, test } from 'bun:test'

import {
  countInputs,
  countsOfAnswer,
  graphOfAnswer,
  prepareQuery,
  prepareQueryDocument,
  readQueryDocument,
} from '../query'

const NOTE = '/:notes.example.dev:class.Note'
const ISSUE = { origin: 'issues.astrale.ai', kind: 'class', name: 'Issue' }
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown

describe('prepareQuery', () => {
  /** @evidence TEST-CLI-GRAPH-AUTHORS-QUERY-V6 */
  test('authors the supported Path and exact-edge subset as canonical Query V6', () => {
    const prepared = prepareQuery({
      sources: [NOTE],
      edge: '/:notes.example.dev:class.references',
      direction: 'incoming',
      limit: '25',
      cursor: 'next-page',
    })

    expect(plain(prepared)).toEqual({
      ast: {
        format: 'astrale.graph.query',
        version: 'v6',
        source: { kind: 'node', terms: [{ kind: 'path', path: NOTE }], binding: 'n0' },
        steps: [
          {
            op: 'expand',
            from: 'n0',
            via: [{ origin: 'notes.example.dev', kind: 'class', name: 'references' }],
            direction: 'incoming',
            bindings: { edge: 'e0', node: 'n1' },
          },
        ],
        select: { kind: 'graph', binding: 'n1' },
      },
      page: { size: 25, after: 'next-page' },
    })
  })

  /** @evidence TEST-CLI-GRAPH-AUTHORS-CLASS-QUERY */
  test('authors an exact Class source, after positional Paths, without backend query text', () => {
    expect(plain(prepareQuery({ sources: [], class: '/:issues.astrale.ai:class.Issue' }))).toEqual({
      ast: {
        format: 'astrale.graph.query',
        version: 'v6',
        source: { kind: 'node', terms: [{ kind: 'class', class: ISSUE }], binding: 'n0' },
        steps: [],
        select: { kind: 'graph', binding: 'n0' },
      },
      page: { size: 100 },
    })
    const union = prepareQuery({ sources: ['@note'], class: '/:issues.astrale.ai:class.Issue' })
    expect(plain(union.ast.source)).toMatchObject({
      terms: [
        { kind: 'path', path: '@note' },
        { kind: 'class', class: ISSUE },
      ],
    })
  })

  /** @evidence TEST-CLI-GRAPH-ADMITS-QUERY-V6-DOCUMENT */
  test('admits one canonical Query V6 document unchanged, with its own page size', () => {
    const ast = {
      format: 'astrale.graph.query',
      version: 'v6',
      source: { kind: 'node', terms: [{ kind: 'path', path: NOTE }], binding: 'n0' },
      steps: [],
      select: {
        kind: 'nodes',
        binding: 'n0',
        projection: { kind: 'reference' },
        order: {
          property: 'notes.example.dev:class.Note.property.sequence',
          direction: 'desc',
          unranked: 'last',
        },
      },
    }
    const prepared = prepareQuery({ sources: [], ast, limit: '3' })
    expect(plain(prepared)).toEqual({ ast, page: { size: 3 } })
  })

  /** @evidence TEST-CLI-GRAPH-REJECTS-LEGACY-QUERY */
  test('rejects V1 queries and unsupported combinations locally', () => {
    expect(() => prepareQuery({ sources: [], ast: { version: 1, from: ['/'] } })).toThrow()
    expect(() => prepareQuery({ sources: [NOTE], direction: 'incident' })).toThrow(
      '--direction requires --edge',
    )
    expect(() => prepareQuery({ sources: [NOTE], limit: 'all' })).toThrow(
      '--limit must be a positive integer',
    )
    expect(() => prepareQuery({ sources: [], ast: {}, class: NOTE })).toThrow(
      '--ast/--file cannot be combined with sources, --class, --edge, or --direction',
    )
    expect(() => prepareQuery({ sources: [], class: '/:notes.example.dev:view.note' })).toThrow(
      '--class must be one canonical Class Path',
    )
  })
})

describe('prepareQueryDocument', () => {
  test('uses natural order for a description-only class, including on resume', async () => {
    const input = { sources: [], search: 'audit', class: '/:notes.example:class.Note' }
    const document = prepareQueryDocument(input)!.document
    if (!('list' in document)) throw new Error('expected a list')
    const { orderBy: _rank, ...list } = document.list
    const requests: unknown[] = []
    for (const cursor of [undefined, 'continuation']) {
      const details: Record<string, string> =
        cursor === undefined
          ? {
              phase: 'plan',
              issue: 'QUERY_PROPERTY_FAMILY',
              path: '/document/list/orderBy/0/property',
            }
          : { phase: 'plan', issue: 'QUERY_CURSOR_INVALID' }
      const refusal = new ResponseError(
        1003,
        'Query input invalid',
        {
          source: issuer.accept('https://instance.test'),
          id: 'query',
        },
        { code: 'QUERY_INPUT_INVALID', details },
      )
      const read = async (request: QueryDocument) => {
        requests.push(request)
        if (request === document) throw refusal
        return 'page'
      }
      await expect(readQueryDocument(document, { ...input, cursor }, read)).resolves.toBe('page')
      expect(requests.splice(0)).toEqual([document, { ...document, list }])
      await expect(readQueryDocument(document, { cursor }, read)).rejects.toBe(refusal)
      expect(requests.splice(0)).toEqual([document])
    }
    const denied = new Error('Access denied')
    await expect(
      readQueryDocument(document, input, async () => {
        requests.push(document)
        throw denied
      }),
    ).rejects.toBe(denied)
    expect(requests).toEqual([document])
  })

  test('includes Nodes with only the standard description when no class is supplied', () => {
    expect(prepareQueryDocument({ sources: [], search: 'audit' })?.document).toMatchObject({
      list: {
        nodes: ['kernel.astrale.ai:class.Named', 'kernel.astrale.ai:class.Descriptable'],
        orderBy: [{ property: 'kernel.astrale.ai:class.Named.property.name', missing: 'last' }],
      },
    })
  })

  test('a class-scoped name and description search resumes like its raw document', () => {
    const direct = prepareQueryDocument({
      sources: [],
      search: 'elo mar',
      class: NOTE,
      cursor: 'resume',
      limit: '7',
    })!
    expect(direct.document).toMatchObject({
      list: {
        nodes: ['notes.example.dev:class.Note'],
        where: {
          op: 'search',
          properties: [
            'kernel.astrale.ai:class.Named.property.name',
            'kernel.astrale.ai:class.Descriptable.property.description',
          ],
          text: 'elo mar',
        },
        orderBy: [{ relevance: 'elo mar', missing: 'last' }],
      },
    })
    expect(direct.paging).toEqual({ sizes: [{ at: [], size: 7 }], after: 'resume' })
    expect(
      prepareQueryDocument({ sources: [], ast: direct.document, limit: '7', cursor: 'resume' }),
    ).toEqual({ ...direct, authored: false })
    expect(prepareQueryDocument({ sources: [], ast: { format: 'astrale.graph.query' } })).toBe(
      undefined,
    )
    expect(() =>
      prepareQueryDocument({ sources: [], search: 'elo', ast: direct.document }),
    ).toThrow()
    expect(() =>
      prepareQueryDocument({
        sources: [],
        ast: { query: 'astrale.query/7', count: {} },
        limit: '7',
      }),
    ).toThrow()
  })
})

describe('Query v7 authoring', () => {
  /** @evidence TEST-CLI-GRAPH-AUTHORS-QUERY-V7 */
  test('authors sources, --class, --where and --edge as one v7 list with linked Edges', () => {
    const prepared = prepareQueryDocument({
      sources: ['@a', NOTE, '/:notes.example.dev'],
      class: '/:issues.astrale.ai:class.Issue',
      where: { 'issues.astrale.ai:class.Issue.property.reference': ['PRD-1', 'PRD-2'] },
      edge: '/:notes.example.dev:class.references',
      direction: 'incoming',
      limit: '25',
      cursor: 'next-page',
    })!
    expect(prepared).toEqual({
      authored: true,
      document: {
        query: 'astrale.query/7',
        list: {
          nodes: [
            { id: 'a' },
            'notes.example.dev:class.Note',
            { path: '/:notes.example.dev' },
            'issues.astrale.ai:class.Issue',
          ],
          where: {
            op: 'in',
            property: 'issues.astrale.ai:class.Issue.property.reference',
            values: ['PRD-1', 'PRD-2'],
          },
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
      } as never,
      paging: {
        sizes: [
          { at: [], size: 25 },
          { at: ['linked'], size: 25 },
        ],
        after: 'next-page',
      },
    })
    expect(
      prepareQueryDocument({
        sources: [],
        class: NOTE,
        search: 'elo',
        where: {
          'notes.example.dev:class.Note.property.a': 1,
          'notes.example.dev:class.Note.property.b': 'x',
        },
      })!.document,
    ).toMatchObject({
      list: {
        where: {
          op: 'and',
          operands: [
            {
              op: 'and',
              operands: [
                { op: 'eq', property: 'notes.example.dev:class.Note.property.a', value: 1 },
                { op: 'eq', property: 'notes.example.dev:class.Note.property.b', value: 'x' },
              ],
            },
            { op: 'search', text: 'elo' },
          ],
        },
        orderBy: [{ relevance: 'elo' }],
      },
    })
  })

  /** @evidence TEST-CLI-GRAPH-COUNTS-QUERY-V7 */
  test('counts the selected Nodes, without a page', () => {
    expect(prepareQueryDocument({ sources: [], class: NOTE, count: true })).toEqual({
      authored: true,
      document: {
        query: 'astrale.query/7',
        count: { nodes: ['notes.example.dev:class.Note'] },
        upTo: 10_000,
      } as never,
      paging: {},
    })
    expect(() =>
      prepareQueryDocument({ sources: [], class: NOTE, count: true, limit: '3' }),
    ).toThrow('--limit and --cursor require a list, not --count')
    expect(() => prepareQueryDocument({ sources: [], class: NOTE, where: { name: 'x' } })).toThrow(
      '--where names a Property by its whole key',
    )
    expect(() => prepareQueryDocument({ sources: [], class: NOTE, where: [1] })).toThrow(
      '--where must be a JSON object',
    )
    expect(() => prepareQueryDocument({ sources: [] })).toThrow('query requires')
    expect(() =>
      prepareQueryDocument({ sources: [NOTE], ast: { query: 'astrale.query/7', list: {} } }),
    ).toThrow('Use a v7 document alone')
  })

  /** @evidence TEST-CLI-GRAPH-COUNTS-LINKS-AND-CLASSES */
  test('counts the Nodes --edge links to each selected Node, and each of several Classes', () => {
    const TAG = '/:notes.example.dev:class.Tag'
    const linked = prepareQueryDocument({
      sources: [],
      class: [NOTE],
      edge: '/:notes.example.dev:class.references',
      count: true,
      limit: '5',
    })!
    expect(linked).toMatchObject({
      document: {
        list: { with: [{ name: 'linked', mode: 'count', upTo: 10_000 }] },
      },
      paging: { sizes: [{ at: [], size: 5 }] },
    })
    const name = 'kernel.astrale.ai:class.Named.property.name'
    expect(
      countsOfAnswer({
        facts: [{ fact: 'a', values: { [name]: 'A', other: 1 } }],
        list: {
          complete: false,
          cursor: 'more',
          items: [{ fact: 'a', class: 'n', branches: { linked: { count: 4, more: false } } }],
        },
      }),
    ).toEqual({
      kind: 'count',
      nodes: [{ id: 'a', class: 'n', name: 'A', count: 4, more: false }],
      page: { next: 'more' },
    })

    expect(countInputs({ sources: [], class: [NOTE, TAG], count: true })).toMatchObject([
      { class: NOTE, count: true },
      { class: TAG, count: true },
    ])
    expect(countInputs({ sources: [], class: [NOTE], count: true })).toBe(undefined)
    expect(() => countInputs({ sources: ['@a'], class: [NOTE, TAG], count: true })).toThrow(
      'it takes no source',
    )
  })

  /** @evidence TEST-CLI-GRAPH-SORTS-QUERY-V7 */
  test('orders by one whole Property key', () => {
    const property = 'notes.example.dev:class.Note.property.rank'
    const orderBy = (sort: string) =>
      (
        prepareQueryDocument({ sources: [], class: NOTE, sort })!.document as never as {
          list: { orderBy: unknown }
        }
      ).list.orderBy
    expect(orderBy(property)).toEqual([{ property, direction: 'asc', missing: 'last' }])
    expect(orderBy(`${property}:desc`)).toEqual([{ property, direction: 'desc', missing: 'last' }])
    expect(() => orderBy('rank:desc')).toThrow('--sort names a Property by its whole key')
    expect(() =>
      prepareQueryDocument({ sources: [], class: NOTE, sort: property, count: true }),
    ).toThrow('--sort orders a list of Nodes')
  })

  /** @evidence TEST-CLI-GRAPH-CONTINUES-LINKED-NODES */
  test('keeps the Edges of a page that continues the linked Nodes of one Node', () => {
    const edge = { class: 'n:class.references', source: 'a', target: 'c' }
    expect(
      graphOfAnswer({
        facts: [],
        list: { complete: true, items: [{ fact: 'c', class: 'n:class.Note', edge, branches: {} }] },
      }),
    ).toEqual({
      kind: 'graph',
      graph: { nodes: [{ id: 'c', class: 'n:class.Note' }], edges: [edge] },
    })
  })

  /** @evidence TEST-CLI-GRAPH-SHOWS-QUERY-V7-GRAPH */
  test('shows an authored answer as Nodes and the Edges that link them', () => {
    const edge = { class: 'n:class.references', source: 'a', target: 'c' }
    expect(
      graphOfAnswer({
        facts: [
          { fact: 'a', values: { 'n:class.Note.property.title': 'A' }, withheld: [] },
          { fact: 'c', values: {}, withheld: ['n:class.Note.property.secret'] },
          { fact: edge, values: {} },
        ],
        list: {
          complete: false,
          cursor: 'more',
          items: [
            {
              fact: 'a',
              class: 'n:class.Note',
              branches: {
                linked: {
                  complete: false,
                  cursor: 'more-of-a',
                  items: [{ fact: 'c', class: 'n:class.Note', edge, branches: {} }],
                },
              },
            },
            {
              fact: 'b',
              class: 'n:class.Note',
              branches: { linked: { complete: true, items: [] } },
            },
          ],
        },
      }),
    ).toEqual({
      kind: 'graph',
      graph: {
        nodes: [
          { id: 'a', class: 'n:class.Note', props: { 'n:class.Note.property.title': 'A' } },
          { id: 'b', class: 'n:class.Note' },
          {
            id: 'c',
            class: 'n:class.Note',
            props: {},
            withheld: ['n:class.Note.property.secret'],
          },
        ],
        edges: [edge],
      },
      page: { next: 'more', linked: { a: 'more-of-a' } },
    })
    expect(graphOfAnswer({ count: 3, more: false })).toEqual({ count: 3, more: false })
  })
})
