/**
 * Where a route reads a Domain from: the source a reader asked for (`?live=<instance>`, and
 * `&as=<identity>` for View as), Build when it asked for none. Build reads the Project's code; Live
 * reads what is installed on one instance, as one reader. A route reads a Domain's Schema and
 * anatomy only through the source it is given, so no read for Live reaches the code.
 *
 * A Publication is the registry's and reads the same in both modes: it has no source here.
 */
import type { LiveReader } from '../../shared/contracts/live'
import type { InstanceMap } from '../../shared/contracts/project'
import type { DomainSourceRef } from '../../shared/contracts/source'
import type { DomainSource } from './types'

import { liveSource, sourceKey, sourceOfQuery } from '../../shared/contracts/source'
import { liveReaderOf } from '../instances/name'
import { defaultVersionsContext } from '../workspace/versions/context'
import { buildSource } from './build'
import { instanceMap, instanceMapReads } from './instance-map'
import { createLiveSource, instanceReads } from './live'

export type { DomainSource, SourceRead, SourceTarget } from './types'

const live = new Map<string, DomainSource>()

/** The source a reference names: one Live source per reader, which keeps what it projected. */
export function sourceOf(ref: DomainSourceRef): DomainSource {
  if (ref.kind === 'build') return buildSource
  const key = sourceKey(ref)
  const held = live.get(key)
  if (held) return held
  const source = createLiveSource(
    ref,
    instanceReads(() => defaultVersionsContext),
  )
  live.set(key, source)
  return source
}

/** Let go of the Live source of a reader no longer read as, and of what it projected. */
export function forgetSource(reader: LiveReader): void {
  live.delete(sourceKey(liveSource(reader.instance, reader.as)))
}

/** The source a request names, or why its instance name or identity is refused. */
export function requestedSource(url: URL): DomainSource | { problem: string } {
  const ref = sourceOfQuery(url.searchParams)
  if (ref.kind === 'build') return buildSource
  const reader = liveReaderOf(ref.instance, ref.as)
  return 'problem' in reader ? reader : sourceOf(liveSource(reader.instance, reader.as))
}

const mapReads = instanceMapReads(() => defaultVersionsContext)

/** What Live's Overview draws of the Domains `reader` sees on its instance (`instance-map.ts`). */
export function liveInstanceMap(reader: LiveReader): Promise<InstanceMap> {
  return instanceMap(reader, mapReads)
}
