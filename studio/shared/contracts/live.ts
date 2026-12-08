/**
 * Live reads of an instance's graph. The browser holds no credential: it names a read of the
 * Finder's or the identity finder's source and whom it reads as (`LiveReader`), and the Studio
 * server runs it under that reader's session: the instance's root identity, the one Live is
 * offered with, or an identity the root views the instance as.
 */

import type { FileFacts } from '../schema/file-value'
import type { StudioCoreEdge, StudioCoreNode } from './schema'

/**
 * Who reads an instance in Live: its root, by default, or the identity the root views it as
 * (`as`, that identity's Node id). The browser names whom; the server decides how each reads.
 */
export interface LiveReader {
  readonly instance: string
  readonly as?: string
}

/** The instance's root, the reader Live has without View as. */
export const rootReader = (instance: string): LiveReader => ({ instance })

/** One key per reader: the instance alone for its root, `<instance>:<as>` otherwise. */
export const readerKey = (reader: LiveReader): string =>
  reader.as === undefined ? reader.instance : `${reader.instance}:${reader.as}`

/**
 * Which source a read is of: the Finder's (Domains, Classes, Nodes), the identity finder's, or the
 * graph's own (`count`: Nodes of Classes, or Edges of relationships, as one Query count; `around`:
 * a Node and its neighbours, as a `LiveGraph`; `files`: which Properties of a Class hold a file,
 * as `LiveFiles`; `seen`, `reach` and `can`: what the reader may read, reach and do, as the Kernel
 * answers it, for Access; `paths`: the Node each core path names, as `LivePaths`).
 */
export type LiveSource = 'finder' | 'identities' | 'graph'

export const LIVE_METHODS = {
  finder: ['domains', 'classes', 'describe', 'nodes', 'count', 'node'],
  identities: ['kinds', 'identities'],
  graph: ['count', 'around', 'files', 'seen', 'reach', 'can', 'paths'],
} as const satisfies Record<LiveSource, readonly string[]>

/** A bounded count: `more` means there are more than `value`. */
export interface LiveCount {
  readonly value: number
  readonly more: boolean
}

/** The most Nodes one `seen` reads. */
export const SEEN_LIMIT = 100

/**
 * Which of the Nodes asked the reader reads (`seen`), as the Kernel answers a Query of them as
 * that reader: each it reads, by id, with the keys of the values withheld from it.
 * A Node absent is one it cannot read; `complete: false`, the Kernel stopped before answering
 * them all, and those absent are not known.
 */
export interface LiveSeen {
  readonly nodes: Readonly<
    Record<
      string,
      {
        readonly withheld: readonly string[]
        /** the values it reads, when asked: by Property key */
        readonly values?: Readonly<Record<string, unknown>>
      }
    >
  >
  readonly complete: boolean
}

/** One step from a Node along a relationship, as `reach` and `around` follow it. */
export interface LiveStep {
  readonly via: string
  readonly direction: 'outgoing' | 'incoming'
}

/**
 * How many Nodes the reader reaches from a Node along each step (`reach`), in the steps' order:
 * null for a relationship the instance does not declare. Null as a whole when the reader cannot
 * read the Node itself.
 */
export type LiveReach = readonly (LiveCount | null)[] | null

/**
 * The Node each core path names (`/:<origin>:core.<name>`), by path: its id, as the reader reads
 * it. A path that names no Node, or one the reader does not read, is left out.
 */
export type LivePaths = Readonly<Record<string, string>>

/** The most core paths one `paths` resolves. */
export const PATHS_LIMIT = 32

/** A Definition of a Schema, as a Policy check names it: a Policy, a core Node, a Class… */
export interface LiveRef {
  readonly origin: string
  readonly kind: string
  readonly name: string
}

/** Whether `value` names a Definition: an origin, a kind and a name, each a string. */
export const isLiveRef = (value: unknown): value is LiveRef => {
  const ref = value as Record<string, unknown> | null
  return (
    typeof ref === 'object' &&
    ref !== null &&
    typeof ref.origin === 'string' &&
    typeof ref.kind === 'string' &&
    typeof ref.name === 'string'
  )
}

/**
 * One Policy check the Kernel decides for the reader (`can`, the Kernel's `Identity.can`): whether
 * it satisfies `policy` for `object` (a Node by id, or a Definition), or for the named `input`.
 * Deciding executes nothing.
 */
export type LivePolicyCheck =
  | { readonly policy: LiveRef; readonly object: string | LiveRef }
  | { readonly policy: LiveRef; readonly input: Readonly<Record<string, string | LiveRef>> }

/** The most checks one `can` decides: the Kernel's batch. */
export const CHECKS_LIMIT = 256

/**
 * The Properties of a Class that hold a file, its ancestors' included, by Property key
 * (`origin:class.Name.property.name`), each with what it accepts: read from the Schema the instance
 * runs.
 */
export type LiveFiles = Readonly<Record<string, FileFacts>>

/** The file a Node holds in a blob Property, as the browser asks its bytes (`/api/live/file`). */
export interface LiveFileRequest extends LiveReader {
  readonly node: string
  /** the Property's key, `origin:class.Name.property.name` */
  readonly property: string
}

export interface LiveCall {
  source: LiveSource
  method: string
  /** The method's input, without its `signal`. */
  input: Record<string, unknown>
}

/**
 * A read's answer. `denied`: the instance refused the reader access (ACCESS_DENIED), which is what
 * that reader can see, not a failure to read. `refused`: it refused to view it as the reader at
 * all, so what the reader may read is not known.
 */
export type LiveAnswer =
  | { ok: true; value: unknown }
  | { ok: false; error: string; denied?: true; refused?: true }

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
 * Why a run gave no graph: `refused`, the Kernel refused a read; `denied`, it refused the reader
 * access (ACCESS_DENIED); `undeclared`, the instance does not declare a Class the Query reads (what
 * it runs predates it); `input`, the Query's own parse refused what it was asked with; `build`, the
 * Query module does not build; `differs`, the instance runs another version of the Domain than the
 * code the Query would be built from, or none; `error`, anything else.
 */
export type LiveQueryFailure =
  | 'refused'
  | 'denied'
  | 'undeclared'
  | 'input'
  | 'build'
  | 'differs'
  | 'error'

export type LiveQueryResult =
  | { ok: true; graph: LiveGraph }
  | { ok: false; kind: LiveQueryFailure; error: string }
