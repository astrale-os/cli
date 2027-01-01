import type { IssuerId } from '@astrale-os/sdk/auth'

import { issuer } from '@astrale-os/sdk/auth'

import type { AdminTargetCommandOpts } from '../lib/admin/target'
import type { AstraleConfig } from '../lib/config'
import type { InstanceStore } from '../lib/instance/bookmarks'
import type { ManagedInstance, ResolvedInstanceTarget } from '../lib/instance/target'

import { normalizeInstanceKernelUrl } from '../lib/instance/bookmarks'
import { resolveInstanceTarget } from '../lib/instance/target'

export interface ConnectionOptions {
  readonly url?: string
  readonly instance?: string
  readonly timeout?: string
  readonly as?: string
  /** Act as the Instance's root; `as` then names the person who asks Admin for it. */
  readonly root?: boolean
  readonly creds?: string
  readonly anonymous?: boolean
  readonly ci?: boolean
}

export interface AdminConnectionOptions extends ConnectionOptions {
  readonly fleet?: string
  readonly admin?: string
  readonly adminUrl?: string
  readonly domainIssuer?: string
}

/** The Admin kernel a command runs on: a bookmark, a URL with its Admin Domain issuer, or neither (the configured Admin target). */
export type AdminTargetSelection = Pick<
  AdminConnectionOptions,
  'admin' | 'adminUrl' | 'domainIssuer'
>

export interface ConnectionTarget {
  readonly url: string
  readonly kernelIssuer: IssuerId
  /** Exact Domain issuer the selected identity is exchanged at. */
  readonly domainIssuer?: IssuerId
  readonly slug?: string
  readonly defaultIdentity?: string
  readonly caFile?: string
}

interface TargetDependencies {
  readonly instances?: InstanceStore
  readonly managed?: (slug: string) => Promise<ManagedInstance>
  /** The Kernel behind a --url that is not its own address. */
  readonly kernelBehind?: (address: string) => Promise<string | undefined>
}

/**
 * The flags that select the same Instance and identity, for a command that follows this one. An
 * explicit credential is never printed: its flag names a placeholder the caller supplies again.
 */
export function targetFlags(
  opts: Pick<ConnectionOptions, 'url' | 'instance' | 'as' | 'root' | 'creds' | 'anonymous'>,
): readonly string[] {
  return [
    ...(opts.url === undefined ? [] : ['--url', opts.url]),
    ...(opts.instance === undefined ? [] : ['-i', opts.instance]),
    ...(opts.as === undefined ? [] : ['--as', opts.as]),
    ...(opts.root === true ? ['--root'] : []),
    ...(opts.creds === undefined ? [] : ['--creds', '<credential>']),
    ...(opts.anonymous === true ? ['--anonymous'] : []),
  ]
}

/** Stable local identity-registration key for the exact selected source Kernel. */
export function registrationKeyForTarget(target: ConnectionTarget): string {
  return target.kernelIssuer
}

/** Resolve the existing URL / instance / active precedence into one exact source Kernel. */
export async function resolveConnectionTarget(
  options: ConnectionOptions,
  config: AstraleConfig,
  dependencies: TargetDependencies = {},
): Promise<ConnectionTarget> {
  const request =
    options.url !== undefined && options.instance === undefined
      ? ({ source: 'url', url: options.url } as const)
      : options.instance !== undefined
        ? ({ source: 'name', name: options.instance } as const)
        : ({ source: 'active' } as const)
  const resolved = await resolveInstanceTarget(request, {
    config,
    ...(dependencies.instances === undefined ? {} : { instances: dependencies.instances }),
    admin: {},
    ...(dependencies.managed === undefined ? {} : { managed: dependencies.managed }),
    ...(dependencies.kernelBehind === undefined ? {} : { kernelBehind: dependencies.kernelBehind }),
  })
  return connectionTarget(
    resolved,
    options.url === undefined || options.instance === undefined
      ? undefined
      : normalizeInstanceKernelUrl(options.url),
  )
}

/** Resolve the configured Admin Domain target without entering managed-instance discovery. */
export async function resolveAdminConnectionTarget(
  options: AdminConnectionOptions,
  config: AstraleConfig,
  instances?: InstanceStore,
): Promise<ConnectionTarget> {
  const resolved = await resolveInstanceTarget(
    { source: 'admin' },
    {
      config,
      admin: adminLookupOptions(options),
      ...(instances === undefined ? {} : { instances }),
    },
  )
  return connectionTarget(resolved)
}

function adminLookupOptions(options: AdminConnectionOptions): AdminTargetCommandOpts {
  return {
    ...(options.admin === undefined ? {} : { admin: options.admin }),
    ...(options.adminUrl === undefined ? {} : { adminUrl: options.adminUrl }),
    ...(options.domainIssuer === undefined ? {} : { domainIssuer: options.domainIssuer }),
    ...(options.instance === undefined ? {} : { instance: options.instance }),
    ...(options.url === undefined ? {} : { url: options.url }),
  }
}

/**
 * The options of an Admin session that a command opens beside its own target, such as reading the
 * Admin registry for the instance that -i/--url select. The session keeps the Admin selection
 * (--admin, --admin-url, --domain-issuer), the caller's identity (--as, else the default) and the
 * session settings (--timeout, --ci). It drops the command's own target (-i/--url) and how that
 * target is authenticated (--root, --creds, --anonymous), so the target's raw credential never
 * reaches Admin and the caller is never read as Public, or as root, there.
 */
export function adminSessionOptions(options: AdminConnectionOptions): AdminConnectionOptions {
  return Object.freeze({
    ...(options.admin === undefined ? {} : { admin: options.admin }),
    ...(options.adminUrl === undefined ? {} : { adminUrl: options.adminUrl }),
    ...(options.domainIssuer === undefined ? {} : { domainIssuer: options.domainIssuer }),
    ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
    ...(options.as === undefined ? {} : { as: options.as }),
    ...(options.ci === undefined ? {} : { ci: options.ci }),
  })
}

function connectionTarget(
  resolved: ResolvedInstanceTarget,
  urlOverride?: string,
): ConnectionTarget {
  return Object.freeze({
    url: urlOverride ?? resolved.url,
    kernelIssuer: issuer.accept(resolved.kernelIssuer),
    ...(resolved.domainIssuer === undefined
      ? {}
      : { domainIssuer: issuer.accept(resolved.domainIssuer) }),
    ...(resolved.name === undefined ? {} : { slug: resolved.name }),
    ...(resolved.defaultIdentity === undefined
      ? {}
      : { defaultIdentity: resolved.defaultIdentity }),
    ...(resolved.caFile === undefined ? {} : { caFile: resolved.caFile }),
  })
}
