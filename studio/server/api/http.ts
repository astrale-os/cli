/** Internal HTTP contract shared by Studio API route modules. */
import type { StudioEvent } from '../../shared/contracts/runtime'
import type { DomainHandle } from '../domain/registry'
import type { JsonRecord } from '../json'

import { asJsonRecord } from '../json'

export type Notify = (event: StudioEvent) => void

export interface DomainRouteContext {
  req: Request
  url: URL
  rest: string
  body: JsonRecord
  handle: DomainHandle
  notify: Notify
}

/** The agent's routes are the workspace's: same envelope, no domain to address. */
export interface AgentRouteContext {
  req: Request
  url: URL
  /** the path after `/api` — `/agent`, `/agent/chats`, … */
  rest: string
  body: JsonRecord
  notify: Notify
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

export const notFound = () => json({ error: 'not found' }, 404)
export const badRequest = (message: string) => json({ error: message }, 400)

/** A 400 carrying a thrown error's message. */
export const badRequestFromError = (error: unknown) =>
  badRequest(error instanceof Error ? error.message : String(error))

/** Parse an HTTP JSON body once and keep malformed/non-object payloads untrusted. */
export async function readJsonRecord(req: Request): Promise<JsonRecord> {
  const value: unknown = await req.json().catch(() => undefined)
  return asJsonRecord(value) ?? {}
}

/**
 * Block cross-site state-changing requests. Same-origin browser requests and
 * non-browser clients without Origin/Sec-Fetch-Site remain allowed.
 */
export function crossSiteBlocked(req: Request, url: URL): boolean {
  if (req.method === 'GET' || req.method === 'HEAD') return false
  const site = req.headers.get('sec-fetch-site')
  if (site) return !(site === 'same-origin' || site === 'none')
  const origin = req.headers.get('origin')
  if (origin) {
    try {
      // Same-origin includes the scheme as well as host and effective port.
      // Comparing only `host` would accept an HTTPS origin for an HTTP Studio.
      return new URL(origin).origin !== url.origin
    } catch {
      return true
    }
  }
  return false
}

/**
 * Whether a loopback-bound Studio answers a request carrying this Host header.
 * Binding to loopback does not, on its own, keep out a page whose public name
 * resolves to 127.0.0.1, so only the local names pass. The port is not compared:
 * a forwarded port keeps working, and a rebinding page cannot carry a local name.
 */
export function loopbackHostAllowed(host: string | null): boolean {
  if (!host) return false
  const name = host.toLowerCase().replace(/:\d+$/, '')
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]'
}
