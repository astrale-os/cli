/**
 * Where a Domain is read from. Build reads the Project's code; Live reads what is installed on one
 * instance, as one reader: its root, or the identity the root views it as. A screen reads every
 * Domain it shows from one source, chosen by the mode, so Build and Live are never mixed on one
 * screen, nor two readers.
 *
 * A read names its source in its query (`?live=<instance>`, and `&as=<identity>` for View as); a
 * read that names none is Build's. A Publication is the registry's, the same in both modes, so its
 * reads name no source.
 */
import type { LiveReader } from './live'
import type { StudioSchemaBundle } from './schema'

import { readerKey } from './live'
import { publicationOf } from './versions'

export type DomainSourceRef = { readonly kind: 'build' } | ({ readonly kind: 'live' } & LiveReader)

export const BUILD_SOURCE: DomainSourceRef = Object.freeze({ kind: 'build' })

/** Live on `instance`, read as its root, or as the identity `as` names. */
export function liveSource(instance: string, as?: string): DomainSourceRef {
  return as === undefined ? { kind: 'live', instance } : { kind: 'live', instance, as }
}

/** The query parameter a read names its instance by. */
export const LIVE_PARAM = 'live'
/** The query parameter a read names the identity it views the instance as by. */
export const VIEWER_PARAM = 'as'

/** The query a read of `source` carries: empty for Build. */
export function sourceQuery(source: DomainSourceRef): string {
  if (source.kind === 'build') return ''
  const live = `${LIVE_PARAM}=${encodeURIComponent(source.instance)}`
  return source.as === undefined ? live : `${live}&${VIEWER_PARAM}=${encodeURIComponent(source.as)}`
}

/**
 * The source a query names, before the server checks the instance and identity: Build when it
 * names no instance.
 */
export function sourceOfQuery(params: URLSearchParams): DomainSourceRef {
  const instance = params.get(LIVE_PARAM)
  if (instance === null) return BUILD_SOURCE
  return liveSource(instance, params.get(VIEWER_PARAM) ?? undefined)
}

/** One word per source, for keys: `build`, `live:<instance>`, or `live:<instance>:<identity>`. */
export function sourceKey(source: DomainSourceRef): string {
  return source.kind === 'live' ? `live:${readerKey(source)}` : 'build'
}

/**
 * Why a bundle holds a Domain's Schema and none of its code: a Publication's is the registry's
 * Schema (`published`); a Live one is what the instance runs (`instance`). Undefined where the code
 * is read. Its Views' pages are read from code alone.
 */
export type NoCode = 'published' | 'instance'

export function noCodeOf(
  bundle: Pick<StudioSchemaBundle, 'domainId' | 'installed'>,
): NoCode | undefined {
  if (publicationOf(bundle.domainId) !== undefined) return 'published'
  return bundle.installed === undefined ? undefined : 'instance'
}

/**
 * Why a bundle holds nothing of what its functions read, write and call: it has no code, and its
 * deployment serves no behavior data this Studio reads (`behaviorData`). Undefined where either is
 * read.
 */
export function noBehaviorOf(
  bundle: Pick<StudioSchemaBundle, 'domainId' | 'installed' | 'behaviorData'>,
): NoCode | undefined {
  return bundle.behaviorData === 'read' ? undefined : noCodeOf(bundle)
}
