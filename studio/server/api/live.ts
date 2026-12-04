/**
 * Live routes: reads of an instance's graph, and a Domain's own Queries run on it, as its root.
 *
 * Both act as the instance's root, so each refuses before acting: the request guard first (every
 * route's, `guard.ts`), then its inputs here. Only reads are named: a source and a method of
 * `LIVE_METHODS`, or a Query the Domain declares and exports. The server picks the identity.
 */
import type { LiveCall, LiveSource } from '../../shared/contracts/live'

import { LIVE_METHODS } from '../../shared/contracts/live'
import { liveQuery } from '../instances/live'
import { getBundle } from '../introspect/cache'
import { asJsonArray, asJsonRecord, asString } from '../json'
import { operandProblem } from '../process'
import { badRequest, type DomainRouteContext, json } from './http'

/**
 * An instance as the CLI names one, a bookmark's name or a slug: letters, digits, `_`, `.` and
 * `-`, never first, so it never reads as an option.
 */
const INSTANCE_NAME = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,127}$/u

/** The instance a live request names, or why it is refused. */
export function liveInstanceOf(value: unknown): string | { problem: string } {
  const name = (asString(value) ?? '').trim()
  const problem = operandProblem(name, 'the instance name')
  if (problem) return { problem }
  if (!INSTANCE_NAME.test(name))
    return { problem: `the instance name ${JSON.stringify(name)} is not one the CLI gives` }
  return name
}

/** The most reads one request may carry. */
export const LIVE_CALLS = 64

const isSource = (value: unknown): value is LiveSource =>
  typeof value === 'string' && Object.hasOwn(LIVE_METHODS, value)

/** The reads a request names, or why it is refused: each a read of `LIVE_METHODS`, 1 to 64. */
export function liveCallsOf(value: unknown): LiveCall[] | { problem: string } {
  const items = asJsonArray(value)
  if (!items || items.length === 0 || items.length > LIVE_CALLS)
    return { problem: `1 to ${LIVE_CALLS} reads` }
  const calls: LiveCall[] = []
  for (const item of items) {
    const call = asJsonRecord(item)
    const source = call?.source
    const method = asString(call?.method)
    if (!isSource(source)) return { problem: `No source ${String(source)}.` }
    const allowed: readonly string[] = LIVE_METHODS[source]
    if (!method || !allowed.includes(method))
      return { problem: `No read ${String(method)} of ${source}.` }
    const input = call?.input === undefined ? {} : asJsonRecord(call.input)
    if (!input) return { problem: `The input of ${source}.${method} is not an object.` }
    calls.push({ source, method, input })
  }
  return calls
}

export async function handleLiveRoute(context: DomainRouteContext): Promise<Response | null> {
  const { req, rest, body, handle } = context
  if (rest !== '/live/query' || req.method !== 'POST') return null
  const instance = liveInstanceOf(body.instance)
  if (typeof instance !== 'string') return badRequest(instance.problem)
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
