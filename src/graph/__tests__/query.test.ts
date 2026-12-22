import { describe, expect, test } from 'bun:test'

import { QUERY_V7_EXAMPLES } from '../grammar'
import { prepareQuery, prepareQueryDocument } from '../query'

const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown

describe('prepareQueryDocument', () => {
  /** @evidence TEST-CLI-GRAPH-ADMITS-QUERY-V7 */
  test('admits a v7 document unchanged, with a size for each list that writes no limit', () => {
    const about = { via: ['n.example:class.about'], direction: 'incoming' }
    const document = {
      query: 'astrale.query/7',
      list: {
        nodes: ['p.example:class.P'],
        with: [
          {
            name: 'notes',
            ...about,
            mode: 'optional',
            with: [{ name: 'by', ...about, mode: 'required' }],
          },
          { name: 'latest', ...about, mode: 'optional', limit: 1 },
          { name: 'total', ...about, mode: 'count', upTo: 100 },
        ],
      },
    }
    const prepared = prepareQueryDocument({ document, limit: '7', cursor: 'resume' })!
    expect(prepared.document as unknown).toBe(document)
    expect(prepared.paging).toEqual({
      sizes: [
        { at: [], size: 7 },
        { at: ['notes'], size: 7 },
        { at: ['notes', 'by'], size: 7 },
      ],
      after: 'resume',
    })
    expect(
      prepareQueryDocument({ document: { ...document, list: { nodes: [], limit: 3 } } })!.paging,
    ).toEqual({})
  })

  test.each(Object.entries(QUERY_V7_EXAMPLES))('admits the documented example: %s', (_, given) => {
    expect(prepareQueryDocument({ document: given })!.document as unknown).toBe(given)
  })

  /** @evidence TEST-CLI-GRAPH-COUNTS-QUERY-V7 */
  test('counts without a page, and refuses what is no v7 document', () => {
    const count = { query: 'astrale.query/7', count: { nodes: ['p:class.P'] }, upTo: 10 }
    expect(prepareQueryDocument({ document: count })!.paging).toEqual({})
    expect(() => prepareQueryDocument({ document: count, limit: '3' })).toThrow('require a list')
    for (const document of [{ list: {} }, { query: 'astrale.query/6' }])
      expect(() => prepareQueryDocument({ document })).toThrow('names its version')
    for (const document of [null, [], 'text'])
      expect(() => prepareQueryDocument({ document })).toThrow('one JSON document')
    const list = { query: 'astrale.query/7', list: {} }
    expect(() => prepareQueryDocument({ document: list, limit: 'all' })).toThrow(
      '--limit must be a positive integer',
    )
    expect(() => prepareQueryDocument({ document: list, cursor: '' })).toThrow('--cursor')
  })
})

describe('prepareQuery', () => {
  /** @evidence TEST-CLI-GRAPH-ADMITS-QUERY-V6-DOCUMENT */
  test('admits one canonical Query V6 document unchanged, with its own page size', () => {
    const document = {
      format: 'astrale.graph.query',
      version: 'v6',
      source: {
        kind: 'node',
        terms: [{ kind: 'path', path: '/:notes.example.dev:class.Note' }],
        binding: 'n0',
      },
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
    expect(prepareQueryDocument({ document })).toBeUndefined()
    expect(plain(prepareQuery({ document, limit: '3' }))).toEqual({
      ast: document,
      page: { size: 3 },
    })
  })

  /** @evidence TEST-CLI-GRAPH-REJECTS-LEGACY-QUERY */
  test('rejects any other version locally', () => {
    expect(() => prepareQuery({ document: { version: 1, from: ['/'] } })).toThrow()
  })
})
