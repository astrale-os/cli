/**
 * Live reads of an instance's graph. The browser holds no credential: it names a read of the
 * Finder's or the identity finder's source, and the Studio server runs it under the instance's
 * root identity, the one Live is offered with.
 */

import type { StudioCoreEdge, StudioCoreNode } from './schema'

/**
 * Which source a read is of: the Finder's (Domains, Classes, Nodes), the identity finder's, or the
 * graph's own (`count`: Nodes of Classes, or Edges of relationships, as one Query count; `around`:
 * a Node and its neighbours, as a `LiveGraph`).
 */
export type LiveSource = 'finder' | 'identities' | 'graph'

export const LIVE_METHODS = {
  finder: ['domains', 'classes', 'describe', 'nodes', 'count', 'node'],
  identities: ['kinds', 'identities'],
  graph: ['count', 'around'],
} as const satisfies Record<LiveSource, readonly string[]>

export interface LiveCall {
  source: LiveSource
  method: string
  /** The method's input, without its `signal`. */
  input: Record<string, unknown>
}

export type LiveAnswer = { ok: true; value: unknown } | { ok: false; error: string }

export interface LiveReadRequest {
  instance: string
  calls: LiveCall[]
}

/** What a Domain's Query read on the instance, drawn as a dataset draws its Nodes and Edges. */
export interface LiveGraph {
  /** each Node under its id; its Class by name at home, by Key elsewhere; its values by Key */
  nodes: StudioCoreNode[]
  /** each Edge a step of the Query followed, between two Nodes it drew */
  edges: StudioCoreEdge[]
  /** how many documents the Query sent */
  reads: number
  ms: number
  /** more Nodes were read than the graph draws */
  cut?: true
}

/**
 * Why a run gave no graph: `refused`, the Kernel refused a read; `undeclared`, the instance does
 * not declare a Class the Query reads (what it runs predates it); `input`, the Query's own parse
 * refused what it was asked with; `build`, the Query module does not build; `differs`, the instance
 * runs another version of the Domain than the code the Query would be built from, or none;
 * `error`, anything else.
 */
export type LiveQueryFailure = 'refused' | 'undeclared' | 'input' | 'build' | 'differs' | 'error'

export type LiveQueryResult =
  | { ok: true; graph: LiveGraph }
  | { ok: false; kind: LiveQueryFailure; error: string }

/** A Domain's Query, by its declared id, run on `instance` with `input`. */
export interface LiveQueryRequest {
  instance: string
  query: string
  input?: unknown
}
