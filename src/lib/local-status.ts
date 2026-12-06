import { decodeJwt } from 'jose'

import type { AstraleConfig } from './config'

import { readIdentities, type IdentityProfile, type IdentityStore } from '../identity/index'
import { resolveAdminTargetFromStore } from './admin/target'
import { DEFAULT_CONFIG, readConfig } from './config'
import { isSessionExpired, readIdpSession, type IdpSession } from './idp/provider'
import { readInstances, type InstanceStore } from './instance/bookmarks'

type LocalInstanceStatus = {
  active: string
  url: string
  issuer: string | null
  defaultIdentity: string | null
} | null

type LocalAdminStatus =
  | {
      name: string
      url: string
      issuer: string
      source: string
      configured: boolean
    }
  | {
      error: string
    }

type LocalIdentityStatus = {
  name: string
  subject: string
  source: 'key' | 'idp'
  idp: string | null
  /** Present when the identity's IdP asserted its account's email or name. */
  profile?: IdentityProfile
  session: {
    cached: boolean
    requiresLogin?: boolean
    hasRefreshToken?: boolean
  } | null
} | null

type LocalStatus = {
  admin: LocalAdminStatus
  instance: LocalInstanceStatus
  identity: LocalIdentityStatus
}

type JwtExpiration = {
  expiresAt: string
  expired: boolean
}

export async function readLocalStatus(): Promise<LocalStatus> {
  const [instances, identities, config] = await Promise.all([
    readInstances(),
    readIdentities(),
    readConfig(),
  ])
  return buildLocalStatus(instances, identities, async (name) => readIdpSession(name), config)
}

export async function buildLocalStatus(
  instances: InstanceStore,
  identities: IdentityStore,
  readSession: (identityName: string) => Promise<IdpSession | null>,
  config: AstraleConfig = DEFAULT_CONFIG,
): Promise<LocalStatus> {
  const activeEntry = instances.active ? instances.instances[instances.active] : undefined
  const instance = instances.active
    ? {
        active: instances.active,
        url: activeEntry?.url ?? '',
        issuer: activeEntry?.issuer ?? null,
        defaultIdentity: activeEntry?.defaultIdentity ?? null,
      }
    : null

  const identityEntry = identities.identities[identities.default]
  const admin = buildAdminStatus(config, instances)
  if (!identityEntry) {
    return { admin, instance, identity: null }
  }

  const source = identityEntry.source ?? 'key'
  const session =
    source === 'idp'
      ? await readSession(identities.default)
          .then((value) => {
            if (!value) return { cached: false }
            const expiresAt = value.expires_at ?? expClaimToIso(value.claims?.exp)
            const hasRefreshToken = !!value.refresh_token
            return {
              cached: true,
              requiresLogin:
                !hasRefreshToken &&
                isSessionExpired({ expires_at: expiresAt, access_token: value.access_token }),
              hasRefreshToken,
            }
          })
          .catch(() => ({ cached: false }))
      : null

  return {
    admin,
    instance,
    identity: {
      name: identities.default,
      subject: identityEntry.subject,
      source,
      idp: identityEntry.idp ?? null,
      profile: identityEntry.profile,
      session,
    },
  }
}

function buildAdminStatus(config: AstraleConfig, instances: InstanceStore): LocalAdminStatus {
  try {
    const target = resolveAdminTargetFromStore({}, config, instances)
    return {
      name: target.name,
      url: target.url,
      issuer: target.kernelIssuer,
      source: target.source,
      configured: target.configured,
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

function expClaimToIso(value: unknown): string | undefined {
  if (typeof value !== 'number') return undefined
  return new Date(value * 1000).toISOString()
}

export function decodeJwtExpiration(token: string, nowMs = Date.now()): JwtExpiration | null {
  try {
    const payload = decodeJwt(token)
    if (typeof payload.exp !== 'number') return null
    const expiresMs = payload.exp * 1000
    return {
      expiresAt: new Date(expiresMs).toISOString(),
      expired: expiresMs <= nowMs,
    }
  } catch {
    return null
  }
}
