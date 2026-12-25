import type { Fetch } from '@astrale-os/sdk/client'

import { issuer } from '@astrale-os/sdk/auth'
import { ClientSession } from '@astrale-os/sdk/client/session'

import { createClientSessionOptions } from '../../connection/session'

const KERNEL = issuer.accept('https://kernel.example')
const DOMAIN = 'https://jobs.example/invoke'
const SERVED = `sha256:${'2'.padStart(64, '0')}`

/** How an address answers one send. */
export type WireAnswer =
  | { readonly value: unknown }
  | {
      readonly error: {
        readonly code: number
        readonly message: string
        readonly data?: { readonly code: string; readonly details: object }
      }
      /** The hop that answered declares that it dispatched nothing of the request. */
      readonly undispatched?: true
      /** Another value of the field that declares it. */
      readonly declaration?: string
    }

/** A refusal for now, as a hop gives it itself or as a Function passes on the one it met. */
export function refusedForNow(code: string, undispatched?: true, retryAfterMs = 10): WireAnswer {
  return {
    error: { code: 5001, message: 'Retry later.', data: { code, details: { retryAfterMs } } },
    ...(undispatched === undefined ? {} : { undispatched }),
  }
}

/**
 * A CLI Session to a Kernel that redirects every call to a Domain on its own server, over a scripted
 * wire. `domain` answers each send its address receives, counted from 1; `kernel` answers in place of
 * the redirect the sends for which it returns an answer. To leave no room for another send, let the
 * refusal ask for more than the time of the call, never shorten that time: a loaded machine can need
 * all of it for the first send.
 */
export function routedDomain(input: {
  readonly domain: (send: number) => WireAnswer
  readonly kernel?: (send: number) => WireAnswer | undefined
  readonly timeoutMs?: number
}) {
  const sends = { kernel: 0, domain: 0 }
  const fetch: Fetch = async (url, init) => {
    const { requestId, call } = JSON.parse(String(init?.body)) as {
      requestId: number
      call: { target: string | { callable: string } }
    }
    const invocation = { source: KERNEL, id: crypto.randomUUID() }
    const toDomain = String(url) === DOMAIN
    const send = ++sends[toDomain ? 'domain' : 'kernel']
    const answer = toDomain ? input.domain(send) : input.kernel?.(send)
    if (answer === undefined) {
      const declaration = typeof call.target === 'string' ? undefined : call.target.callable
      const served = { id: 'function-1', version: SERVED, ...(declaration ? { declaration } : {}) }
      const via = { kind: 'via', function: served, issuer: KERNEL }
      const route = { endpoint: { http: DOMAIN }, via }
      return reply({ kind: 'redirect', requestId, invocation, redirect: { route } })
    }
    return 'value' in answer
      ? reply({ requestId, invocation, result: answer.value })
      : reply(
          { requestId, invocation, error: answer.error },
          answer.declaration ?? (answer.undispatched ? '?1' : undefined),
        )
  }
  const session = new ClientSession(
    createClientSessionOptions(
      { url: `${KERNEL}/invoke`, kernelIssuer: KERNEL },
      fetch,
      undefined,
      input.timeoutMs ?? 5_000,
      { read: () => undefined, write: () => undefined },
    ),
  )
  return { session, sends }
}

function reply(body: object, declaration?: string): Response {
  return new Response(JSON.stringify(body), {
    status: 'error' in body ? 503 : 200,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/vnd.astrale+json',
      ...(declaration === undefined ? {} : { 'x-astrale-undispatched': declaration }),
    },
  })
}
