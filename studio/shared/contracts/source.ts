/**
 * Where a Domain is read from. Build reads the Project's code; Live reads what is installed on one
 * instance. A screen reads every Domain it shows from one source, chosen by the mode, so Build and
 * Live are never mixed on one screen.
 *
 * A read names its source in its query (`?live=<instance>`); a read that names none is Build's. A
 * Publication is the registry's, the same in both modes, so its reads name no source.
 */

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

export function sameSource(left: DomainSourceRef, right: DomainSourceRef): boolean {
  return sourceKey(left) === sourceKey(right)
}
