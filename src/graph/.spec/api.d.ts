import type { MutationAST } from '@astrale-os/sdk/mutation'
import type { QueryAST, QueryDirection, QueryDocument } from '@astrale-os/sdk/query'

/** Untrusted CLI fields used to author or admit one Query v7 request (V6 documents: deprecated). */
export interface QueryCommandInput {
  readonly search?: string
  readonly sources: readonly string[]
  readonly class?: string | readonly string[]
  readonly ast?: unknown
  readonly edge?: string
  readonly direction?: QueryDirection
  readonly where?: unknown
  readonly count?: boolean
  readonly sort?: string
  readonly limit?: string
  readonly cursor?: string
}

/** Canonical query plus caller-bound pagination kept outside the AST. */
export interface PreparedQuery {
  readonly ast: QueryAST
  readonly page: Readonly<{ readonly size: number; readonly after?: string }>
}

/** Admit canonical Query V6 or author its supported Path/Class/one-edge CLI subset.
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
  readonly authored: boolean
}

/** One Query v7 document, admitted or authored from the options, with its paging; undefined for a V6 document. */
export function prepareQueryDocument(input: QueryCommandInput): PreparedDocument | undefined

/** The Branch of an authored list holding the Nodes --edge reaches. */
export const LINKED_BRANCH: 'linked'

/** The warning a Query V6 read carries. */
export const QUERY_V6_DEPRECATED: string

/** The Class Paths of an input: none, one or several. */
export function classesOf(input: Pick<QueryCommandInput, 'class'>): readonly string[]

/** The input of each count when --count names several Classes; undefined otherwise. */
export function countInputs(
  input: QueryCommandInput,
): readonly (QueryCommandInput & { readonly class: string })[] | undefined

/** The answer of --count with --edge: each selected Node with how many Nodes the Edge links. */
export function countsOfAnswer(answer: unknown): unknown

/** An authored v7 list answer in the graph form: { kind, graph: { nodes, edges }, page? }. */
export function graphOfAnswer(answer: unknown): unknown
