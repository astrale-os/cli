import type { ClassRef } from '@astrale-os/sdk/schema'

import { call, ResponseError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { K } from '@astrale-os/sdk/schema'

import type { ConnectionContext } from '../../connection'
import type { ConnectionOptions } from '../../connection/target'

import { withClientSession } from '../../connection'
import { acceptExecutionReceipt, type ExecutionReceipt } from '../../connection/execution'
import { AstraleError } from '../../errors'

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

export interface InstanceInvitationRequest {
  readonly email: string
  readonly profile: InvitationProfile
  /** The account's displayed name when it is created; the email by default. */
  readonly name?: string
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
    const created = acceptCreatedUser(
      await shell.session.call(
        call(SHELL_USER_CREATE, {
          email: request.email,
          name: displayName(request),
        }),
      ),
    )
    const granted = await grantProfile(caller, created.user, request.profile)
    const result = await shell.session.dispatch(call(SHELL_INVITATION_SEND, { user: created.user }))
    const base = {
      instance: shell.target.slug ?? shell.target.url,
      email: request.email,
      user: created.user,
      created: created.created,
      profile: request.profile,
      granted,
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

/** Give the account its profile unless it already holds it: the Kernel refuses an existing Edge. */
async function grantProfile(
  caller: CallerContext,
  user: string,
  profile: InvitationProfile,
): Promise<boolean> {
  const role = await caller.graph.get(profileRole(profile))
  if (role === null) {
    throw new AstraleError(
      'PROFILE_ROLE_NOT_FOUND',
      `This Instance's Shell has no workspace.${profile} profile.`,
      'Upgrade the Shell installed on the Instance, then invite again.',
    )
  }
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

/**
 * Invite one email into the Instance `instance` names (a bookmark or one of your instances' slugs),
 * as the selected identity. Shell methods run with the credential their Domain is exchanged for;
 * the profile grant is a graph write made as the caller itself, as `astrale mutate` makes it.
 */
export function inviteToInstance(
  options: ConnectionOptions,
  instance: string,
  request: InstanceInvitationRequest,
  connect: typeof withClientSession = withClientSession,
): Promise<InstanceInvitation> {
  const target: ConnectionOptions = { ...withoutTarget(options), instance }
  return connect(
    target,
    (shell) =>
      connect(target, (caller) => inviteThroughShell(shell, caller, request), {
        principal: 'caller',
      }),
    { principal: 'callable', path: SHELL_INVITATION_SEND },
  )
}

function withoutTarget(options: ConnectionOptions): ConnectionOptions {
  const { url: _url, instance: _instance, ...rest } = options
  return rest
}
