import type { ClassRef } from '@astrale-os/sdk/schema'

import { call, ResponseError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { K } from '@astrale-os/sdk/schema'

import type { InvitationInfo } from '../../admin/instance/model'
import type { ConnectionContext } from '../../connection'
import type { ConnectionOptions } from '../../connection/target'

import { withClientSession } from '../../connection'
import { EffectFailure } from '../../connection/effect'
import { acceptExecutionReceipt, type ExecutionReceipt } from '../../connection/execution'
import {
  CREDENTIAL_REFUSED_HINT,
  credentialRefused,
  OUTCOME_UNKNOWN,
  requestState,
} from '../../connection/reasons'
import { AstraleError } from '../../errors'
import { inviteOwnedInstance } from '../admin/instances'
import { domainOf } from './address'
import { readInstances, resolveInstanceKey, type InstanceStore } from './bookmarks'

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
/** The Kernel's refusal of a call its Policies deny. */
const ACCESS_DENIED = 2004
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

/**
 * `User.create` is a plain Function. It writes nothing when the Kernel refuses it, so an older
 * Shell's refusal is a clean fallback.
 */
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
    if (requestState(cause, { plain: true }).kind === 'unknown') {
      throw new EffectFailure(cause, {
        again:
          'Run the same command again: it finds the account by its email and finishes the invitation.',
      })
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
  const held = await caller.graph.query({
    query: 'astrale.query/7',
    exists: {
      nodes: [{ path: Path.parse(user).raw }],
      where: {
        op: 'exists',
        via: [K.classes.extends_with.key],
        direction: 'outgoing',
        node: { op: 'id', ids: [role.id] },
      },
    },
  })
  if (held.exists) return false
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
 * `Invitation.send` is durable, so a refusal of the Kernel, a declared one included, does not prove
 * that no run was recorded. It runs once the account exists and holds its profile, so a failure here
 * says what already happened. A Shell older than `expiresInDays` has a strict input that refuses the
 * field: the CLI says so rather than dropping the lifetime the caller asked for.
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
      cause.code === OUTCOME_UNKNOWN ||
      cause.reason?.code === WORKFLOW_ENDPOINT_UNAVAILABLE
    ) {
      const unknown = requestState(cause).kind === 'unknown'
      const failure = new AstraleError(
        'INVITATION_SEND_UNAVAILABLE',
        `The account of ${request.email} is ready in the Instance, but its Shell ${
          unknown
            ? 'did not confirm that the invitation started.'
            : 'could not start the invitation.'
        }`,
        unknown
          ? 'It may have started: check whether the email arrived before you run the same command again. That keeps the account and its profile, and starts the invitation or, if it had started, sends its email again.'
          : 'Run the same command again: it keeps the account and its profile and finishes the invitation.',
        { cause },
      )
      failure.details = answerDetails(cause)
      throw failure
    }
    throw cause
  }
}

/** What the Kernel answered, for `--json`: its code, its reason and the Execution the reason names. */
function answerDetails({ code, reason }: ResponseError): Readonly<Record<string, unknown>> {
  const execution = (reason?.details as { readonly execution?: unknown } | undefined)?.execution
  return {
    code,
    ...(reason === undefined ? {} : { reason }),
    ...(typeof execution === 'string' ? { execution } : {}),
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
    if (credentialRefused(cause)) {
      throw new AstraleError(
        'INSTANCE_ACCOUNT_MISSING',
        'This Instance does not accept your sign-in.',
        CREDENTIAL_REFUSED_HINT,
        { cause },
      )
    }
    throw cause
  }
}

/**
 * Whether the Instance's Shell serves the invitation path, read before anything is written:
 * `supported`, with whether `Invitation.send` declares `expiresInDays` (absent when the probe could
 * not read the declarations), or the reason it cannot invite.
 */
export type ShellInvitationSupport =
  | { readonly supported: true; readonly expiresInDays?: boolean }
  | { readonly supported: false; readonly reason: string }

/** Kernel refusals of the Schema Bundle read itself: denied (2004) or not served (3001, 3002). */
const BUNDLE_READ_REFUSALS: ReadonlySet<number> = new Set([ACCESS_DENIED, 3001, CALLABLE_NOT_FOUND])
/** The 1003 VALIDATION_ERROR reason of an origin with no installed Domain. */
const SCHEMA_NOT_FOUND = 'SCHEMA_NOT_FOUND'

type ProbeContext = Pick<ConnectionContext, 'session' | 'graph'>

/**
 * Probe the installed Shell without side effects: its Schema Bundle must declare `User.create`
 * taking `{ email, name }` and `Invitation.send` taking `{ user }` (shell#444, 6 Nov). When the
 * Kernel does not serve or admit the Bundle read, the probe reads the `workspace.<profile>` Role the
 * same Shell release brought. Any other failure (network, the caller's sign-in, a Shell not ready)
 * is the command's failure: the probe never guesses.
 */
export async function probeShellInvitation(
  caller: ProbeContext,
  profile: InvitationProfile,
): Promise<ShellInvitationSupport> {
  let bundle: unknown
  try {
    bundle = (await caller.session.schema.bundle(SHELL_ORIGIN)).bundle
  } catch (cause) {
    if (!(cause instanceof ResponseError)) throw cause
    if (cause.reason?.code === SCHEMA_NOT_FOUND) {
      throw new AstraleError(
        'SHELL_NOT_INSTALLED',
        'This Instance has no Shell installed, so no one can be invited into it.',
        'Install the Shell on the Instance first.',
        { cause },
      )
    }
    if (!BUNDLE_READ_REFUSALS.has(cause.code)) throw cause
    const role = await caller.graph.get(profileRole(profile))
    return role === null
      ? { supported: false, reason: `it has no workspace.${profile} profile` }
      : { supported: true }
  }
  return shellInvitationSupport(bundle)
}

/** What a Shell Schema Bundle declares about the invitation path. */
export function shellInvitationSupport(bundle: unknown): ShellInvitationSupport {
  const classes = field(field(bundle, 'root'), 'classes')
  const create = field(field(field(classes, 'User'), 'methods'), 'create')
  const send = field(field(field(classes, 'Invitation'), 'methods'), 'send')
  if (!isRecord(create)) return { supported: false, reason: 'it has no User.create' }
  if (!isRecord(send)) return { supported: false, reason: 'it has no Invitation.send' }
  const createInput = declaredProperties(create.input)
  if (createInput !== undefined && !(createInput.has('email') && createInput.has('name'))) {
    return { supported: false, reason: 'its User.create takes another input' }
  }
  const sendInput = declaredProperties(send.input)
  if (sendInput !== undefined && !sendInput.has('user')) {
    return { supported: false, reason: 'its Invitation.send takes another input' }
  }
  return sendInput === undefined
    ? { supported: true }
    : { supported: true, expiresInDays: sendInput.has('expiresInDays') }
}

/** The property names an object input schema declares, or undefined when it names none. */
function declaredProperties(schema: unknown): ReadonlySet<string> | undefined {
  const properties = field(schema, 'properties')
  return isRecord(properties) ? new Set(Object.keys(properties)) : undefined
}

function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** An invitation sent through Admin because the Instance's Shell is too old to send it. */
export interface AdminFallbackInvitation {
  readonly path: 'admin'
  /** Why the Shell could not invite. */
  readonly reason: string
  readonly email: string
  /** Admin's `Instance.inviteUser` always grants member access. */
  readonly profile: 'member'
  /** Whether `--name` was given: Admin's `Instance.inviteUser` takes no name. */
  readonly nameIgnored: boolean
  readonly expiresInDays?: number
  readonly invitation: InvitationInfo
}

export type InstanceInvitationOutcome =
  | (InstanceInvitation & { readonly path: 'shell' })
  | AdminFallbackInvitation

export interface InviteDependencies {
  readonly connect?: typeof withClientSession
  readonly adminInvite?: typeof inviteOwnedInstance
  /** The identifier Admin knows the Instance by: the slug its bookmark records, else the one given. */
  readonly adminIdentifier?: (instance: string) => Promise<string>
}

type ShellDecision =
  | { readonly kind: 'shell'; readonly invitation: InstanceInvitation }
  | { readonly kind: 'admin'; readonly reason: string }

/**
 * Invite one email into the Instance `instance` names (a bookmark or one of your instances' slugs),
 * as the selected identity. The caller's session first probes the installed Shell; Shell methods
 * then run with the credential their Domain is exchanged for, and the profile grant is a graph
 * write made as the caller itself, as `astrale mutate` makes it.
 *
 * An Instance whose Shell predates this path is invited through Admin's deprecated
 * `Instance.inviteUser`, which grants member access whatever the Shell. It needs the caller to manage
 * the Instance in Admin, and cannot give the admin profile. Admin knows no root: `--root` is refused
 * there rather than sent as the person.
 */
export async function inviteToInstance(
  options: ConnectionOptions,
  instance: string,
  request: InstanceInvitationRequest,
  dependencies: InviteDependencies = {},
): Promise<InstanceInvitationOutcome> {
  const connect = dependencies.connect ?? withClientSession
  const target: ConnectionOptions = { ...withoutTarget(options), instance }
  const decision = await connect(
    target,
    async (caller): Promise<ShellDecision> => {
      const support = await refusingWithoutInviteAuthority(() =>
        probeShellInvitation(caller, request.profile),
      )
      if (!support.supported) return { kind: 'admin', reason: support.reason }
      if (request.expiresInDays !== undefined && support.expiresInDays === false) {
        throw new AstraleError(
          'EXPIRES_IN_DAYS_UNSUPPORTED',
          "This Instance's Shell does not support --expires-in-days yet; retry without it.",
          'Nothing was written: the same command without --expires-in-days sends the invitation with the default 7 days.',
        )
      }
      try {
        const invitation = await connect(
          target,
          (shell) => inviteThroughShell(shell, caller, request),
          { principal: 'callable', path: SHELL_INVITATION_SEND },
        )
        return { kind: 'shell', invitation }
      } catch (cause) {
        // A Shell the probe could not fully read still refuses an older path before any write.
        if (cause instanceof ShellCannotInvite) return { kind: 'admin', reason: cause.why }
        throw cause
      }
    },
    { principal: 'caller' },
  )
  if (decision.kind === 'shell') {
    return Object.freeze({ path: 'shell' as const, ...decision.invitation })
  }
  if (request.profile !== 'member') {
    throw new AstraleError(
      'SHELL_UPGRADE_REQUIRED',
      `This Instance's Shell cannot invite (${decision.reason}), and Admin's Instance.inviteUser can only invite a member.`,
      'Invite without --profile admin, or upgrade the Shell installed on the Instance first.',
    )
  }
  if (options.root === true) {
    throw new AstraleError(
      'SHELL_UPGRADE_REQUIRED',
      `This Instance's Shell cannot invite (${decision.reason}), and Admin invites as a person, never as root.`,
      'Nothing was sent. Run the command again without --root to invite with your own account.',
    )
  }
  const identifier = await (dependencies.adminIdentifier ?? bookmarkedInstanceDomain)(instance)
  const invitation = await (dependencies.adminInvite ?? inviteOwnedInstance)(
    withoutTarget(options),
    identifier,
    request.email,
    request.expiresInDays,
  )
  return Object.freeze({
    path: 'admin' as const,
    reason: decision.reason,
    email: request.email,
    profile: 'member' as const,
    nameIgnored: request.name !== undefined,
    ...(request.expiresInDays === undefined ? {} : { expiresInDays: request.expiresInDays }),
    invitation,
  })
}

/**
 * Admin finds an Instance by its domain, so it is given the one of the bookmark `instance` names. A
 * name that is no bookmark, or a registry that cannot be read, goes to Admin as given: a domain, a
 * Node path, or a name it refuses.
 */
async function bookmarkedInstanceDomain(instance: string): Promise<string> {
  let store: InstanceStore
  try {
    store = await readInstances()
  } catch {
    return instance
  }
  const key = resolveInstanceKey(store, instance)
  const url = key === null ? undefined : store.instances[key]?.url
  return url === undefined ? instance : domainOf(url)
}

function withoutTarget(options: ConnectionOptions): ConnectionOptions {
  const { url: _url, instance: _instance, ...rest } = options
  return rest
}
