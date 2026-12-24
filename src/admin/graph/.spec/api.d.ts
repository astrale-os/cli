import type { GraphApi } from '@astrale-os/sdk/client'
import type { Node } from '@astrale-os/sdk/graph/node'
import type { QueryDocument } from '@astrale-os/sdk/query'

/** Smallest Kernel graph capability needed by bounded Admin graph reads. */
export type AdminGraphQueryApi = Pick<GraphApi, 'query'>

/** A Query v7 list; the reads below refuse one that does not answer Nodes with their values. */
export type NodeListDocument = Extract<QueryDocument, { readonly list: unknown }>

export interface NodePage {
  readonly nodes: readonly Node[]
  readonly next?: string
}

interface ReadAllNodesOptions {
  readonly label: string
  readonly maximum: number
  readonly maximumPages: number
}

/** Read one page of a Node list, refusing an item without its values. */
export function readNodePage(
  graph: AdminGraphQueryApi,
  document: NodeListDocument,
  page: { readonly size: number; readonly after?: string },
  label: string,
): Promise<NodePage>

/** Collect one bounded Node selection and reject projection, cursor, or identity anomalies. */
export function readAllNodes(
  graph: AdminGraphQueryApi,
  document: NodeListDocument,
  options: ReadAllNodesOptions,
): Promise<readonly Node[]>
