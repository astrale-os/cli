import type { MutationAST } from '@astrale-os/sdk/mutation'
import type { QueryAST, QueryDocument } from '@astrale-os/sdk/query'

/** The document --ast or --file gives, untrusted, and the caller's page. */
export interface QueryCommandInput {
  readonly document: unknown
  readonly limit?: string
  readonly cursor?: string
}

/** Canonical query plus caller-bound pagination kept outside the AST. */
export interface PreparedQuery {
  readonly ast: QueryAST
  readonly page: Readonly<{ readonly size: number; readonly after?: string }>
}

/** Admit one canonical Query V6 document.
 * @deprecated Query V6 is deprecated: the command uses it only for a V6 document. */
export function prepareQuery(input: QueryCommandInput): PreparedQuery

/** Admit canonical Mutation V3 or its exact authoring input. */
export function prepareMutation(input: unknown): MutationAST

export interface PreparedDocument {
  readonly document: QueryDocument
  readonly paging: {
    readonly sizes?: readonly { readonly at: readonly string[]; readonly size: number }[]
    readonly after?: string
  }
}

/** One Query v7 document, unchanged, with a size for each list; undefined for a V6 document. */
export function prepareQueryDocument(input: QueryCommandInput): PreparedDocument | undefined

/** The warning a Query V6 read carries. */
export const QUERY_V6_DEPRECATED: string

/** The v7 grammar and documents to copy from, as `astrale query --help` prints them. */
export const QUERY_V7_GRAMMAR: string
export const QUERY_V7_EXAMPLES: Readonly<Record<string, unknown>>
