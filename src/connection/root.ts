import { credential, type IssuerId } from '@astrale-os/sdk/auth'
import { ResponseError } from '@astrale-os/sdk/client'

import type { InstanceRootToken } from '../admin/instance'
import type { InstanceOwnership, KernelLocation } from '../lib/admin/ownership'
import type { rememberedInstance } from '../lib/admin/root-token'
import type { resolveCredential } from './auth'

import { AstraleError } from '../errors'
import { kernelKey, notOwnerError } from '../lib/admin/ownership'
import {
  credentialLifetimeCovers,
  remainingCredentialLifetimeSeconds,
} from '../lib/credential-lifetime'
import { adminSessionOptions, type AdminConnectionOptions, type ConnectionTarget } from './target'

/**
 * How a `--root` session is named where a command records who sent a request. No local identity can
 * hold this name: it has a space.
 */
export const ROOT_LABEL = 'root (--root)'

/** How long Admin issues a root token for, and how much less a fresh one may have left here. */
const ROOT_TOKEN_SECONDS = 300
const CLOCK_TOLERANCE_SECONDS = 30

/** The account `--root` asks Admin with, the calls made as it, and what an earlier command read. */
export interface RootAccessDependencies {
  readonly account: (admin: AdminConnectionOptions, bookmarked?: string) => Promise<string>
  readonly ownership: (
    admin: AdminConnectionOptions,
    kernel: KernelLocation,
  ) => Promise<InstanceOwnership>
  readonly rootToken: (
    admin: AdminConnectionOptions,
    kernel: IssuerId,
    instance: () => Promise<string>,
  ) => Promise<InstanceRootToken>
  readonly remembered: typeof rememberedInstance
}

// Loaded on use: these Admin calls open sessions of their own, through the module that opens this one.
const ADMIN: RootAccessDependencies = Object.freeze<RootAccessDependencies>({
  account: async (admin, bookmarked) =>
    (await import('../lib/admin/root-token')).rootAccount(admin, bookmarked),
  ownership: async (admin, kernel) =>
    (await import('../lib/admin/instances')).resolveInstanceOwnership(admin, kernel),
  rootToken: async (admin, kernel, instance) =>
    (await import('../lib/admin/root-token')).retrieveInstanceRootToken(admin, kernel, instance),
  remembered: async (admin, kernel) =>
    (await import('../lib/admin/root-token')).rememberedInstance(admin, kernel),
})

interface RootAccess {
  /** The account Admin is asked with, chosen once. */
  account?: string
  /** The Admin Instance, looked up once; Admin checks the person's rights again at each token. */
  instance?: string
  held?: InstanceRootToken
  pending?: Promise<InstanceRootToken>
}

/** One root access per Kernel and person, for the life of this process and nowhere else. */
const ACCESSES = new Map<string, RootAccess>()

/**
 * The source credential of `--root`: the Instance's root token, which Admin issues for at most 300
 * seconds to the person `--as` names, else to the one the Instance's bookmark names, else to the
 * account a command without `--as` uses on Admin.
 * It stays in this process's memory and is asked again once it no longer covers the next request.
 */
export function rootCredential(
  target: ConnectionTarget,
  options: AdminConnectionOptions,
  dependencies: RootAccessDependencies = ADMIN,
  accesses: Map<string, RootAccess> = ACCESSES,
): typeof resolveCredential {
  const admin = adminSessionOptions(options)
  const key = JSON.stringify([target.kernelIssuer, admin, target.defaultIdentity])
  const access = accesses.get(key) ?? {}
  accesses.set(key, access)

  /**
   * Ask for the token first, and look the Instance up in Admin only when that takes its id and no
   * earlier command left it, or when Admin refuses: the lookup then says why, or finds the Instance
   * that serves this Kernel now.
   */
  const obtain = async (asking: AdminConnectionOptions & { readonly as: string }) => {
    let remembered: Awaited<ReturnType<typeof rememberedInstance>> | undefined
    const lookUp = async () => {
      access.instance = await ownedInstance(target, asking, dependencies)
      await remembered?.keep(access.instance)
      return access.instance
    }
    const request = async () => {
      const token = await dependencies.rootToken(asking, target.kernelIssuer, async () => {
        if (access.instance !== undefined) return access.instance
        remembered ??= await dependencies.remembered(asking, target.kernelIssuer)
        return remembered.id ?? lookUp()
      })
      requireRootOf(token, target.kernelIssuer)
      return token
    }
    try {
      return await request()
    } catch (refusal) {
      if (access.instance !== undefined || !answeredByAdmin(refusal)) throw refusal
      const tried = remembered?.id
      if (tried !== undefined) await remembered!.keep(undefined)
      const current = await lookUp().catch((cause: unknown) => {
        throw cause instanceof AstraleError && cause.code === 'INSTANCE_NOT_OWNED' ? cause : refusal
      })
      if (tried === undefined || tried === current) throw refusal
      return request()
    }
  }

  const ask = async (): Promise<InstanceRootToken> => {
    try {
      connectAhead(target)
      access.account ??= await dependencies.account(admin, target.defaultIdentity)
      access.held = await obtain(Object.freeze({ ...admin, as: access.account }))
      return access.held
    } catch (cause) {
      access.held = undefined
      throw rootAccessFailure(cause, target, access.account)
    }
  }

  return async ({ minimumRemainingSeconds = 1 }) => {
    const covers = ({ expiresAt }: InstanceRootToken) =>
      credentialLifetimeCovers(expiresAt, minimumRemainingSeconds)
    if (access.held !== undefined && covers(access.held)) return access.held.token
    access.pending ??= ask().finally(() => {
      access.pending = undefined
    })
    const token = await access.pending
    if (covers(token)) return token.token
    throw lifetimeInsufficient(token, minimumRemainingSeconds, options.timeout)
  }
}

/** Open the connection the request will need while Admin answers. Nothing is sent on it. */
function connectAhead({ kernelIssuer, caFile }: ConnectionTarget): void {
  if (caFile === undefined) globalThis.fetch.preconnect?.(new URL(kernelIssuer).origin)
}

/** Whether Admin itself refused, or answered a token not used: a lost request explains nothing. */
function answeredByAdmin(failure: unknown): boolean {
  return (
    failure instanceof ResponseError ||
    (failure instanceof AstraleError &&
      (failure.code === 'ROOT_TOKEN_INVALID' ||
        (failure.code === 'ROOT_ACCESS_REFUSED' && failure.details !== undefined)))
  )
}

/** A fresh token that does not cover the request: this machine's clock, or too long a request. */
function lifetimeInsufficient(
  { expiresAt }: InstanceRootToken,
  asked: number,
  timeout: string | undefined,
): AstraleError {
  const code = 'CREDENTIAL_LIFETIME_INSUFFICIENT'
  const left = remainingCredentialLifetimeSeconds(expiresAt)
  const issued = ROOT_TOKEN_SECONDS - CLOCK_TOLERANCE_SECONDS
  if (left < issued && asked <= issued) {
    return new AstraleError(
      code,
      `Admin just issued root access for ${ROOT_TOKEN_SECONDS} seconds, but by this machine's clock it has ${left} left.`,
      "This machine's clock is probably ahead: check it, then retry.",
    )
  }
  // What the request needs beyond its --timeout stays the same with a shorter one.
  const fits = Math.min(left, issued) - asked + Math.ceil(Number(timeout ?? 0) / 1_000)
  return new AstraleError(
    code,
    `Root access is issued for a few minutes and cannot cover the ${asked} seconds this command asks for.`,
    timeout !== undefined && fits > 0
      ? `Keep --timeout at ${fits * 1_000} or less and repeat the command: \`astrale execution result --wait\` can be repeated until the work ends.`
      : 'Use a shorter --timeout (or token lifetime); `astrale execution result --wait` can be repeated until the work ends.',
  )
}

async function ownedInstance(
  target: ConnectionTarget,
  admin: AdminConnectionOptions & { readonly as: string },
  dependencies: RootAccessDependencies,
): Promise<string> {
  const ownership = await dependencies.ownership(admin, {
    url: target.url,
    issuer: target.kernelIssuer,
  })
  if (ownership.status === 'owned') return ownership.instance
  const local =
    ownership.status === 'not-managed'
      ? ' On a local Kernel, --as selects its own root identity instead.'
      : ''
  throw notOwnerError(
    ownership,
    `--root needs the account that owns the instance; Admin was asked as ${admin.as}. ${CHOOSE_ACCOUNT}${local}`,
  )
}

const CHOOSE_ACCOUNT =
  '--as <identity> names the account to ask Admin with (`astrale identity list`).'

/**
 * Refuse a token that is not the root of exactly the Kernel this session reaches, before it is
 * presented anywhere. Only the Kernel proves its signature; this proves where it may be sent.
 */
function requireRootOf(token: InstanceRootToken, kernelIssuer: IssuerId): void {
  const expected = kernelKey(kernelIssuer)
  const sameKernel = (value: unknown) =>
    typeof value === 'string' && expected !== undefined && kernelKey(value) === expected
  let inspected: ReturnType<typeof credential.inspect> | undefined
  try {
    inspected = credential.inspect(token.token)
  } catch {
    // An unreadable token names no Kernel.
  }
  if (
    inspected === undefined ||
    !sameKernel(token.issuer) ||
    !sameKernel(inspected.iss) ||
    !sameKernel(inspected.aud)
  ) {
    throw new AstraleError(
      'ROOT_TOKEN_INVALID',
      `Admin answered with a root token that is not for ${kernelIssuer}; it was not used.`,
      'This request was not sent to the instance. Check the instance and the Admin target, then retry.',
    )
  }
  if (inspected.claims.exp !== token.expiresAt || !credentialLifetimeCovers(token.expiresAt, 1)) {
    throw new AstraleError(
      'ROOT_TOKEN_INVALID',
      'Admin answered with a root token that is expired or misstates its expiry; it was not used.',
      "This request was not sent to the instance. Check this machine's clock, then retry.",
    )
  }
}

/**
 * A failure met in Admin, told apart from one of the instance: left as it is, a refusal by Admin
 * reads as the instance refusing its own root.
 */
function rootAccessFailure(
  cause: unknown,
  target: ConnectionTarget,
  account: string | undefined,
): AstraleError {
  if (cause instanceof AstraleError) return cause
  const message = cause instanceof Error ? cause.message : String(cause)
  return new AstraleError(
    'ROOT_ACCESS_REFUSED',
    `Admin did not give root access to ${target.url}: ${message}`,
    `This request was not sent to the instance. Root access needs the account that owns it${account === undefined ? '' : `; Admin was asked as ${account}`}. ${CHOOSE_ACCOUNT}`,
    { cause },
  )
}
