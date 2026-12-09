/**
 * Canonical schema and anatomy inspection routes, read from the source the reader asked for
 * (`server/source`).
 */
import { requestedSource } from '../source'
import { badRequest, json, type DomainRouteContext } from './http'

export async function handleSchemaRoute(context: DomainRouteContext): Promise<Response | null> {
  const { rest, url, handle } = context
  if (rest === '/bundle' || rest === '/anatomy') {
    const source = requestedSource(url)
    if ('problem' in source) return badRequest(source.problem)
    const target = { kind: 'workspace', handle } as const
    if (rest === '/anatomy') return json(await source.anatomy(target))
    const priority = url.searchParams.get('priority') === 'background' ? 'background' : 'reader'
    return json(await source.bundle(target, { priority }))
  }
  return null
}
