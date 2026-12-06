import { readFile } from 'node:fs/promises'
import { z } from 'zod'

import type { FileLockOptions } from './files'

import { AstraleError } from '../errors'
import { atomicWrite, withFileLock } from './files'
import { paths } from './paths'

export const IDENTITY_STORE_VERSION = 1 as const

type IdentityStateErrorCode =
  | 'IDENTITY_STATE_INVALID'
  | 'IDENTITY_STATE_VERSION_UNSUPPORTED'
  | 'IDENTITY_STATE_UNREADABLE'

/** The identity registry file cannot be admitted; it stays untouched for the person to repair. */
export class IdentityStateError extends AstraleError {
  declare readonly code: IdentityStateErrorCode
  readonly path: string

  constructor(code: IdentityStateErrorCode, path: string, message: string, cause?: unknown) {
    super(code, message, undefined, { cause })
    this.name = 'IdentityStateError'
    this.path = path
  }
}

export interface IdentityStoreOptions {
  readonly path?: string
  readonly now?: () => Date
  readonly lock?: FileLockOptions
}

interface IdentityUpdate<Value> {
  readonly next: IdentityStore
  readonly value: Value
}

const RegistrationSchema = z
  .object({
    iss: z.string(),
    sub: z.string(),
    registeredAt: z.string(),
  })
  .strict()

/**
 * One V1 entry. Every released CLI reads entries strictly, so a new member would make it refuse
 * the whole file: the profile is kept in `claims`, which they admit as any record and carry through
 * every rewrite but a new sign-in (that one replaces it with the claims of its own token).
 */
const IdentityEntrySchema = z
  .object({
    subject: z.string(),
    createdAt: z.string(),
    source: z.enum(['key', 'idp']).optional(),
    mode: z.enum(['local', 'remote']).optional(),
    kid: z.string().optional(),
    idp: z.string().optional(),
    issuer: z.string().url().optional(),
    audience: z.string().optional(),
    /** The IdP's claims about the account, read as its {@link IdentityProfile}. */
    claims: z.record(z.string(), z.unknown()).optional(),
    registrations: z.record(z.string(), RegistrationSchema).optional(),
  })
  .strict()

const IdentityFileV1Schema = z
  .object({
    version: z.literal(IDENTITY_STORE_VERSION),
    default: z.string(),
    identities: z.record(z.string(), IdentityEntrySchema),
  })
  .strict()

type IdentityEntry = z.infer<typeof IdentityEntrySchema>

/**
 * What the IdP asserts about the account behind an IdP identity: its email address and the name of
 * the person who holds it. A key identity has none, and a member the IdP did not assert is absent.
 */
export type IdentityProfile = {
  readonly email?: string
  readonly name?: string
}

export type Registration = z.infer<typeof RegistrationSchema>
export type Identity = Omit<IdentityEntry, 'claims'> & { profile?: IdentityProfile }
export type IdentityMode = NonNullable<Identity['mode']>
export interface IdentityStore {
  default: string
  identities: Record<string, Identity>
}

export async function readIdentityStore(
  options: IdentityStoreOptions = {},
): Promise<IdentityStore> {
  const path = options.path ?? paths.identities
  let raw: string
  try {
    raw = await readFile(path, 'utf-8')
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return { default: '', identities: {} }
    throw new IdentityStateError(
      'IDENTITY_STATE_UNREADABLE',
      path,
      `Could not read identity state at ${path}`,
      error,
    )
  }

  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch (error) {
    throw invalidState(path, error)
  }
  const version =
    typeof input === 'object' && input !== null && Object.hasOwn(input, 'version')
      ? (input as { readonly version: unknown }).version
      : undefined
  if (version === undefined) {
    throw new IdentityStateError(
      'IDENTITY_STATE_VERSION_UNSUPPORTED',
      path,
      `Identity state at ${path} has no supported version. Rename this file to preserve it, then run astrale auth login or astrale identity create. Keep the keys directory unchanged.`,
    )
  }
  if (typeof version !== 'number' || !Number.isInteger(version)) throw invalidState(path)
  if (version !== IDENTITY_STORE_VERSION) {
    throw new IdentityStateError(
      'IDENTITY_STATE_VERSION_UNSUPPORTED',
      path,
      `Identity state at ${path} uses unsupported version ${version}`,
    )
  }
  try {
    return decodeV1(IdentityFileV1Schema.parse(input))
  } catch (error) {
    throw invalidState(path, error)
  }
}

export async function updateIdentityStore<Value>(
  transition: (current: IdentityStore) => IdentityUpdate<Value> | Promise<IdentityUpdate<Value>>,
  options: IdentityStoreOptions = {},
): Promise<Value> {
  const path = options.path ?? paths.identities
  return withFileLock(
    `${path}.lock`,
    async () => {
      const update = await transition(await readIdentityStore(options))
      await atomicWrite(path, encodeV1(update.next))
      return update.value
    },
    options.lock,
  )
}

/**
 * The V1 bytes for a registry written before the format label, or undefined when `raw` is not one
 * this release can convert. Those registries held the V1 fields without `version`.
 */
export function upgradeUnversionedIdentityState(raw: string): string | undefined {
  const input: unknown = JSON.parse(raw)
  if (typeof input !== 'object' || input === null || Object.hasOwn(input, 'version')) return
  const parsed = IdentityFileV1Schema.safeParse({ version: IDENTITY_STORE_VERSION, ...input })
  if (!parsed.success) return
  return encodeV1(decodeV1(parsed.data))
}

/**
 * The profile one set of IdP claims asserts: the OIDC standard claims `email` and `name` (or
 * `given_name` and `family_name`), or the `first_name` and `last_name` that WorkOS puts in its user
 * profile and in tokens. A blank value asserts nothing.
 */
export function profileFromClaims(claims: unknown): IdentityProfile | undefined {
  if (typeof claims !== 'object' || claims === null) return undefined
  const text = (key: string): string | undefined => {
    const value = Object.hasOwn(claims, key) ? (claims as Record<string, unknown>)[key] : undefined
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
  }
  const fullName = (...parts: (string | undefined)[]) =>
    parts.filter(Boolean).join(' ') || undefined
  return assertedProfile({
    email: text('email'),
    name:
      text('name') ??
      fullName(text('given_name'), text('family_name')) ??
      fullName(text('first_name'), text('last_name')),
  })
}

/** Each member from the first of `profiles` that asserts it. */
export function mergeProfiles(
  ...profiles: readonly (IdentityProfile | undefined)[]
): IdentityProfile | undefined {
  return assertedProfile({
    email: profiles.find((each) => each?.email !== undefined)?.email,
    name: profiles.find((each) => each?.name !== undefined)?.name,
  })
}

/** The asserted members of `candidate`, or undefined when it asserts none. */
function assertedProfile(candidate: IdentityProfile): IdentityProfile | undefined {
  const { email, name } = candidate
  if (email === undefined && name === undefined) return undefined
  return { ...(email === undefined ? {} : { email }), ...(name === undefined ? {} : { name }) }
}

function decodeV1(file: z.infer<typeof IdentityFileV1Schema>): IdentityStore {
  return { default: file.default, identities: mapIdentities(file.identities, decodeIdentity) }
}

function encodeV1(store: IdentityStore): string {
  const file = {
    version: IDENTITY_STORE_VERSION,
    default: store.default,
    identities: mapIdentities(store.identities, encodeIdentity),
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

function decodeIdentity({ claims, ...identity }: IdentityEntry): Identity {
  const profile = profileFromClaims(claims)
  return profile === undefined ? identity : { ...identity, profile }
}

function encodeIdentity({ profile, ...identity }: Identity): IdentityEntry {
  return profile === undefined ? identity : { ...identity, claims: { ...profile } }
}

function mapIdentities<From, To>(
  identities: Readonly<Record<string, From>>,
  map: (identity: From) => To,
): Record<string, To> {
  return Object.fromEntries(Object.entries(identities).map(([name, each]) => [name, map(each)]))
}

function invalidState(path: string, cause?: unknown): IdentityStateError {
  return new IdentityStateError(
    'IDENTITY_STATE_INVALID',
    path,
    `Identity state at ${path} is malformed`,
    cause,
  )
}
