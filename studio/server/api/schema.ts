/**
 * Canonical schema, anatomy, and Dataset inspection routes. The Schema and anatomy are read from
 * the source the reader asked for (`server/source`); Datasets are the Project's code.
 */
import { getDatasets } from '../introspect/cache'
import { requestedSource } from '../source'
import { badRequest, json, type DomainRouteContext } from './http'

export async function handleSchemaRoute(context: DomainRouteContext): Promise<Response | null> {
  const { rest, url, handle } = context
  const fresh = url.searchParams.has('fresh')
  if (rest === '/bundle' || rest === '/anatomy') {
    const source = requestedSource(url)
    if ('problem' in source) return badRequest(source.problem)
    const target = { kind: 'workspace', handle } as const
    if (rest === '/anatomy') return json(await source.anatomy(target, { fresh }))
    const priority = url.searchParams.get('priority') === 'background' ? 'background' : 'reader'
    return json(await source.bundle(target, { fresh, priority }))
  }
  if (rest === '/datasets') return json(await getDatasets(handle.id, fresh))
  return null
}
