import type { QueryDocument, QueryAST as QueryASTValue } from '@astrale-os/sdk/query'

import { QueryAST } from '@astrale-os/sdk/query'

export interface QueryCommandInput {
  /** The document --ast or --file gives. */
  readonly document: unknown
  readonly limit?: string
  readonly cursor?: string
  /** Whether to accept an answer no certificate covers. */
  readonly uncertified?: boolean
}

interface PreparedQuery {
  readonly ast: QueryASTValue
  readonly page: Readonly<{ readonly size: number; readonly after?: string }>
}

interface PreparedDocument {
  readonly document: QueryDocument
  readonly paging: {
    readonly sizes?: readonly { readonly at: readonly string[]; readonly size: number }[]
    readonly after?: string
  }
}

const QUERY_V7 = 'astrale.query/7'
const DEFAULT_LIMIT = 100

/** Said on stderr when a Query V6 document is read. */
export const QUERY_V6_DEPRECATED =
  'Query v6 is deprecated: pass an astrale.query/7 document (astrale query --help shows its grammar).'

/**
 * One v7 document as it is given (the Kernel's decoder judges it), with a page size for each list
 * that writes no `limit`. Undefined for a V6 document, which names a format.
 */
export function prepareQueryDocument(input: QueryCommandInput): PreparedDocument | undefined {
  const given = input.document
  if (given === null || typeof given !== 'object' || Array.isArray(given))
    throw new TypeError('A query is one JSON document: { "query": "astrale.query/7", ... }')
  if (!('query' in given) && 'format' in given) return undefined
  if (!('query' in given) || given.query !== QUERY_V7)
    throw new TypeError(`A query document names its version: "query": "${QUERY_V7}"`)
  const document = given as unknown as QueryDocument
  const size = positiveInteger(input.limit, '--limit', DEFAULT_LIMIT)
  if (!('list' in document)) {
    if (input.limit !== undefined || input.cursor !== undefined)
      throw new TypeError('--limit and --cursor require a list')
    return { document, paging: {} }
  }
  if (input.cursor === '') throw new TypeError('--cursor must contain a continuation')
  const sizes = listSizes(document.list, size)
  return {
    document,
    paging: {
      ...(sizes.length > 0 && { sizes }),
      ...(input.cursor && { after: input.cursor }),
    },
  }
}

/** The Kernel wants a size for each list, the root's and its Branches'; one with a `limit` has it. */
function listSizes(root: unknown, size: number) {
  const sizes: { at: readonly string[]; size: number }[] = []
  const visit = (list: unknown, at: readonly string[]): void => {
    if (list === null || typeof list !== 'object') return
    const { limit, with: branches } = list as { limit?: unknown; with?: unknown }
    if (limit === undefined) sizes.push({ at, size })
    if (!Array.isArray(branches)) return
    for (const branch of branches as unknown[]) {
      if (branch === null || typeof branch !== 'object') continue
      const { name, mode } = branch as { name?: unknown; mode?: unknown }
      if (typeof name === 'string' && mode !== 'count') visit(branch, [...at, name])
    }
  }
  visit(root, [])
  return sizes
}

/**
 * Admit one canonical Query V6 document.
 * @deprecated Query V6 is deprecated: the command warns with QUERY_V6_DEPRECATED on stderr.
 */
export function prepareQuery(input: QueryCommandInput): PreparedQuery {
  if (input.uncertified)
    throw new TypeError('--uncertified takes an astrale.query/7 document, not a Query v6 one')
  const size = positiveInteger(input.limit, '--limit', DEFAULT_LIMIT)
  return Object.freeze({
    ast: QueryAST.decode(input.document),
    page: Object.freeze({
      size,
      ...(input.cursor === undefined ? {} : { after: input.cursor }),
    }),
  })
}

function positiveInteger(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined) return fallback
  if (!/^\d+$/.test(raw)) throw new TypeError(`${name} must be a positive integer`)
  const value = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`)
  }
  return value
}
