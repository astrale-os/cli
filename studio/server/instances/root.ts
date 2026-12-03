/**
 * Whether the user holds an instance's root identity, proven rather than guessed by its name.
 *
 * A root identity is the instance's own signing key: `astrale instance root import` installs it as
 * a local key-backed identity whose issuer is the instance's issuer. An identity registered with
 * an instance (`identity register`) has an issuer of its own instead. That is the local fact; the
 * proof is the instance's published keys: its JWKS must still publish that identity's key, as the
 * CLI checks on import. A key the instance no longer publishes (the instance was recreated, its
 * key rotated) is not root, whatever its name.
 */

import { calculateJwkThumbprint } from 'jose'

import type { RootAccess } from '../../shared/contracts/workspace'

import { readIdentities } from '../../../src/identity'
import { checkIssuerReachability } from '../../../src/lib/meta'

/** A local key that signs as an instance's issuer: root, once the instance publishes it. */
interface RootKey {
  name: string
  subject: string
}

/** How long a proof is kept: a proven key for long, a failed check for a little. */
const PROVEN_MS = 10 * 60_000
const FAILED_MS = 60_000

const proofs = new Map<string, { at: number; access: RootAccess }>()

/** The local identities that hold `issuer`'s signing key, by the identity store. */
async function rootKeysOf(): Promise<Map<string, RootKey[]>> {
  const store = await readIdentities().catch(() => undefined)
  const byIssuer = new Map<string, RootKey[]>()
  for (const [name, identity] of Object.entries(store?.identities ?? {})) {
    const { source, issuer, subject } = identity as {
      source?: string
      issuer?: string
      subject?: string
    }
    if (source !== 'key' || !issuer || !subject) continue
    byIssuer.set(issuer, [...(byIssuer.get(issuer) ?? []), { name, subject }])
  }
  return byIssuer
}

async function prove(url: string, issuer: string, keys: readonly RootKey[]): Promise<RootAccess> {
  const [first] = keys
  if (!first) return { status: 'none' }
  try {
    const published = await checkIssuerReachability(url, issuer)
    const subjects = new Set(
      await Promise.all(
        published.keys.map((key) => calculateJwkThumbprint(key, 'sha256').catch(() => '')),
      ),
    )
    const held = keys.find((key) => subjects.has(key.subject))
    if (held) return { status: 'proven', identity: held.name }
    return {
      status: 'unproven',
      identity: first.name,
      reason: 'The instance no longer publishes this root key.',
    }
  } catch {
    return {
      status: 'unproven',
      identity: first.name,
      reason: 'The instance did not answer: its root key cannot be checked.',
    }
  }
}

/** Root access to each instance, by its issuer: proven against its published keys, then kept. */
export async function rootAccessOf(
  instances: readonly { url: string; issuer: string | null }[],
): Promise<Map<string, RootAccess>> {
  const keys = await rootKeysOf()
  const now = Date.now()
  const answers = await Promise.all(
    instances.map(async ({ url, issuer }): Promise<[string, RootAccess] | undefined> => {
      if (!issuer) return undefined
      const held = keys.get(issuer) ?? []
      if (held.length === 0) return [issuer, { status: 'none' }]
      const cacheKey = `${issuer}\n${held.map((key) => key.subject).join(',')}`
      const kept = proofs.get(cacheKey)
      const fresh =
        kept && now - kept.at < (kept.access.status === 'proven' ? PROVEN_MS : FAILED_MS)
      if (fresh) return [issuer, kept.access]
      const access = await prove(url, issuer, held)
      proofs.set(cacheKey, { at: Date.now(), access })
      return [issuer, access]
    }),
  )
  return new Map(answers.filter((answer) => answer !== undefined))
}
