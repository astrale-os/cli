/**
 * Live routes: reads of an instance's graph, and a Domain's own Queries run on it, as one reader:
 * the instance's root, or an identity the root views it as (`as`).
 *
 * Both act on the instance under its root's authority, so each refuses before acting: the request
 * guard first (every route's, `guard.ts`), then its inputs here. Only reads are named: a source and
 * a method of `LIVE_METHODS`, or a Query the Domain declares and exports. The server picks the root
 * identity, and decides how each reader reads (`../instances/live`).
 *
 * A Query is built from the Project's code, so it runs only while the instance runs the Schema
 * that code declares (`unlikeInstalled`): never the code's Query on another version.
 */
import type {
  LiveCall,
  LiveFileRequest,
  LiveQueryResult,
  LiveSource,
} from '../../shared/contracts/live'
import type { StudioSchemaBundle } from '../../shared/contracts/schema'
import type { JsonRecord } from '../../shared/json'
import type { FileBytes } from '../instances/live-session'

import { LIVE_METHODS } from '../../shared/contracts/live'
import { liveSource } from '../../shared/contracts/source'
import { asJsonArray, asJsonRecord, asString } from '../../shared/json'
import { liveFile, liveQuery } from '../instances/live'
import { isNodeId, liveReaderOf } from '../instances/name'
import { getBundle } from '../introspect/cache'
import { sourceOf } from '../source'
import { badRequest, type DomainRouteContext, json } from './http'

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

/** A Property key, `origin:class.Name.property.name`: what a file's bytes are asked by. */
const PROPERTY_KEY = /^[^\s:]{1,255}:class\.[^\s.]{1,255}\.property\.[^\s.]{1,255}$/u

/** The file a request asks the bytes of, or why it is refused: a Node id and a Property key. */
export function liveFileOf(body: JsonRecord): LiveFileRequest | { problem: string } {
  const reader = liveReaderOf(body.instance, body.as)
  if ('problem' in reader) return reader
  if (!isNodeId(body.node)) return { problem: `${JSON.stringify(body.node)} is not a Node id` }
  const property = asString(body.property)
  if (property === undefined || !PROPERTY_KEY.test(property))
    return { problem: `${JSON.stringify(body.property)} is not a Property key` }
  return { ...reader, node: body.node, property }
}

/** A file's bytes, pulled as the browser reads them; a stop of the reader stops them. */
function streamOf(body: FileBytes['body']): ReadableStream<Uint8Array> {
  if (body instanceof Uint8Array)
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(body)
        controller.close()
      },
    })
  const iterator = body[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iterator.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel() {
      await iterator.return?.()
    },
  })
}

/**
 * A file's bytes, served to be saved, never shown: an opaque type the browser does not sniff, as an
 * attachment, never kept. What the file is, its media type, the page already knows from its Ref.
 */
export function fileResponse(bytes: FileBytes): Response {
  const length = bytes.body instanceof Uint8Array ? bytes.body.byteLength : bytes.length
  return new Response(streamOf(bytes.body), {
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      ...(length === undefined ? {} : { 'content-length': String(length) }),
    },
  })
}

/** The bytes of the file a request names, read as its reader; why not, as a JSON error. */
export async function liveFileResponse(body: JsonRecord, signal: AbortSignal): Promise<Response> {
  const request = liveFileOf(body)
  if ('problem' in request) return badRequest(request.problem)
  const { node, property, ...reader } = request
  const answer = await liveFile(reader, { node, property }, signal)
  if (answer.ok) return fileResponse(answer.bytes)
  return json({ error: answer.error }, answer.denied || answer.refused ? 403 : 502)
}

export async function handleLiveRoute(context: DomainRouteContext): Promise<Response | null> {
  const { req, rest, body, handle } = context
  if (rest !== '/live/query' || req.method !== 'POST') return null
  const reader = liveReaderOf(body.instance, body.as)
  if ('problem' in reader) return badRequest(reader.problem)
  const id = asString(body.query) ?? ''
  const bundle = await getBundle(handle.id)
  const definition = bundle?.overlay.definitions.find(
    (each) => each.kind === 'query' && each.id === id,
  )
  if (!definition) return badRequest(`The Domain declares no Query ${id}.`)
  if (!definition.name) return badRequest(`The Query ${id} is not exported.`)
  const origin = bundle?.ir?.domain ?? handle.origin
  if (!origin) return badRequest('The Domain declares no origin.')
  const installed = await sourceOf(liveSource(reader.instance, reader.as)).bundle({
    kind: 'workspace',
    handle,
  })
  const unlike = unlikeInstalled(bundle, installed)
  if (unlike) return json(unlike)
  return json(
    await liveQuery({
      reader,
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

/** The instance's refusals of the Studio itself, as a Query's run says them. */
const REACH: ReadonlySet<string> = new Set(['refused', 'unreachable'])

/**
 * Why the code's Query may not run on the instance, if it may not: the instance runs another
 * version of the Domain than `draft` (the code's), none, or one the Studio cannot tell.
 */
export function unlikeInstalled(
  draft: StudioSchemaBundle | null,
  installed: StudioSchemaBundle | null,
): Extract<LiveQueryResult, { ok: false }> | undefined {
  const on = installed?.installed
  if (installed?.error?.kind === 'instance')
    return {
      ok: false,
      kind:
        installed.error.reason === 'denied'
          ? 'denied'
          : REACH.has(installed.error.reason)
            ? 'refused'
            : 'differs',
      error: installed.error.message,
    }
  if (on?.revision === undefined)
    return { ok: false, kind: 'differs', error: 'The instance names no version of this Domain.' }
  if (draft?.schemaRevision === undefined)
    return { ok: false, kind: 'differs', error: 'This code’s Schema does not build.' }
  if (draft.schemaRevision !== on.revision)
    return {
      ok: false,
      kind: 'differs',
      error: `${on.instance} runs another version of this Domain.`,
    }
  return undefined
}
