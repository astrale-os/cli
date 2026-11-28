import type { ClassRef } from '@astrale-os/sdk/schema'

import { call, ResponseError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { K } from '@astrale-os/sdk/schema'

import type { InvitationInfo } from '../../admin/instance/model'
import type { ConnectionContext } from '../../connection'
import type { ConnectionOptions } from '../../connection/target'

import { withClientSession } from '../../connection'
import { acceptExecutionReceipt, type ExecutionReceipt } from '../../connection/execution'
import { AstraleError } from '../../errors'
import { inviteOwnedInstance } from '../admin/instances'

/**
 * An invitation into an Instance goes through that Instance's own Shell, as the Instance's
 * directory screen does it: `User.create` finds or creates the account of the email, the caller
 * gives it its Shell profile (an `extends_with` Edge to `workspace.<profile>`), then
 * `Invitation.send` records the invitation and has Admin email it. Shell admits each step for the
 * holders of `user.writer` (the `workspace.admin` profile); the Kernel admits the profile grant for
 * the Role's granters, `workspace.admin` too. The Instance's creator holds that profile through
 * their owner activation.
 */
const SHELL_ORIGIN = 'shell.astrale.ai'

function shellClass(name: string): ClassRef {
  return Object.freeze({ origin: SHELL_ORIGIN, kind: 'class', name }) as ClassRef
}

export const SHELL_USER_CREATE = Path.staticMethod(Path.project(shellClass('User')), 'create')
export const SHELL_INVITATION_SEND = Path.staticMethod(
  Path.project(shellClass('Invitation')),
  'send',
)

/** The Shell profiles an invitation grants: `member` opens the OS, `admin` administers it. */
export const INVITATION_PROFILES = ['member', 'admin'] as const
export type InvitationProfile = (typeof INVITATION_PROFILES)[number]

/** The Shell profile Role `workspace.<profile>`, a Shell Core Node. */
export function profileRole(profile: InvitationProfile) {
  return Object.freeze({
    origin: SHELL_ORIGIN,
    kind: 'core',
    name: `workspace.${profile}`,
  } as const)
}

/** Shell's `personName`: a displayed name of 1 to 100 characters. */
const MAXIMUM_NAME_LENGTH = 100
/** Kernel refusals: the credential is not accepted (2002), or a Policy denies the call (2004). */
const AUTH_INVALID = 2002
const ACCESS_DENIED = 2004
/** Bounds the read of the account's Roles: an account holds a handful. */
const MAXIMUM_ROLE_PAGES = 10
const ROLE_PAGE_SIZE = 100
/** The Kernel refuses an input outside its Function's contract with this reason. */
const FUNCTION_INPUT_INVALID = 'FUNCTION_INPUT_INVALID'
/** The Kernel serves no such callable (3002): the Shell predates the method. */
const CALLABLE_NOT_FOUND = 3002
/** The Kernel could not reach the Shell workflow endpoint (`BACKEND_UNAVAILABLE`, 5001). */
const BACKEND_UNAVAILABLE = 5001
const WORKFLOW_ENDPOINT_UNAVAILABLE = 'WORKFLOW_ENDPOINT_UNAVAILABLE'

/** `Invitation.send`'s `expiresInDays` bounds, the ones WorkOS admits; the Shell applies 7 when absent. */
export const MINIMUM_EXPIRES_IN_DAYS = 1
export const MAXIMUM_EXPIRES_IN_DAYS = 30

/** Read `--expires-in-days`: a whole number of days within the bounds `Invitation.send` admits. */
export function parseExpiresInDays(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  const value = /^[1-9][0-9]*$/u.test(raw) ? Number(raw) : Number.NaN
  if (
    !Number.isSafeInteger(value) ||
    value < MINIMUM_EXPIRES_IN_DAYS ||
    value > MAXIMUM_EXPIRES_IN_DAYS
  ) {
    throw new AstraleError(
      'INVALID_FLAG',
      `Invalid --expires-in-days value "${raw}": expected a whole number of days from ${MINIMUM_EXPIRES_IN_DAYS} to ${MAXIMUM_EXPIRES_IN_DAYS}.`,
    )
  }
  return value
}

export interface InstanceInvitationRequest {
  readonly email: string
  readonly profile: InvitationProfile
  /** The account's displayed name when it is created; the email by default. */
  readonly name?: string
  /** How long the invitation waits for the first sign-in; sent only when given (the Shell's 7 otherwise). */
  readonly expiresInDays?: number
}

export interface InstanceInvitation {
  readonly instance: string
  readonly email: string
  /** The Shell account invited, `@<NodeId>`. */
  readonly user: string
  /** Whether `User.create` created the account, rather than finding the one holding the email. */
  readonly created: boolean
  readonly profile: InvitationProfile
  /** Whether this command gave the profile; false when the account already held it. */
  readonly granted: boolean
  /** The lifetime asked with `--expires-in-days`; absent when the Shell applies its default. */
  readonly expiresInDays?: number
  /** `pending` while the run waits for the first sign-in; `accepted` when no link was needed. */
  readonly status: string
  /** The durable `Invitation.send` run, absent when it answered at once. */
  readonly execution?: ExecutionReceipt
}

type ShellContext = Pick<ConnectionContext, 'session' | 'target' | 'credentialPrincipal'>
type CallerContext = Pick<ConnectionContext, 'graph'>

/** The three steps of an invitation, on the Instance's Shell (`shell`) and graph (`caller`). */
export async function inviteThroughShell(
  shell: ShellContext,
  caller: CallerContext,
  request: InstanceInvitationRequest,
): Promise<InstanceInvitation> {
  return refusingWithoutInviteAuthority(async () => {
    const role = await caller.graph.get(profileRole(request.profile))
    if (role === null) throw new ShellCannotInvite(`it has no workspace.${request.profile} profile`)
    const created = acceptCreatedUser(
      await creatingUser(() =>
        shell.session.call(
          call(SHELL_USER_CREATE, {
            email: request.email,
            name: displayName(request),
          }),
        ),
      ),
    )
    const granted = await grantProfile(caller, created.user, role)
    const result = await sendingInvitation(request, () =>
      shell.session.dispatch(
        call(SHELL_INVITATION_SEND, {
          user: created.user,
          ...(request.expiresInDays === undefined ? {} : { expiresInDays: request.expiresInDays }),
        }),
      ),
    )
    const base = {
      instance: shell.target.slug ?? shell.target.url,
      email: request.email,
      user: created.user,
      created: created.created,
      profile: request.profile,
      granted,
      ...(request.expiresInDays === undefined ? {} : { expiresInDays: request.expiresInDays }),
    }
    if (result.kind === 'execution') {
      return Object.freeze({
        ...base,
        status: 'pending',
        execution: acceptExecutionReceipt({
          kind: 'astrale.execution',
          version: 2,
          id: result.execution,
          kernel: shell.target.kernelIssuer,
          origin: SHELL_ORIGIN,
          principal: shell.credentialPrincipal(),
        }),
      })
    }
    if (result.kind === 'value')
      return Object.freeze({ ...base, status: invitationStatus(result.value) })
    throw new TypeError('Shell Invitation.send answered neither a value nor an Execution.')
  })
}

/**
 * The Instance's Shell is older than the invitation path: it has no profile Role (before shell#444,
 * 6 Nov) or its `User.create` does not take this input (before shell#507, 21 Nov). Thrown before any
 * write, so the invitation can go through Admin's `Instance.inviteUser` instead.
 */
export class ShellCannotInvite extends Error {
  constructor(readonly why: string) {
    super(`This Instance's Shell cannot invite: ${why}.`)
    this.name = 'ShellCannotInvite'
  }
}

/** `User.create` writes nothing when the Kernel refuses it, so an older Shell's refusal is a clean fallback. */
async function creatingUser<Value>(create: () => Promise<Value>): Promise<Value> {
  try {
    return await create()
  } catch (cause) {
    if (cause instanceof ResponseError && cause.code === CALLABLE_NOT_FOUND) {
      throw new ShellCannotInvite('it has no User.create')
    }
    if (cause instanceof ResponseError && refusesOlderUserCreate(cause)) {
      throw new ShellCannotInvite('its User.create takes another input')
    }
    throw cause
  }
}

/** An input refusal that is not about the email or name the caller gave. */
function refusesOlderUserCreate(error: ResponseError): boolean {
  if (error.reason?.code !== FUNCTION_INPUT_INVALID) return false
  const issues = (error.reason.details as { readonly issues?: unknown } | undefined)?.issues
  if (!Array.isArray(issues)) return true
  return !issues.some((issue) => {
    const path = (issue as { readonly path?: unknown } | null)?.path
    return path === '/email' || path === '/name'
  })
}

/** Give the account its profile unless it already holds it: the Kernel refuses an existing Edge. */
type ProfileRole = NonNullable<Awaited<ReturnType<CallerContext['graph']['get']>>>

async function grantProfile(
  caller: CallerContext,
  user: string,
  role: ProfileRole,
): Promise<boolean> {
  const roles = await caller.graph.neighbors(Path.parse(user), K.classes.extends_with.ref, {
    direction: 'outgoing',
    page: { size: ROLE_PAGE_SIZE },
  })
  const held = await roles.collect({ maximumPages: MAXIMUM_ROLE_PAGES })
  if (held.nodes.some((node) => node.id === role.id)) return false
  await caller.graph.mutate({
    operations: [
      {
        op: 'edge.create',
        class: K.classes.extends_with.key,
        source: Path.parse(user),
        target: role.id,
        props: {},
      },
    ],
  })
  return true
}

function displayName(request: InstanceInvitationRequest): string {
  const name = (request.name ?? request.email).trim()
  return name.length <= MAXIMUM_NAME_LENGTH ? name : name.slice(0, MAXIMUM_NAME_LENGTH)
}

function acceptCreatedUser(output: unknown): { readonly user: string; readonly created: boolean } {
  const record = output as { readonly user?: unknown; readonly created?: unknown } | null
  if (
    record === null ||
    typeof record !== 'object' ||
    typeof record.user !== 'string' ||
    typeof record.created !== 'boolean'
  ) {
    throw new TypeError('Shell User.create answered an unexpected value.')
  }
  const user = Path.parse(record.user)
  if (user.ast.anchor.kind !== 'id' || user.ast.steps.length !== 0) {
    throw new TypeError('Shell User.create answered an account that is not an exact Node.')
  }
  return { user: user.raw, created: record.created }
}

function invitationStatus(output: unknown): string {
  const status = (output as { readonly status?: unknown } | null)?.status
  if (typeof status !== 'string') throw new TypeError('Shell Invitation.send answered no status.')
  return status
}

/**
 * `Invitation.send` runs once the account exists and holds its profile, so a failure here says what
 * already happened. A Shell older than `expiresInDays` has a strict input that refuses the field: the
 * CLI says so rather than dropping the lifetime the caller asked for.
 */
async function sendingInvitation<Value>(
  request: InstanceInvitationRequest,
  send: () => Promise<Value>,
): Promise<Value> {
  try {
    return await send()
  } catch (cause) {
    if (!(cause instanceof ResponseError)) throw cause
    if (request.expiresInDays !== undefined && refusesExpiresInDays(cause)) {
      throw new AstraleError(
        'EXPIRES_IN_DAYS_UNSUPPORTED',
        "This Instance's Shell does not support --expires-in-days yet; retry without it.",
        'The account and its profile are in place: the same command without --expires-in-days sends the invitation with the default 7 days.',
        { cause },
      )
    }
    if (
      cause.code === BACKEND_UNAVAILABLE ||
      cause.reason?.code === WORKFLOW_ENDPOINT_UNAVAILABLE
    ) {
      throw new AstraleError(
        'INVITATION_SEND_UNAVAILABLE',
        `The account of ${request.email} is ready in the Instance, but its Shell could not start the invitation.`,
        'Run the same command again: it keeps the account and its profile and finishes the invitation.',
        { cause },
      )
    }
    throw cause
  }
}

function refusesExpiresInDays(error: ResponseError): boolean {
  if (error.reason?.code !== FUNCTION_INPUT_INVALID) return false
  const issues = (error.reason.details as { readonly issues?: unknown } | undefined)?.issues
  return (
    Array.isArray(issues) &&
    issues.some(
      (issue) =>
        typeof issue === 'object' &&
        issue !== null &&
        (issue as { readonly path?: unknown }).path === '/expiresInDays',
    )
  )
}

/** A Kernel refusal of the caller's authority becomes what the caller can do about it. */
async function refusingWithoutInviteAuthority<Value>(work: () => Promise<Value>): Promise<Value> {
  try {
    return await work()
  } catch (cause) {
    if (cause instanceof ResponseError && cause.code === ACCESS_DENIED) {
      throw new AstraleError(
        'INVITATION_NOT_ALLOWED',
        'You need an account allowed to invite in this Instance (the Shell workspace.admin profile).',
        "Ask the Instance's creator or one of its administrators to invite this person, or to make you an administrator.",
        { cause },
      )
    }
    if (cause instanceof ResponseError && cause.code === AUTH_INVALID) {
      throw new AstraleError(
        'INSTANCE_ACCOUNT_MISSING',
        'This Instance does not accept your sign-in: you have no account in it yet.',
        "Ask the Instance's creator or one of its administrators to invite you first.",
        { cause },
      )
    }
    throw cause
  }
}

/** An invitation sent through Admin because the Instance's Shell is too old to send it. */
export interface AdminFallbackInvitation {
  readonly via: 'admin'
  /** Why the Shell could not invite. */
  readonly reason: string
  readonly expiresInDays?: number
  readonly invitation: InvitationInfo
}

export type InstanceInvitationOutcome =
  | (InstanceInvitation & { readonly via: 'shell' })
  | AdminFallbackInvitation

type AdminInvite = typeof inviteOwnedInstance

/**
 * Invite one email into the Instance `instance` names (a bookmark or one of your instances' slugs),
 * as the selected identity. Shell methods run with the credential their Domain is exchanged for;
 * the profile grant is a graph write made as the caller itself, as `astrale mutate` makes it.
 *
 * An Instance whose Shell predates this path is invited through Admin's deprecated
 * `Instance.inviteUser`, which grants member access whatever the Shell. It needs the caller to manage
 * the Instance in Admin, and cannot give the admin profile.
 */
export async function inviteToInstance(
  options: ConnectionOptions,
  instance: string,
  request: InstanceInvitationRequest,
  connect: typeof withClientSession = withClientSession,
  adminInvite: AdminInvite = inviteOwnedInstance,
): Promise<InstanceInvitationOutcome> {
  const target: ConnectionOptions = { ...withoutTarget(options), instance }
  try {
    const invitation = await connect(
      target,
      (shell) =>
        connect(target, (caller) => inviteThroughShell(shell, caller, request), {
          principal: 'caller',
        }),
      { principal: 'callable', path: SHELL_INVITATION_SEND },
    )
    return Object.freeze({ ...invitation, via: 'shell' as const })
  } catch (cause) {
    if (!(cause instanceof ShellCannotInvite)) throw cause
    if (request.profile !== 'member') {
      throw new AstraleError(
        'SHELL_UPGRADE_REQUIRED',
        `${cause.message} Admin can only invite it as a member.`,
        'Invite without --profile admin, or upgrade the Shell installed on the Instance first.',
        { cause },
      )
    }
    const invitation = await adminInvite(
      withoutTarget(options),
      instance,
      request.email,
      request.expiresInDays,
    )
    return Object.freeze({
      via: 'admin' as const,
      reason: cause.why,
      ...(request.expiresInDays === undefined ? {} : { expiresInDays: request.expiresInDays }),
      invitation,
    })
  }
}

function withoutTarget(options: ConnectionOptions): ConnectionOptions {
  const { url: _url, instance: _instance, ...rest } = options
  return rest
}
