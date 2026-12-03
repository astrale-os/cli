/**
 * Live reads of an instance's graph. The browser holds no credential: it names a read of the
 * Finder's or the identity finder's source, and the Studio server runs it under the instance's
 * root identity, the one Live is offered with.
 */

/** Which source a read is of: the Finder's (Domains, Classes, Nodes) or the identity finder's. */
export type LiveSource = 'finder' | 'identities'

export const LIVE_METHODS = {
  finder: ['domains', 'classes', 'describe', 'nodes', 'count', 'node'],
  identities: ['kinds', 'identities'],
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
