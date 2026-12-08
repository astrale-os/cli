/**
 * Test support: a sealed `DomainRelease`, as a published deployment serves it. The e2e registry
 * adapter serves these, and the release readers' tests read them.
 */
import {
  BUNDLE_MEDIA_TYPE,
  seal,
  type DomainRelease,
  type HttpRoute,
  type RoleBinding,
  type ScopeBinding,
} from '@astrale-os/sdk/release'
import { createHash } from 'node:crypto'

const REVISION = `sha256:${'5'.repeat(64)}`

function digestOf(bytes: Uint8Array): `sha256:${string}` {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

/**
 * The `DomainRelease` v4 of `origin` the deployment at `url` serves for the Schema
 * bundle `bundle` and the build `build`, binding each of `callables` to the deployment's invoke
 * endpoint and each of `views` (`<origin>:view.<name>`) at `/ui/<name>`, with `routes`, and asking
 * `scopes` and binding `roles`.
 */
export function sealedRelease(parts: {
  readonly origin: string
  readonly url: string
  readonly bundle?: Uint8Array
  readonly build?: `sha256:${string}`
  readonly callables?: readonly string[]
  readonly views?: readonly string[]
  readonly routes?: readonly HttpRoute[]
  readonly scopes?: readonly ScopeBinding[]
  readonly roles?: readonly RoleBinding[]
}): DomainRelease {
  const { origin } = parts
  const url = new URL(parts.url).origin
  const bytes = parts.bundle ?? new TextEncoder().encode(JSON.stringify({ bundle: url }))
  const bundle = digestOf(bytes)
  return seal({
    format: 'astrale.domain.release',
    version: 4,
    origin,
    identity: { issuer: url, subject: origin },
    build: { digest: parts.build ?? digestOf(new TextEncoder().encode(`build:${url}`)) },
    schema: {
      revision: REVISION,
      bundle: {
        href: `${url}/.well-known/astrale/bundle/${bundle.slice('sha256:'.length)}.json`,
        ref: { digest: bundle, mediaType: BUNDLE_MEDIA_TYPE, size: bytes.length },
      },
    },
    requirements: {
      capabilities: {
        ...(parts.roles ? { roles: parts.roles } : {}),
        ...(parts.scopes ? { scopes: parts.scopes } : {}),
      },
    },
    bindings: {
      callables: (parts.callables ?? []).map((callable) => ({
        callable,
        endpoint: { http: `${url}/.well-known/astrale/invoke` },
      })),
      views: (parts.views ?? []).map((view) => ({
        view,
        href: `${url}/ui/${view.slice(view.lastIndexOf('.') + 1)}`,
        handshake: 'shell',
      })),
    },
    routes: parts.routes ?? [],
  } as never)
}
