import { describe, expect, test } from 'bun:test'
import { createServer, type IncomingHttpHeaders } from 'node:http'

import pkg from '../../../package.json' with { type: 'json' }
import {
  clientUserAgent,
  fetchWithClientHeaders,
  installClientHeaders,
  withClientHeaders,
} from '../client-headers'

const IDENTITY = { version: '1.2.3', platform: 'linux', arch: 'x64' }

function recordingFetch() {
  const seen: { input: RequestInfo | URL; init?: RequestInit }[] = []
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ input, init })
    return new Response('ok')
  }
  return { seen, fetch: fetch as typeof globalThis.fetch }
}

describe('client headers', () => {
  test('name the CLI and its exact version', () => {
    const headers = withClientHeaders(undefined, IDENTITY)
    expect(headers.get('astrale-client')).toBe('astrale-cli/1.2.3')
    expect(headers.get('user-agent')).toBe('astrale-cli/1.2.3 (linux; x64)')
  })

  test('default to the version of this package', () => {
    expect(withClientHeaders(undefined).get('astrale-client')).toBe(`astrale-cli/${pkg.version}`)
    expect(clientUserAgent()).toStartWith(`astrale-cli/${pkg.version} (`)
  })

  test("keep the caller's headers and User-Agent, but always set Astrale-Client", () => {
    const given = { authorization: 'Bearer t', 'user-agent': 'browser/1', 'astrale-client': 'x' }
    const headers = withClientHeaders(given, IDENTITY)
    expect(headers.get('authorization')).toBe('Bearer t')
    expect(headers.get('user-agent')).toBe('browser/1')
    expect(headers.get('astrale-client')).toBe('astrale-cli/1.2.3')
    expect(given['astrale-client']).toBe('x')
  })

  test('are added to a URL request and keep every other option', async () => {
    const { seen, fetch } = recordingFetch()
    const signal = new AbortController().signal
    await fetchWithClientHeaders(fetch, IDENTITY)('https://k.example/x', {
      method: 'POST',
      body: 'b',
      signal,
      headers: [['content-type', 'text/plain']],
    })
    const init = seen[0]!.init!
    expect(init.method).toBe('POST')
    expect(init.body).toBe('b')
    expect(init.signal).toBe(signal)
    const headers = new Headers(init.headers)
    expect(headers.get('content-type')).toBe('text/plain')
    expect(headers.get('astrale-client')).toBe('astrale-cli/1.2.3')
  })

  test("are added to a Request passed alone, without losing the Request's headers", async () => {
    const { seen, fetch } = recordingFetch()
    const request = new Request('https://k.example/x', { headers: { authorization: 'Bearer t' } })
    await fetchWithClientHeaders(fetch, IDENTITY)(request)
    expect(seen[0]!.input).toBe(request)
    const headers = new Headers(seen[0]!.init!.headers)
    expect(headers.get('authorization')).toBe('Bearer t')
    expect(headers.get('astrale-client')).toBe('astrale-cli/1.2.3')
  })

  test('are installed once on the global Fetch, which keeps preconnect', async () => {
    const { seen, fetch } = recordingFetch()
    const preconnect = () => undefined
    const target = { fetch: Object.assign(fetch, { preconnect }) }
    installClientHeaders(target)
    const installed = target.fetch
    installClientHeaders(target)
    expect(target.fetch).toBe(installed)
    expect((target.fetch as unknown as { preconnect: unknown }).preconnect).toBe(preconnect)
    await target.fetch('https://k.example/x')
    expect(seen).toHaveLength(1)
    expect(new Headers(seen[0]!.init!.headers).get('astrale-client')).toStartWith('astrale-cli/')
  })

  test('reach the server through the real Fetch', async () => {
    let received: IncomingHttpHeaders | undefined
    const server = createServer((request, response) => {
      received = request.headers
      response.end('ok')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as { port: number }
      const fetch = fetchWithClientHeaders(globalThis.fetch, IDENTITY)
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok')
      expect(received?.['astrale-client']).toBe('astrale-cli/1.2.3')
      expect(received?.['user-agent']).toBe('astrale-cli/1.2.3 (linux; x64)')
    } finally {
      server.close()
    }
  })
})
