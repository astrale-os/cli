/** Live routes of one Domain: its own Queries, run on an instance as its root. */
import { liveQuery } from '../instances/live'
import { getBundle } from '../introspect/cache'
import { asString } from '../json'
import { operandProblem } from '../process'
import { badRequest, type DomainRouteContext, json } from './http'

export async function handleLiveRoute(context: DomainRouteContext): Promise<Response | null> {
  const { req, rest, body, handle } = context
  if (rest !== '/live/query' || req.method !== 'POST') return null
  const instance = (asString(body.instance) ?? '').trim()
  const problem = operandProblem(instance, 'the instance name')
  if (problem) return badRequest(problem)
  const id = asString(body.query) ?? ''
  const bundle = await getBundle(handle.id)
  const definition = bundle?.overlay.definitions.find(
    (each) => each.kind === 'query' && each.id === id,
  )
  if (!definition) return badRequest(`The Domain declares no Query ${id}.`)
  if (!definition.name) return badRequest(`The Query ${id} is not exported.`)
  const origin = bundle?.ir?.domain ?? handle.origin
  if (!origin) return badRequest('The Domain declares no origin.')
  return json(
    await liveQuery({
      instance,
      root: handle.root,
      schema: handle.schemaIndex,
      origin,
      file: definition.file,
      exported: definition.name,
      value: body.input,
      signal: req.signal,
    }),
  )
}
