import { asJsonRecord, asString } from '../../shared/json'
/**
 * A Domain's env files: `/api/domain/<id>/env`.
 *
 * Settings are not here — they are the studio's, not a domain's, and live at
 * `/api/settings` (see api/project.ts).
 */
import { isEnvName, readEnvModel, writeEnvUpdates } from '../environment/files'
import { badRequest, badRequestFromError, json, type DomainRouteContext } from './http'

export async function handleEnvRoute(context: DomainRouteContext): Promise<Response | null> {
  const { req, url, rest, body, handle, notify } = context
  const id = handle.id
  const root = handle.root

  if (rest === '/env') {
    const envName = req.method === 'GET' ? url.searchParams.get('env') : asString(body.env)
    if (!isEnvName(envName)) return badRequest('env must be "dev" or "prod"')
    if (req.method === 'GET') return json(readEnvModel(root, envName))
    if (req.method === 'POST') {
      const requestedUpdates = asJsonRecord(body.updates)
      if (!requestedUpdates) return badRequest('updates object required')
      const updates: Record<string, string | null> = {}
      for (const [key, value] of Object.entries(requestedUpdates)) {
        if (!/^[A-Za-z_]\w*$/.test(key)) continue
        updates[key] = value === null ? null : String(value)
      }
      try {
        const model = writeEnvUpdates(root, envName, updates)
        notify({ type: 'anatomy-diff', domainId: id })
        return json(model)
      } catch (error) {
        return badRequestFromError(error)
      }
    }
    return badRequest('GET or POST')
  }

  return null
}
