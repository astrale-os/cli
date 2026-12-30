import {
  AstraleError,
  DefaultIdentityError,
  IdentityExistsError,
  IdentityNotFoundError,
} from '../errors'
import { persistKeypair, removeKeypair, type SigningAlgorithm } from '../keys/index'
import { deleteIdpSession } from '../lib/idp/provider'
import { validateName } from '../lib/validation'
import {
  mergeProfiles,
  readIdentityStore,
  updateIdentityStore,
  type Identity,
  type IdentityMode,
  type IdentityProfile,
  type IdentityStore,
  type Registration,
  ExchangeCredentialCache,
  SESSION_ROUTE_STORE,
} from '../state/index'

export type { Identity, IdentityProfile, IdentityStore, Registration } from '../state/index'

export async function readIdentities(): Promise<IdentityStore> {
  return readIdentityStore()
}

/** The identity `store` holds under `name`; an Object.prototype member name is an ordinary name. */
export function findIdentity(store: IdentityStore, name: string): Identity | undefined {
  return Object.hasOwn(store.identities, name) ? store.identities[name] : undefined
}

/** The identity `store` holds under `name`, or the one refusal every command gives an unknown name. */
export function identityIn(store: IdentityStore, name: string): Identity {
  const identity = findIdentity(store, name)
  if (!identity) throw new IdentityNotFoundError(name)
  return identity
}

export async function createIdentity(
  name: string,
  options: {
    readonly subject?: string
    readonly mode?: IdentityMode
    readonly issuer?: string
    readonly kid?: string
    readonly algorithm?: SigningAlgorithm
  } = {},
): Promise<Identity> {
  validateName(name, 'Identity')
  return updateIdentityStore(async (store) => {
    if (findIdentity(store, name)) throw new IdentityExistsError(name)

    const subject = options.subject ?? name
    const generated = await persistKeypair(subject, {
      kid: options.kid,
      ...(options.algorithm === undefined ? {} : { algorithm: options.algorithm }),
    })
    const identity: Identity = {
      subject,
      createdAt: new Date().toISOString(),
      source: 'key',
      mode: options.mode ?? 'local',
      kid: generated.kid,
      issuer: options.issuer,
    }
    const hasDefault = store.default !== '' && findIdentity(store, store.default) !== undefined
    return {
      next: {
        default: hasDefault ? store.default : name,
        identities: { ...store.identities, [name]: identity },
      },
      value: identity,
    }
  })
}

export async function deleteIdentity(name: string): Promise<void> {
  await updateIdentityStore(async (store) => {
    const entry = identityIn(store, name)
    if (store.default === name) {
      throw new AstraleError(
        'IDENTITY_IS_DEFAULT',
        `Cannot delete the default identity "${name}".`,
        'Switch default first with: astrale identity use <other>',
      )
    }
    if (entry.source === 'idp') await deleteIdpSession(name)
    else if (!hasAnotherKeyIdentity(store, name, entry.subject)) await removeKeypair(entry.subject)

    const { [name]: _, ...identities } = store.identities
    return { next: { ...store, identities }, value: undefined }
  })
  await new ExchangeCredentialCache().clear()
  SESSION_ROUTE_STORE.clear()
}

function hasAnotherKeyIdentity(store: IdentityStore, name: string, subject: string): boolean {
  return Object.entries(store.identities).some(
    ([candidateName, candidate]) =>
      candidateName !== name && candidate.source !== 'idp' && candidate.subject === subject,
  )
}

export async function setDefault(name: string): Promise<void> {
  await updateIdentityStore((store) => {
    identityIn(store, name)
    return { next: { ...store, default: name }, value: undefined }
  })
}

export async function getDefault(): Promise<Identity & { readonly name: string }> {
  const store = await readIdentities()
  const identity = store.default === '' ? undefined : findIdentity(store, store.default)
  if (!identity) {
    throw new DefaultIdentityError(
      Object.keys(store.identities).length === 0
        ? 'none'
        : store.default === ''
          ? 'undefaulted'
          : { gone: store.default },
    )
  }
  return { ...identity, name: store.default }
}

export async function getIdentity(name: string): Promise<Identity> {
  return identityIn(await readIdentities(), name)
}

/**
 * The name of the identity `nameOrEmail` designates. An `@` is never part of a name: it designates
 * the signed-in account with that email, refused when several names hold it.
 */
export async function resolveIdentityName(nameOrEmail: string): Promise<string> {
  if (!nameOrEmail.includes('@')) return nameOrEmail
  const email = nameOrEmail.trim().toLowerCase()
  const names = Object.entries((await readIdentities()).identities)
    .filter(([, identity]) => identity.profile?.email?.toLowerCase() === email)
    .map(([name]) => name)
  if (names.length > 1) {
    throw new AstraleError(
      'IDENTITY_AMBIGUOUS',
      `Several identities hold ${nameOrEmail}: ${names.join(', ')}.`,
      'Name one of them.',
    )
  }
  const [name] = names
  if (name === undefined) throw new IdentityNotFoundError(nameOrEmail)
  return name
}

/** Whether `identity` holds the account `(issuer, subject)`. */
export function holdsAccount(
  identity: Identity | undefined,
  account: { readonly issuer: string; readonly subject: string },
): boolean {
  return identity?.issuer === account.issuer && identity.subject === account.subject
}

/**
 * Record a sign-in as the IdP identity `name`, with the profile that sign-in asserted. A name that
 * holds another account is refused unless `replace`. Without `use`, a new name becomes the default
 * and a name already here leaves the default as it is: signing in again never changes who the next
 * command runs as.
 */
export async function upsertIdpIdentity(
  name: string,
  options: {
    readonly subject: string
    readonly idp: string
    readonly issuer: string
    readonly audience?: string
    readonly profile?: IdentityProfile
    readonly use?: boolean
    readonly replace?: boolean
  },
): Promise<Identity> {
  validateName(name, 'Identity')
  validateName(options.idp, 'IdP')
  return updateIdentityStore((store) => {
    const existing = findIdentity(store, name)
    if (existing && existing.source !== 'idp')
      throw new IdentityExistsError(name, { source: 'key' })
    const sameAccount = holdsAccount(existing, options)
    if (existing && !sameAccount && options.replace !== true) {
      const signedIn = options.profile?.email ?? options.subject
      throw new AstraleError(
        'IDENTITY_ACCOUNT_CONFLICT',
        `${signedIn} signed in, but "${name}" holds ${existing.profile?.email ?? existing.subject}. Nothing was saved.`,
        'Sign in with the account it holds, pass another --name, or --replace to give it this account.',
      )
    }
    const hasDefault = findIdentity(store, store.default) !== undefined
    const use = options.use ?? !(existing && hasDefault)
    const identity: Identity = {
      subject: options.subject,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      source: 'idp',
      mode: 'remote',
      idp: options.idp,
      issuer: options.issuer,
      audience: options.audience,
      // Signing in to the account again keeps what this sign-in did not assert, as a refresh does.
      profile: mergeProfiles(options.profile, sameAccount ? existing?.profile : undefined),
      registrations: sameAccount ? existing?.registrations : undefined,
    }
    return {
      next: {
        default: use ? name : store.default,
        identities: { ...store.identities, [name]: identity },
      },
      value: identity,
    }
  })
}

/**
 * Fold the profile an IdP asserted when it refreshed a session of `account` into the identity
 * `name`, while that name still holds the account. A member the IdP did not assert this time keeps
 * its recorded value. The registry is rewritten only when the profile changes.
 */
export async function refreshIdentityProfile(
  name: string,
  account: { readonly issuer: string; readonly subject: string },
  asserted: IdentityProfile,
): Promise<void> {
  const refreshed = (store: IdentityStore) => {
    const identity = findIdentity(store, name)
    if (
      identity?.source !== 'idp' ||
      identity.issuer !== account.issuer ||
      identity.subject !== account.subject
    )
      return undefined
    const profile = mergeProfiles(asserted, identity.profile)
    return sameProfile(profile, identity.profile) ? undefined : { ...identity, profile }
  }
  // Most refreshes assert the profile already recorded: they never take the registry lock.
  if (refreshed(await readIdentityStore()) === undefined) return
  await updateIdentityStore((store) => {
    const identity = refreshed(store)
    return {
      next: identity ? { ...store, identities: { ...store.identities, [name]: identity } } : store,
      value: undefined,
    }
  })
}

function sameProfile(a: IdentityProfile | undefined, b: IdentityProfile | undefined): boolean {
  return a?.email === b?.email && a?.name === b?.name
}

export async function setRegistration(
  name: string,
  kernelIssuer: string,
  registration: Registration,
): Promise<void> {
  await updateIdentityStore((store) => {
    const entry = identityIn(store, name)
    const identity: Identity = {
      ...entry,
      registrations: { ...entry.registrations, [kernelIssuer]: registration },
    }
    return {
      next: { ...store, identities: { ...store.identities, [name]: identity } },
      value: undefined,
    }
  })
}

export async function setIdentityMode(name: string, mode: IdentityMode): Promise<void> {
  await updateIdentityStore((store) => {
    const entry = identityIn(store, name)
    const identity: Identity = { ...entry, mode }
    return {
      next: { ...store, identities: { ...store.identities, [name]: identity } },
      value: undefined,
    }
  })
}
