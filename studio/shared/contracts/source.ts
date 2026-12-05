/**
 * Where a Domain is read from. Build reads the Project's code; Live reads what is installed on one
 * instance. A screen reads every Domain it shows from one source, chosen by the mode, so Build and
 * Live are never mixed on one screen.
 *
 * A read names its source in its query (`?live=<instance>`); a read that names none is Build's. A
 * Publication is the registry's, the same in both modes, so its reads name no source.
 */
import type { StudioSchemaBundle } from './schema'

import { publicationOf } from './versions'

export type DomainSourceRef =
  | { readonly kind: 'build' }
  | { readonly kind: 'live'; readonly instance: string }

export const BUILD_SOURCE: DomainSourceRef = Object.freeze({ kind: 'build' })

export function liveSource(instance: string): DomainSourceRef {
  return { kind: 'live', instance }
}

/** The query parameter a read names its instance by. */
export const LIVE_PARAM = 'live'

/** The query a read of `source` carries: empty for Build. */
export function sourceQuery(source: DomainSourceRef): string {
  return source.kind === 'live' ? `${LIVE_PARAM}=${encodeURIComponent(source.instance)}` : ''
}

/** The source a query names, before the server checks the instance name: Build when it names none. */
export function sourceOfQuery(params: URLSearchParams): DomainSourceRef {
  const instance = params.get(LIVE_PARAM)
  return instance === null ? BUILD_SOURCE : liveSource(instance)
}

/** One word per source, for keys: `build`, or `live:<instance>`. */
export function sourceKey(source: DomainSourceRef): string {
  return source.kind === 'live' ? `live:${source.instance}` : 'build'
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
 * deployment serves no behavior facts this Studio reads (`facts`). Undefined where either is read.
 */
export function noBehaviorOf(
  bundle: Pick<StudioSchemaBundle, 'domainId' | 'installed' | 'facts'>,
): NoCode | undefined {
  return bundle.facts === 'read' ? undefined : noCodeOf(bundle)
}
