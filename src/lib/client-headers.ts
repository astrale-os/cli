import pkg from '../../package.json' with { type: 'json' }

/**
 * Who sends a request: every HTTP request of this CLI names its exact version, so a server (Kernel,
 * Admin, Services) can count the CLI versions in use and, later, refuse one that is too old.
 *
 * - `Astrale-Client` is the field a server reads: `astrale-cli/<version>`. It is always this CLI's
 *   own, even on a request that the CLI forwards for a browser (`astrale view`).
 * - `User-Agent` carries the same product token, with the platform, unless the caller set its own.
 */
export const CLIENT_HEADER = 'astrale-client'

export interface ClientIdentity {
  readonly version: string
  readonly platform: string
  readonly arch: string
}

const CURRENT: ClientIdentity = {
  version: pkg.version,
  platform: process.platform,
  arch: process.arch,
}

/** `astrale-cli/<version>`: the product token both headers start with. */
export function clientProduct(identity: ClientIdentity = CURRENT): string {
  return `astrale-cli/${identity.version}`
}

/** `astrale-cli/<version> (<platform>; <arch>)`. */
export function clientUserAgent(identity: ClientIdentity = CURRENT): string {
  return `${clientProduct(identity)} (${identity.platform}; ${identity.arch})`
}

/** The request's headers with this CLI's identity added. Never changes `headers` itself. */
export function withClientHeaders(
  headers: HeadersInit | undefined,
  identity: ClientIdentity = CURRENT,
): Headers {
  const out = new Headers(headers)
  out.set(CLIENT_HEADER, clientProduct(identity))
  if (!out.has('user-agent')) out.set('user-agent', clientUserAgent(identity))
  return out
}

type Fetch = typeof globalThis.fetch

const INSTALLED = Symbol.for('astrale.cli.clientHeaders')

/** A Fetch that sends this CLI's identity on every request, then calls `fetch`. */
export function fetchWithClientHeaders(fetch: Fetch, identity: ClientIdentity = CURRENT): Fetch {
  const wrapped = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // Headers given in `init` replace a Request's own: start from them when present, so a Request
    // passed alone keeps its headers and only `init.headers` changes, every other option as is.
    const base = init?.headers ?? (input instanceof Request ? input.headers : undefined)
    return fetch(input, { ...init, headers: withClientHeaders(base, identity) })
  }
  // Bun's Fetch carries `preconnect`: keep it callable on the wrapper.
  const preconnect = (fetch as { preconnect?: unknown }).preconnect
  return Object.assign(wrapped, { preconnect, [INSTALLED]: true }) as unknown as Fetch
}

/**
 * Wrap the process's global Fetch once, before any module captures it: the SDK, the sign-in, the
 * update check, Studio and the git helper all reach servers through it.
 */
export function installClientHeaders(target: { fetch: Fetch } = globalThis): void {
  if ((target.fetch as Fetch & { [INSTALLED]?: true })[INSTALLED]) return
  target.fetch = fetchWithClientHeaders(target.fetch)
}
