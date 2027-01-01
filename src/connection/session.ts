import type { AuthApi, IssuerId } from '@astrale-os/sdk/auth'
import type { GraphApi } from '@astrale-os/sdk/client'
import type {
  ClientSessionOptions,
  SessionAuth,
  SessionRouteStore,
} from '@astrale-os/sdk/client/session'

import { createGraph } from '@astrale-os/sdk/client'
import { ClientSession } from '@astrale-os/sdk/client/session'

import type { AstraleConfig } from '../lib/config'
import type { AdminConnectionOptions, ConnectionOptions, ConnectionTarget } from './target'

import { AstraleError, InternalError } from '../errors'
import {
  findDirectoryInstance,
  type DirectoryInstance,
  type DirectoryReadOptions,
} from '../lib/admin/directory'
import {
  describeAge,
  readCachedInstanceDirectory,
  type DirectoryRead,
} from '../lib/admin/directory-cache'
import { fetchWithCaFile } from '../lib/ca-fetch'
import { readConfig } from '../lib/config'
import { type ManagedInstance } from '../lib/instance/target'
import { fetchKernelBehind, type FetchLike } from '../lib/meta'
import { log } from '../lib/terminal/log'
import { isMachine } from '../lib/terminal/output'
import {
  INSTALLATION_CACHE,
  type Installation,
  type InstallationCache,
} from '../state/installations'
import { SESSION_ROUTE_STORE } from '../state/session-routes'
import { bindCredentialIdentity, outdatedIdentity } from './auth'
import { callableOrigin, resolveCallableTarget, withCallableIssuer } from './callable-target'
import { announceCaller, callerChoice } from './caller'
import {
  createCliCredential,
  type CredentialIntent,
  type CredentialPrincipal,
  validateCredentialSelection,
} from './credential'
import { failureOf } from './effect'
import { createInstalledIssuer, type InstalledIssuer } from './installed-issuer'
import { credentialRefused } from './reasons'
import { resendingClients } from './resend'
import { ROOT_LABEL } from './root'
import { resolveAdminConnectionTarget, resolveConnectionTarget } from './target'
import { DEFAULT_TIMEOUT_MS, DEFAULT_WAIT_MS } from './timeouts'
import { decodingKernelAnswers } from './unreadable'

const MAXIMUM_ROUTE_AGE_MS = 5 * 60_000

function warnMissingExplicitTarget(options: ConnectionOptions, target: ConnectionTarget): void {
  if (options.instance !== undefined || options.url !== undefined) return
  if (!isMachine(options)) return
  log.warn(`No -i/--url; using ${target.slug ?? target.url}`)
}

export interface ConnectionContext {
  readonly session: ClientSession
  readonly graph: GraphApi
  readonly auth: AuthApi
  /** Resolve the selected identity before any Domain credential exchange. */
  readonly self: () => Promise<{ readonly id: string }>
  readonly target: ConnectionTarget
  /** Latest credential principal selected for this Session, never inferred from a cached target. */
  readonly credentialPrincipal: () => CredentialPrincipal
  /** Local identity label selected for this session; absent for raw credentials or anonymous use. */
  readonly identity?: string
}

interface OwnedConnection {
  readonly context: ConnectionContext
  close(): void
}

export type ConnectionFactory = (
  target: ConnectionTarget,
  timeoutMs: number,
  options: ConnectionOptions,
  config: AstraleConfig,
  credential?: CredentialIntent,
  installed?: InstalledIssuer,
  selectedPrincipal?: (principal: CredentialPrincipal) => void,
) => OwnedConnection

/** Resolve one ordinary target, run a command action, then close terminally. */
export async function withClientSession<Value>(
  options: ConnectionOptions,
  action: (context: ConnectionContext) => Promise<Value>,
  credential: CredentialIntent = {},
): Promise<Value> {
  validateCredentialSelection(options)
  const timeoutMs = resolveTimeoutMs(options.timeout)
  const config = await readConfig()
  const target = await resolveConnectionTarget(options, config, {
    managed: (slug) => lookupManagedInstance(slug, options),
    kernelBehind: fetchKernelBehind,
  })
  const caller = await callerChoice(options, target)
  options = await bindCredentialIdentity(options, target)
  warnMissingExplicitTarget(options, target)
  await announceCaller(options, target, caller)
  return runResolvedClientSession(
    target,
    timeoutMs,
    options,
    config,
    action,
    openConnection,
    credential,
    INSTALLATION_CACHE,
  )
}

/**
 * Resolve the configured Admin Domain target under the same terminal lifecycle. A callable
 * credential selects the callable's declaring Domain from the Admin kernel's installation, as on
 * any other target.
 */
export async function withAdminClientSession<Value>(
  options: AdminConnectionOptions,
  action: (context: ConnectionContext) => Promise<Value>,
  credential: CredentialIntent = {},
): Promise<Value> {
  validateCredentialSelection(options)
  if (options.root === true) {
    throw new AstraleError(
      'INVALID_FLAG',
      '--root opens one instance as its root; it does not apply to Admin.',
      'Name the instance with -i <domain>, or call Admin with your own account (--as <identity>).',
    )
  }
  const timeoutMs = resolveTimeoutMs(options.timeout)
  const config = await readConfig()
  const target = await resolveAdminConnectionTarget(options, config)
  const caller = await callerChoice(options, target)
  options = await bindCredentialIdentity(options, target)
  await announceCaller(options, target, caller, undefined, { admin: true })
  return runResolvedClientSession(
    target,
    timeoutMs,
    options,
    config,
    action,
    openConnection,
    credential,
    INSTALLATION_CACHE,
  )
}

/** Owner-private seam used to prove validation order and cleanup without network I/O. */
export async function withResolvedClientSession<Value>(
  target: ConnectionTarget,
  options: ConnectionOptions,
  config: AstraleConfig,
  action: (context: ConnectionContext) => Promise<Value>,
  open: ConnectionFactory = openConnection,
  credential: CredentialIntent = {},
  installations?: InstallationCache,
): Promise<Value> {
  validateCredentialSelection(options)
  const timeoutMs = resolveTimeoutMs(options.timeout)
  return runResolvedClientSession(
    target,
    timeoutMs,
    options,
    config,
    action,
    open,
    credential,
    installations,
  )
}

async function runResolvedClientSession<Value>(
  target: ConnectionTarget,
  timeoutMs: number,
  options: ConnectionOptions,
  config: AstraleConfig,
  action: (context: ConnectionContext) => Promise<Value>,
  open: ConnectionFactory,
  credential: CredentialIntent = {},
  installations?: InstallationCache,
): Promise<Value> {
  let expectedPrincipal: CredentialPrincipal | undefined
  let remembered: string | undefined
  let installedOrigin: string | undefined
  /** The issuer the pin named when this command read it itself. */
  let pinned: IssuerId | null | undefined
  if (credential.principal === 'execution') {
    const { receipt } = credential
    expectedPrincipal = receipt.principal
    if (options.creds !== undefined || options.anonymous === true) {
      throw new AstraleError(
        'EXECUTION_IDENTITY_REQUIRED',
        'Execution receipts require a named or default identity or --root, without --creds or --anonymous.',
      )
    }
    if (target.kernelIssuer !== receipt.kernel) {
      throw new AstraleError(
        'EXECUTION_TARGET_MISMATCH',
        'The selected Kernel does not match the execution receipt.',
      )
    }
    // A caller receipt records caller authority independently of current hosting.
    // Only a Domain receipt needs an installed issuer to reconstruct its exchange.
    if (receipt.principal === 'domain') {
      const discovery = open(target, timeoutMs, options, config, { principal: 'caller' })
      try {
        target = await resolveCallableTarget(
          target,
          receipt.origin,
          discovery.context.session.schema,
        )
      } finally {
        discovery.close()
      }
      if (target.domainIssuer === undefined) {
        throw new AstraleError(
          'EXECUTION_PRINCIPAL_CHANGED',
          'The installed Domain no longer provides the receipt principal context.',
        )
      }
      installedOrigin = receipt.origin
      pinned = target.domainIssuer
    }
    credential = { principal: receipt.principal }
  }
  if (credential.principal === 'callable') {
    const origin = callableOrigin(credential.path)
    if (
      options.creds !== undefined ||
      options.anonymous === true ||
      origin === undefined ||
      origin === 'kernel.astrale.ai'
    ) {
      credential = { principal: 'caller' }
    } else {
      installedOrigin = origin
      const known = await rememberedInstallation(installations, target.kernelIssuer, origin)
      if (known !== undefined) {
        target = withCallableIssuer(target, known.issuer ?? undefined)
        remembered = origin
      } else {
        const discovery = open(target, timeoutMs, options, config, { principal: 'caller' })
        try {
          target = await resolveCallableTarget(target, origin, discovery.context.session.schema)
        } finally {
          discovery.close()
        }
        pinned = target.domainIssuer ?? null
        await installations
          ?.set(target.kernelIssuer, origin, { issuer: pinned })
          .catch(() => undefined)
      }
      credential =
        target.domainIssuer === undefined ? { principal: 'caller' } : { principal: 'domain' }
    }
  }
  const installed =
    installedOrigin === undefined ||
    options.creds !== undefined ||
    options.anonymous === true ||
    credential.principal === 'caller'
      ? undefined
      : createInstalledIssuer(
          target.kernelIssuer,
          installedOrigin,
          installations,
          undefined,
          pinned,
        )
  const connection = open(
    target,
    timeoutMs,
    options,
    config,
    credential,
    installed,
    (principal) => {
      if (expectedPrincipal !== undefined && principal !== expectedPrincipal) {
        throw new AstraleError(
          'EXECUTION_PRINCIPAL_CHANGED',
          'The installed Domain no longer provides the receipt principal context.',
        )
      }
    },
  )
  try {
    return await action(
      installed === undefined
        ? connection.context
        : reportingRefusedCredentials(connection.context, installed),
    )
  } catch (error) {
    // A remembered issuer is re-read after any failure, so a reinstalled Domain heals in one step.
    if (remembered !== undefined) {
      await installations?.delete(target.kernelIssuer, remembered).catch(() => undefined)
    }
    await installed?.failed()
    const outdated =
      options.creds === undefined &&
      options.anonymous !== true &&
      options.root !== true &&
      credentialRefused(failureOf(error))
        ? await outdatedIdentity(options, target, targetFetch(target), error)
        : undefined
    const failure = outdated ?? error
    if (failure instanceof Error) (failure as Error & { url?: string }).url = target.url
    throw failure
  } finally {
    connection.close()
  }
}

/** The Session members that are Kernel call capabilities rather than Session methods. */
const SESSION_APIS: ReadonlySet<PropertyKey> = new Set(['schema', 'graph', 'auth', 'content'])

/**
 * The context of a connection whose credential an installed issuer serves.
 *
 * A Kernel call made through it that the Kernel refuses with 2002 tells `installed` before the
 * failure reaches the action. A command that recovers from its own calls' failures, such as the
 * Studio's per-Class queries, then still forgets a remembered issuer the Kernel no longer accepts:
 * whether the remembered issuer is forgotten follows the Kernel's verdict on the credential, not
 * how the action ends.
 */
function reportingRefusedCredentials(
  context: ConnectionContext,
  installed: InstalledIssuer,
): ConnectionContext {
  const report = (pending: unknown): unknown =>
    pending instanceof Promise
      ? pending.catch(async (cause: unknown) => {
          if (credentialRefused(cause)) await installed.failed()
          throw cause
        })
      : pending
  const reporting = <Api extends object>(api: Api): Api =>
    Object.freeze(
      Object.fromEntries(
        Object.entries(api).map(([key, member]) => [
          key,
          typeof member === 'function'
            ? (...args: unknown[]) => report(Reflect.apply(member, api, args))
            : member,
        ]),
      ),
    ) as Api
  const apis = new Map<PropertyKey, object>()
  const methods = new Map<PropertyKey, unknown>()
  // A Proxy, because ClientSession is a class: its schema, graph, auth and content capabilities
  // dispatch through the Session itself, so each one is wrapped where the action reads it.
  const session = new Proxy(context.session, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target)
      if (SESSION_APIS.has(key) && typeof member === 'object' && member !== null) {
        if (!apis.has(key)) apis.set(key, reporting(member))
        return apis.get(key)
      }
      if (typeof member !== 'function') return member
      if (!methods.has(key)) {
        methods.set(key, (...args: unknown[]) => report(Reflect.apply(member, target, args)))
      }
      return methods.get(key)
    },
  })
  return Object.freeze({
    ...context,
    session,
    graph: reporting(context.graph),
    // The Session's own Auth API stays the context's Auth API.
    auth: context.auth === context.session.auth ? session.auth : reporting(context.auth),
  })
}

/** A cache that cannot be read is a miss: installation state must never fail a command. */
async function rememberedInstallation(
  installations: InstallationCache | undefined,
  kernelIssuer: string,
  origin: string,
): Promise<Installation | undefined> {
  try {
    return await installations?.get(kernelIssuer, origin)
  } catch {
    return undefined
  }
}

export function resolveTimeoutMs(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_TIMEOUT_MS
  if (!/^\d+$/.test(raw)) {
    throw new AstraleError(
      'INVALID_FLAG',
      `Invalid --timeout value "${raw}" — expected a positive integer (milliseconds)`,
    )
  }
  const value = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new AstraleError(
      'INVALID_FLAG',
      `Invalid --timeout value "${raw}" — must be a positive integer`,
    )
  }
  return value
}

/**
 * The wait of a command that waits for an Execution's outcome. --timeout bounds the whole command,
 * wait included, so the wait and the call share what is left of it once `spentMs` passed; without
 * it, the command waits {@link DEFAULT_WAIT_MS} and each request takes the Session's timeout.
 */
export function commandWait(
  timeout: string | undefined,
  spentMs = 0,
): {
  readonly wait: { readonly waitMs: number }
  readonly options?: { readonly timeoutMs: number }
} {
  if (timeout === undefined) return { wait: { waitMs: DEFAULT_WAIT_MS } }
  const left = Math.max(1, resolveTimeoutMs(timeout) - spentMs)
  return { wait: { waitMs: left }, options: { timeoutMs: left } }
}

function targetFetch(target: ConnectionTarget): FetchLike {
  return target.caFile === undefined ? globalThis.fetch : fetchWithCaFile(target.caFile)
}

function openConnection(
  target: ConnectionTarget,
  timeoutMs: number,
  options: ConnectionOptions,
  config: AstraleConfig,
  credential: CredentialIntent = {},
  installed?: InstalledIssuer,
  selectedPrincipal?: (principal: CredentialPrincipal) => void,
): OwnedConnection {
  const fetch = targetFetch(target)
  let principal: CredentialPrincipal | undefined
  const auth = createCliCredential(
    target,
    options,
    config,
    fetch,
    timeoutMs,
    credential,
    undefined,
    installed,
    (selected) => {
      selectedPrincipal?.(selected)
      principal = selected
    },
  )
  const { routeStore, ...settings } = createClientSessionOptions(target, fetch, auth, timeoutMs)
  const session = decodingKernelAnswers(
    // A route learned as root stays in this process: it can carry a credential derived from root.
    new ClientSession(options.root === true ? settings : { ...settings, routeStore }),
  )
  const graph = createGraph((call, request) => session.call(call, request))
  return {
    context: Object.freeze({
      session,
      graph,
      auth: session.auth,
      self: () =>
        withResolvedClientSession(
          target,
          options,
          config,
          (caller) => caller.auth.whoami(),
          openConnection,
          { principal: 'caller' },
        ),
      target,
      credentialPrincipal: () => {
        if (principal === undefined)
          throw new InternalError('The Session has not selected an authenticated credential.')
        return principal
      },
      ...(options.root === true
        ? { identity: ROOT_LABEL }
        : options.as === undefined
          ? {}
          : { identity: options.as }),
    }),
    close() {
      session.close()
    },
  }
}

/** Owner-private construction seam proving that transport and source identity stay distinct. */
export function createClientSessionOptions(
  target: ConnectionTarget,
  fetch: NonNullable<ClientSessionOptions['fetch']>,
  auth: SessionAuth | undefined,
  timeoutMs: number,
  routeStore: SessionRouteStore = SESSION_ROUTE_STORE,
): ClientSessionOptions {
  return {
    url: target.kernelIssuer,
    fetch,
    ...(auth === undefined ? {} : { auth }),
    routeStore,
    policy: {
      maximumRouteAgeMs: MAXIMUM_ROUTE_AGE_MS,
      ...(new URL(target.url).protocol === 'http:' ? { allowInsecureHttp: true } : {}),
    },
    envelopeTransport: 'http',
    client: resendingClients(fetch, timeoutMs),
    timeoutMs,
  }
}

/**
 * The instance a domain, or a slug, names among the user's instances, read from the instance directory: no Admin
 * account and no Admin Kernel are needed. The default sign-in answers first; when it does not hold
 * the name, the account `--as` selects is asked for its own instances. `--creds` never is: that
 * credential belongs to the instance the command reaches.
 *
 * A listing read less than five minutes ago answers without a request; when the directory is
 * unavailable or rate-limited, the last listing (up to seven days old) answers, with a warning.
 */
export async function lookupManagedInstance(
  slug: string,
  options: ConnectionOptions,
  read: DirectoryReader = readCachedInstanceDirectory,
): Promise<ManagedInstance> {
  const session = options.timeout === undefined ? {} : { timeout: options.timeout }
  const found =
    (await instanceInDirectory(slug, session, read)) ??
    (options.as === undefined
      ? undefined
      : await instanceInDirectory(slug, { ...session, as: options.as }, read))
  if (found === undefined) {
    throw new AstraleError(
      'INSTANCE_NOT_FOUND',
      `None of your instances is named ${JSON.stringify(slug)}.`,
      'Run `astrale instance list` to see your instances.',
    )
  }
  return Object.freeze({
    slug: found.slug,
    url: found.url,
    organizationId: found.organizationId,
    ...(found.homeUrl === undefined ? {} : { homeUrl: found.homeUrl }),
  })
}

type DirectoryReader = (
  options: DirectoryReadOptions,
  mode: 'refresh' | 'prefer-fresh',
) => Promise<DirectoryRead>

async function instanceInDirectory(
  slug: string,
  account: DirectoryReadOptions,
  read: DirectoryReader,
): Promise<DirectoryInstance | undefined> {
  const options = Object.freeze(account)
  let result: DirectoryRead
  try {
    result = await read(options, 'prefer-fresh')
  } catch (error) {
    // A key identity has no sign-in, hence no instances of its own to list.
    if (error instanceof AstraleError && error.code === 'DIRECTORY_IDENTITY_UNSUPPORTED')
      return undefined
    throw error
  }
  let found = findDirectoryInstance(result.directory, slug)
  // A recent listing may predate a new instance: ask the directory before calling it unknown.
  if (found === undefined && result.cached === true) {
    result = await read(options, 'refresh')
    found = findDirectoryInstance(result.directory, slug)
  }
  if (result.stale !== undefined) {
    log.warn(
      `${result.stale.message} Using your instance list from ${describeAge(result.stale.listedAt)} ago.`,
    )
  }
  return found
}
