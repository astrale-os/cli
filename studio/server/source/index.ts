/**
 * Where a route reads a Domain from: the source a reader asked for (`?live=<instance>`), Build
 * when it asked for none. Build reads the Project's code; Live reads what is installed on one
 * instance. A route reads a Domain's Schema and anatomy only through the source it is given, so
 * no read for Live reaches the code.
 *
 * A Publication is the registry's and reads the same in both modes: it has no source here.
 */
import type { DomainSourceRef } from '../../shared/contracts/source'
import type { DomainSource } from './types'

import { sourceOfQuery } from '../../shared/contracts/source'
import { liveInstanceOf } from '../instances/name'
import { buildSource } from './build'

export type { DomainSource, SourceRead, SourceTarget } from './types'

/** The source a reference names. */
export function sourceOf(ref: DomainSourceRef): DomainSource {
  // Live reads the Project's code until it reads the instance
  return ref.kind === 'build' ? buildSource : buildSource
}

/** The source a request names, or why its instance name is refused. */
export function requestedSource(url: URL): DomainSource | { problem: string } {
  const ref = sourceOfQuery(url.searchParams)
  if (ref.kind === 'build') return buildSource
  const instance = liveInstanceOf(ref.instance)
  return typeof instance === 'string' ? sourceOf({ kind: 'live', instance }) : instance
}
