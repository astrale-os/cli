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
import { createFactCache } from '../reads/fact-cache'
import { withDeadline } from '../reads/limits'

/** A local key that signs as an instance's issuer: root, once the instance publishes it. */
interface RootKey {
  name: string
  subject: string
}

/**
 * A proof stands this long, then is served while one check in the background replaces it: a
 * listing of the instances waits on a check only the first time.
 */
const PROOF_FRESH_MS = 60_000

/** A proof, and when it was asked. */
interface Proof {
  access: RootAccess
  at: number
}

/** One proof per issuer and set of local root keys; what it is asked of is in its key. */
const proofs = createFactCache<Proof>(
  { freshMs: PROOF_FRESH_MS, keeps: () => true, bound: 64 },
  async (key) => {
    const { url, issuer, keys } = JSON.parse(key) as {
      url: string
      issuer: string
      keys: RootKey[]
    }
    const at = Date.now()
    return { access: await prove(url, issuer, keys), at }
  },
)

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

/**
 * Root access to each instance, by its issuer: proven against its published keys, then kept. Past
 * `deadlineMs`, a proof still running answers "not checked yet" and lands for the next reader.
 */
export async function rootAccessOf(
  instances: readonly { url: string; issuer: string | null }[],
  deadlineMs?: number,
): Promise<Map<string, RootAccess>> {
  const keys = await rootKeysOf()
  const answers = await Promise.all(
    instances.map(async ({ url, issuer }): Promise<[string, RootAccess] | undefined> => {
      if (!issuer) return undefined
      const held = keys.get(issuer) ?? []
      if (held.length === 0) return [issuer, { status: 'none' }]
      const proof = proofs
        .read(JSON.stringify({ url, issuer, keys: held }))
        .then((answer) => answer.access)
      if (deadlineMs === undefined) return [issuer, await proof]
      const late = (): RootAccess => ({
        status: 'unproven',
        identity: held[0]!.name,
        reason: 'The instance did not answer in time: its root key is not checked yet.',
      })
      return [issuer, await withDeadline(proof, deadlineMs, late)]
    }),
  )
  return new Map(answers.filter((answer) => answer !== undefined))
}

/**
 * Root access to one instance for acting as its root: never a stale proof. A proof older than
 * `PROOF_FRESH_MS` is asked again and waited for, so a key the instance stopped publishing stops
 * Live within a minute, whatever was proven before.
 */
export async function currentRootOf(target: { url: string; issuer: string }): Promise<RootAccess> {
  const held = (await rootKeysOf()).get(target.issuer) ?? []
  if (held.length === 0) return { status: 'none' }
  const key = JSON.stringify({ url: target.url, issuer: target.issuer, keys: held })
  const proof = await proofs.read(key)
  if (Date.now() - proof.at < PROOF_FRESH_MS) return proof.access
  return (await proofs.read(key, { fresh: true })).access
}
