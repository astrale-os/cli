import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { gunzipSync } from 'node:zlib'

import { InternalError } from '../errors'
import { errPacket, fatalBand, FLUSH } from './pkt-line'

export type GitService = 'upload-pack' | 'receive-pack'
export type GitPhase = 'advertise' | 'exchange'

/** One smart HTTP request, as the Repositories Domain's `gitUploadPack` and `gitReceivePack` take it. */
export interface GitRelayRequest {
  readonly service: GitService
  readonly phase: GitPhase
  /** The `Git-Protocol` header git sent, such as `version=2`. */
  readonly protocol?: string
  /** The request git sent; empty for `advertise`. */
  readonly body: Uint8Array
}

/** What the repository answered: relayed to git as is. */
export interface GitRelayResponse {
  readonly status?: number
  readonly mediaType: string
  readonly body: Uint8Array | AsyncIterable<Uint8Array>
}

export type GitRelay = (request: GitRelayRequest) => Promise<GitRelayResponse>

/** A failure the proxy says to git in its own words. */
export interface WordedFailure {
  readonly message: string
}

/** What a request asked for. */
export type GitRoute = Pick<GitRelayRequest, 'service' | 'phase'>

export interface GitProxyOptions {
  readonly relay: GitRelay
  /** Most bytes one request may carry; a larger one is refused before anything is sent. */
  readonly maximumRequestBytes: number
  /** Word a failure of the relay, or a refused request (`tooLarge`). */
  readonly describe: (error: unknown, route: GitRoute) => WordedFailure
  readonly tooLarge: (service: GitService) => WordedFailure
  /** Where an unexpected failure of the relay itself is written. */
  readonly report?: (message: string) => void
}

export interface GitProxy {
  /** The smart HTTP base URL git's own HTTP transport talks to: `http://127.0.0.1:<port>/<secret>`. */
  readonly url: string
  close(): Promise<void>
}

/** A request over the limit; it keeps the start of the body, where git names its capabilities. */
class RequestTooLarge extends RangeError {
  constructor(readonly head: Uint8Array) {
    super('The git request is over the limit.')
  }
}

/**
 * Whether a push request asked for side-band: its first command line lists `side-band-64k` or
 * `side-band` among its capabilities, and git then reads the answer as side-band packets.
 */
export function requestsSideBand(head: Uint8Array): boolean {
  const text = new TextDecoder().decode(head.subarray(0, 4_096))
  const nul = text.indexOf('\0')
  if (nul === -1) return false
  const end = text.indexOf('\n', nul)
  return /(^|\s)side-band(-64k)?(\s|$)/u.test(text.slice(nul + 1, end === -1 ? undefined : end))
}

const SERVICES: Readonly<Record<string, GitService>> = {
  'git-upload-pack': 'upload-pack',
  'git-receive-pack': 'receive-pack',
}

/** The Git-Protocol values git sends: `version=2`, `version=1`, colon-separated parameters. */
const PROTOCOL = /^[A-Za-z0-9=:._-]{1,256}$/u

/**
 * Map one smart HTTP request onto a relay request: `GET <base>/info/refs?service=git-<service>`
 * advertises, `POST <base>/git-<service>` exchanges. Anything else is not git's: `undefined`.
 */
export function routeRequest(
  method: string,
  url: string,
  secret: string,
): { readonly service: GitService; readonly phase: GitPhase } | undefined {
  const parsed = new URL(url, 'http://127.0.0.1')
  const prefix = `/${secret}/`
  if (!parsed.pathname.startsWith(prefix)) return undefined
  const rest = parsed.pathname.slice(prefix.length)
  if (method === 'GET' && rest === 'info/refs') {
    const service = SERVICES[parsed.searchParams.get('service') ?? '']
    return service === undefined ? undefined : { service, phase: 'advertise' }
  }
  if (method === 'POST') {
    const service = SERVICES[rest]
    return service === undefined ? undefined : { service, phase: 'exchange' }
  }
  return undefined
}

async function readBody(request: IncomingMessage, maximum: number): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > maximum) {
      const head = chunks[0] ?? chunk
      throw new RequestTooLarge(new Uint8Array(head.buffer, head.byteOffset, head.byteLength))
    }
    chunks.push(chunk)
  }
  const body = Buffer.concat(chunks)
  // git compresses a large fetch negotiation; the repository reads it plain.
  if ((request.headers['content-encoding'] ?? '').toLowerCase().includes('gzip')) {
    const plain = gunzipSync(body, { maxOutputLength: maximum })
    return new Uint8Array(plain.buffer, plain.byteOffset, plain.byteLength)
  }
  return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
}

/**
 * Answer git with an `ERR` packet under the media type it expects, so git stops with
 * `fatal: remote error: <message>` rather than an HTTP status it would word itself.
 */
function refuse(
  response: ServerResponse,
  service: GitService,
  phase: GitPhase,
  message: string,
  head: Uint8Array,
): void {
  response.statusCode = 200
  response.setHeader(
    'content-type',
    `application/x-git-${service}-${phase === 'advertise' ? 'advertisement' : 'result'}`,
  )
  response.setHeader('cache-control', 'no-cache')
  // A push that asked for side-band reads its answer as bands: band 3 is git's fatal error.
  const sideBand = service === 'receive-pack' && phase === 'exchange' && requestsSideBand(head)
  response.end(sideBand ? Buffer.concat([fatalBand(message), FLUSH]) : errPacket(message))
}

async function relayTo(response: ServerResponse, answer: GitRelayResponse): Promise<void> {
  response.statusCode = answer.status ?? 200
  response.setHeader('content-type', answer.mediaType)
  response.setHeader('cache-control', 'no-cache')
  if (answer.body instanceof Uint8Array) {
    response.end(answer.body)
    return
  }
  for await (const chunk of answer.body) {
    // Only git hanging up stops the relay. The request is no witness: Node destroys it once its body
    // is read, so an exchange stopped before its first byte and git waited for an answer forever.
    if (response.destroyed) return
    if (!response.write(chunk)) {
      await new Promise<void>((resolve) => response.once('drain', resolve))
    }
  }
  response.end()
}

/**
 * Serve git's smart HTTP on the loopback interface, under a random secret path, and relay each
 * request to the repository: git's own HTTP transport speaks the protocol (v0, v1 and v2, fetch,
 * clone and push), this proxy only carries its bytes through the CLI's session.
 */
export async function startGitProxy(options: GitProxyOptions): Promise<GitProxy> {
  const secret = randomBytes(18).toString('base64url')
  const server: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      options.report?.(error instanceof Error ? error.message : String(error))
      if (!response.headersSent) response.statusCode = 500
      response.end()
    })
  })

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const route = routeRequest(request.method ?? 'GET', request.url ?? '/', secret)
    if (route === undefined) {
      response.statusCode = 404
      response.end()
      return
    }
    const header = request.headers['git-protocol']
    const protocol = typeof header === 'string' && PROTOCOL.test(header) ? header : undefined
    let body: Uint8Array = new Uint8Array()
    try {
      body =
        route.phase === 'exchange'
          ? await readBody(request, options.maximumRequestBytes)
          : new Uint8Array()
    } catch (error) {
      const worded =
        error instanceof RangeError
          ? options.tooLarge(route.service)
          : options.describe(error, route)
      request.resume()
      const head = error instanceof RequestTooLarge ? error.head : new Uint8Array()
      refuse(response, route.service, route.phase, worded.message, head)
      return
    }
    let answer: GitRelayResponse
    try {
      answer = await options.relay({
        ...route,
        ...(protocol === undefined ? {} : { protocol }),
        body,
      })
    } catch (error) {
      const worded = options.describe(error, route)
      refuse(response, route.service, route.phase, worded.message, body)
      return
    }
    await relayTo(response, answer)
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    server.close()
    throw new InternalError('The local git relay did not get a port.')
  }
  return {
    url: `http://127.0.0.1:${address.port}/${secret}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      }),
  }
}
