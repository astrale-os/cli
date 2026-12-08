/**
 * A Domain's release, read as Studio's `ReleaseFacts`: which of its own callables it binds to code,
 * which of its Views it serves and where, its HTTP routes, the scopes it asks of the instance, and
 * the Roles it binds.
 *
 * A Publication's release is the `release.json` its deployment serves, read and admitted by the
 * CLI exactly as Admin reads it when it publishes (`publishedRelease`): only the release whose
 * digest the Publication names is read. An installed Domain's bindings and requested capabilities
 * are what the instance recorded of its release; its routes are only in the `release.json` its
 * deployment serves, which an instance names for a release pin alone.
 */

import {
  type DeclaredCapabilities,
  type DomainRelease,
  type HttpRoute,
  isLegacyCapabilities,
  type RoleBinding as DeclaredRole,
  type ScopeBinding,
} from '@astrale-os/sdk/release'

import type {
  ReleaseFacts,
  ReleaseScope,
  RoleBinding,
  RoleHolder,
} from '../../shared/contracts/release'

import { type DeploymentReader, publishedRelease } from '../../../src/admin/registry/deployment'
import { RegistryError } from '../../../src/admin/registry/model'
import { errorMessage } from '../../shared/error-message'

/** What a release binds and asks, as a release document and an instance's record both hold it. */
export interface ReleaseRecord {
  bindings: Pick<DomainRelease['bindings'], 'callables' | 'views'>
  capabilities: DeclaredCapabilities
  routes?: readonly HttpRoute[]
}

/** The release `origin` declares, keyed as Studio keys its callables. */
export function releaseFactsOf(origin: string, record: ReleaseRecord): ReleaseFacts {
  const implemented = record.bindings.callables.flatMap(({ callable }) => {
    const key = callableKeyOf(origin, callable)
    return key.includes(':') ? [] : [key]
  })
  const views = record.bindings.views.flatMap(({ view, href }) => {
    const own = `${origin}:view.`
    return view.startsWith(own) ? [{ name: view.slice(own.length), href }] : []
  })
  return {
    implemented: [...new Set(implemented)].sort(),
    views: views.sort((left, right) => left.name.localeCompare(right.name)),
    ...(record.routes
      ? {
          routes: record.routes.map((route) => ({
            name: route.name,
            method: route.method,
            href: route.href,
            callable: callableKeyOf(origin, route.callable),
          })),
        }
      : {}),
    scopes: scopesOf(origin, record.capabilities),
    roles: rolesOf(record.capabilities),
  }
}

/** The Roles a release binds, in the order it declares them; none in the shape before Roles. */
function rolesOf(capabilities: DeclaredCapabilities): RoleBinding[] {
  if (isLegacyCapabilities(capabilities)) return []
  return (capabilities.roles ?? []).map((binding: DeclaredRole) => ({
    role: { origin: binding.role.origin, name: binding.role.name },
    members: (binding.members ?? []).map(holderOf),
    granters: (binding.granters ?? []).map(holderOf),
  }))
}

function holderOf(holder: NonNullable<DeclaredRole['members']>[number]): RoleHolder {
  return holder.kind === 'domain'
    ? { kind: 'domain' }
    : { kind: 'node', origin: holder.origin, name: holder.name }
}

/**
 * A callable's key as Studio keys it: `Class.method` or the function's name for the Domain's own,
 * `<origin>:class.<Class>.<method>` or `<origin>:function.<name>` for another Domain's.
 */
export function callableKeyOf(origin: string, key: string): string {
  const colon = key.indexOf(':')
  const of = key.slice(0, colon)
  const local = key.slice(colon + 1)
  const method = /^class\.([^.]+)\.method\.(.+)$/.exec(local)
  if (of === origin) {
    if (method) return `${method[1]}.${method[2]}`
    return local.startsWith('function.') ? local.slice('function.'.length) : local
  }
  return method ? `${of}:class.${method[1]}.${method[2]}` : key
}

/** The scopes the Domain asks for itself, in either shape a release declares them. */
function scopesOf(origin: string, capabilities: DeclaredCapabilities): ReleaseScope[] {
  if (isLegacyCapabilities(capabilities)) {
    return [
      ...(capabilities.functions ?? []).map((callable): ReleaseScope => ({
        kind: 'call',
        callable: callableKeyOf(origin, callable),
      })),
      ...(capabilities.classes ?? []).map((entry): ReleaseScope => ({
        kind: 'class',
        class: { origin: entry.class.origin, name: entry.class.name },
        operations: [...entry.operations],
      })),
    ]
  }
  return (capabilities.scopes ?? []).map((scope: ScopeBinding): ReleaseScope =>
    typeof scope.on === 'string'
      ? { kind: 'call', callable: callableKeyOf(origin, scope.on) }
      : {
          kind: 'class',
          class: { origin: scope.on.origin, name: scope.on.name },
          operations: [...scope.operations],
        },
  )
}

/**
 * The release a deployment serves at `url`, admitted only when its digest is `releaseDigest`; or
 * why not: `retry` when the deployment could not answer now, `none` when it answered no such
 * release, which it never will since a deployment is immutable.
 */
export async function readRelease(
  reader: DeploymentReader,
  place: { url: string; releaseDigest: string },
): Promise<{ release: DomainRelease } | { failed: 'retry' | 'none'; message: string }> {
  try {
    return { release: await publishedRelease(reader, place) }
  } catch (error) {
    const message = errorMessage(error)
    const retryable = error instanceof RegistryError && error.details?.retryable === true
    return { failed: retryable ? 'retry' : 'none', message }
  }
}
