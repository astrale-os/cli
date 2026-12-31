import { ClientError, ResponseError, TransportError } from '@astrale-os/sdk/client'
import chalk from 'chalk'

import type { InstanceInfo } from '../../admin/instance'
import type { KernelCommandOpts } from '../../connection'
import type { AdminTargetCommandOpts } from '../admin/target'
import type { ImportedInstanceRootIdentity } from './root-identity'

import { EffectFailure, operationUnknown, type FailureNotes } from '../../connection/effect'
import { formatKernelError } from '../../connection/errors'
import { INTERNAL_ERROR, OUTCOME_UNKNOWN, reasonCode, requestState } from '../../connection/reasons'
import { targetFlags } from '../../connection/target'
import { AstraleError, AuthError } from '../../errors'
import { findIdentity, readIdentities, type IdentityStore } from '../../identity/index'
import { activateInstance, type InstanceActivation } from '../admin/activation'
import { createOwnedInstance } from '../admin/instances'
import { randomOperationId } from '../idempotency'
import { shellCommand } from '../shell-command'
import { log, withSpinner } from '../terminal/log'
import { isMachine } from '../terminal/output'
import { ALIAS_DOMAIN, domainOf, newInstanceAlias } from './address'
import { bookmarkCreatedInstance } from './bookmarks'
import { importInstanceRootIdentity } from './root-identity'

export type ProvisionOpts = KernelCommandOpts &
  AdminTargetCommandOpts & {
    /** Exact durable create operation to replay after an uncertain outcome. */
    operation?: string
    /** Node path of the Organization the Instance is for; the caller's only one when absent. */
    organization?: string
    /** Node path of the Fleet or Host to create on, which the subscription opens. */
    on?: string
  }

/** The created instance plus the local-bookmark side effects of provisioning. */
export type ProvisionResult = {
  /** The raw admin-kernel response — the stable machine surface for `--json`. */
  created: InstanceInfo
  slug: string
  /** Local bookmarking is separate from the ready receipt and verified human access. */
  bookmark?:
    | { readonly status: 'completed'; readonly name: string }
    | {
        readonly status: 'pending'
        readonly code: string
        readonly message: string
        readonly hint?: string
      }
  /** Imported root identity; absent when best-effort recovery failed. */
  rootIdentity?: ImportedInstanceRootIdentity
  /** Root recovery is deliberately non-fatal to successful provisioning. */
  rootIdentityError?: unknown
  /** Human access is independent of provisioning and optional root recovery. */
  access?: InstanceActivation | { readonly status: 'pending'; readonly code: string }
}

/** Provisioning a child instance runs a multi-step saga. */
const SAGA_TIMEOUT_MS = '120000'
const PROVISION_WINDOW_MS = 10 * 60_000
/** The pause between two reads of a creation Admin says is under way, and the first after a failure. */
const RETRY_DELAY_MS = 1_000
/** The longest pause between two sends of a creation that keeps failing. */
const MAXIMUM_RETRY_DELAY_MS = 15_000
/** What is known of Admin's creation of an Instance. */
const CREATE_INSTANCE = { plain: true } as const
const INSTANCE_CREATE_OPERATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u

interface ProvisionDependencies {
  readonly createOwnedInstance: typeof createOwnedInstance
  readonly bookmarkCreatedInstance: typeof bookmarkCreatedInstance
  readonly importInstanceRootIdentity: typeof importInstanceRootIdentity
  readonly activateInstance: typeof activateInstance
  readonly operationId: () => string
  readonly now: () => number
  readonly sleep: (milliseconds: number) => Promise<void>
}

const provisionDefaults: ProvisionDependencies = {
  createOwnedInstance,
  bookmarkCreatedInstance,
  importInstanceRootIdentity,
  activateInstance,
  operationId: () => randomOperationId('cli', 'instance', 'create'),
  now: Date.now,
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
}

/**
 * Resume Admin's creation receipt, finalize and verify the owner's child access,
 * then bookmark it, selecting it only when no target exists. Setup uses this same journey.
 *
 * Presentation is deliberately minimal here (a spinner + a one-line success);
 * the caller renders anything richer — `setup` follows this with a hero panel.
 */
export async function provisionInstance(
  domain: string,
  opts: ProvisionOpts,
  dependencies: Partial<ProvisionDependencies> = {},
): Promise<ProvisionResult> {
  const deps = { ...provisionDefaults, ...dependencies }
  const slug = newInstanceAlias(domain)
  const authentication = await instanceCreateAuthentication(opts)
  opts = authentication.opts
  if (opts.fleet !== undefined && opts.on !== undefined) {
    throw new AstraleError(
      'INVALID_FLAG',
      '--fleet and --on both choose where the instance is created.',
      "Use --on for a place your Organization's subscription opens, --fleet for a Fleet you were given access to.",
    )
  }

  const machine = isMachine(opts)
  let bookmark: ProvisionResult['bookmark']
  // Keep each Workflow invocation inside the platform's request window. The
  // same durable operation is replayed when Admin returns a provisioning receipt.
  let createOpts = instanceCreateOptions(opts)
  const operationId =
    opts.operation === undefined
      ? deps.operationId()
      : acceptInstanceCreateOperationId(opts.operation)
  const deadline = deps.now() + PROVISION_WINDOW_MS
  // What Ctrl-C can say of the creation, from its first send until the command ends.
  let progress: CreateProgress = 'unsent'
  const onInterrupt = () =>
    renderInterruptedCreate(
      progress,
      { id: operationId, resend: createCommand(slug, operationId, createOpts) },
      machine,
    )

  const runProvision = () =>
    withSpinner(
      `Provisioning instance ${slug}`,
      !machine,
      async () => {
        let pending: InstanceInfo | undefined
        let created: InstanceInfo
        // Whether a send so far may have started the creation, whatever a later one answers.
        let maybeStarted = false
        let failures = 0
        while (true) {
          if (pending !== undefined && deps.now() >= deadline) return pending
          let sending = false
          try {
            created = await deps.createOwnedInstance(
              createOpts,
              slug,
              operationId,
              (place) => {
                createOpts = { ...createOpts, ...place }
              },
              () => {
                sending = true
                if (progress === 'unsent') progress = 'sent'
              },
            )
          } catch (error) {
            maybeStarted ||= sending && requestState(error, CREATE_INSTANCE).kind === 'unknown'
            if (!maybeStarted && progress === 'sent') progress = 'unsent'
            const refused = refusedCreate(error, {
              slug,
              operationId,
              fleet: createOpts.fleet,
              on: createOpts.on,
              organization: createOpts.organization,
            })
            if (refused !== undefined) throw refused
            // Doubled at each failure in a row, and never taken past the time of the command.
            const pause = Math.min(RETRY_DELAY_MS * 2 ** failures, MAXIMUM_RETRY_DELAY_MS)
            if (!retryableCreate(error) || deps.now() + pause >= deadline) {
              if (pending !== undefined) return pending
              if (!maybeStarted) throw error
              throw new EffectFailure(error, {
                sentBefore: true,
                operation: {
                  id: operationId,
                  resend: createCommand(slug, operationId, createOpts),
                },
              })
            }
            failures += 1
            await deps.sleep(pause)
            continue
          }
          failures = 0
          progress = 'accepted'
          if (created.state === 'ready') break
          if (created.state !== 'provisioning') {
            throw new AstraleError(
              'INSTANCE_PROVISION_FAILED',
              created.error ?? `Instance ${JSON.stringify(slug)} is ${created.state}.`,
              `Retry with --operation ${created.operationId ?? operationId} and the same options and identity to resume this creation.`,
            )
          }
          pending = created
          const left = deadline - deps.now()
          if (left <= 0) return created
          await deps.sleep(Math.min(RETRY_DELAY_MS, left))
        }
        return created
      },
      {
        onInterrupt,
        success: (created) =>
          created.state === 'ready'
            ? `Instance provisioned: ${slug} ${chalk.dim(`(${created.url})`)}`
            : `Instance provisioning continues: ${slug} ${chalk.dim(`(${created.phase ?? 'pending'} · ${created.operationId ?? operationId})`)}`,
      },
    )

  const created = await runProvision()
  if (created.state !== 'ready') {
    console.error(
      chalk.yellow(
        `Instance "${slug}" is retained. Rerun your original instance create command with --operation ${operationId}${createOpts.fleet === undefined ? '' : ` --fleet '${createOpts.fleet}'`}${createOpts.organization === undefined ? '' : ` --organization '${createOpts.organization}'`}${createOpts.on === undefined ? '' : ` --on '${createOpts.on}'`} and the same Admin target options and creator identity.`,
      ),
    )
    return { created, slug }
  }
  let access: NonNullable<ProvisionResult['access']>
  try {
    access = await withSpinner('', false, () => deps.activateInstance(created, opts), {
      onInterrupt,
    })
  } catch (cause) {
    access = {
      status: 'pending',
      code: cause instanceof AstraleError ? cause.code : 'OWNER_ACTIVATION_UNAVAILABLE',
    }
    console.error(
      chalk.yellow(
        `⚠ Instance "${slug}" exists, but human access is pending. Rerun your original instance create command with the same Admin target options and the creator's WorkOS identity (--as, not --creds).`,
      ),
    )
  }
  if (access.status === 'completed') {
    try {
      // The catalogue owns the complete transition under its lock, including
      // a target another CLI process selected while creation was running.
      const bookmarked = await deps.bookmarkCreatedInstance({
        slug,
        url: created.url,
        ...(created.organizationId ? { organizationId: created.organizationId } : {}),
        ...(authentication.defaultIdentity
          ? { defaultIdentity: authentication.defaultIdentity }
          : {}),
      })
      bookmark = { status: 'completed', name: bookmarked.name }
    } catch (cause) {
      const failure =
        cause instanceof AstraleError
          ? cause
          : new AstraleError(
              'INSTANCE_BOOKMARK_FAILED',
              `Instance "${slug}" is ready, but its local bookmark could not be saved: ${cause instanceof Error ? cause.message : String(cause)}`,
              `Fix local CLI storage, then rerun your original instance create command with --operation ${operationId}.`,
            )
      bookmark = {
        status: 'pending',
        code: failure.code,
        message: failure.message,
        ...(failure.hint ? { hint: failure.hint } : {}),
      }
      await formatKernelError(failure, machine, undefined, opts.debug)
    }
  }
  let rootIdentity: ImportedInstanceRootIdentity | undefined
  let rootIdentityError: unknown
  // Before access and bookmarking complete, the slug may still name another
  // local Instance's root. A ready receipt replay resumes automatic recovery.
  if (bookmark?.status === 'completed') {
    try {
      rootIdentity = await withSpinner(
        `Importing root identity for ${slug}`,
        !machine,
        () =>
          deps.importInstanceRootIdentity(createOpts, created.id, {
            bookmark: false,
            replace: 'same-issuer',
          }),
        { onInterrupt, success: (result) => `Root identity imported: ${result.name}` },
      )
    } catch (error) {
      rootIdentityError = error
    }
  }

  // Warnings go to stderr so machine-readable stdout stays clean.
  const warn = (msg: string) => console.error(chalk.yellow('⚠'), msg)
  if (rootIdentityError !== undefined) {
    if (rootIdentityError instanceof AstraleError) {
      await formatKernelError(rootIdentityError, machine, undefined, opts.debug)
    } else {
      const message =
        rootIdentityError instanceof Error ? rootIdentityError.message : String(rootIdentityError)
      warn(`Could not import the Instance root identity: ${message}`)
      warn(`Recover it later with: astrale instance root import ${domainOf(created.url)}`)
    }
  }
  if (!machine && access.status === 'completed' && bookmark?.status === 'completed') {
    console.log(`Instance ready: ${slug}.${ALIAS_DOMAIN} ${chalk.dim(`(${created.url})`)}`)
  }

  return {
    created,
    slug,
    access,
    ...(bookmark === undefined ? {} : { bookmark }),
    ...(rootIdentity === undefined ? {} : { rootIdentity }),
    ...(rootIdentityError === undefined ? {} : { rootIdentityError }),
  }
}

/** Admit the exact operation-id grammar exposed by Admin Instance creation. */
function acceptInstanceCreateOperationId(input: unknown): string {
  if (typeof input !== 'string' || !INSTANCE_CREATE_OPERATION_ID.test(input)) {
    throw new AstraleError(
      'INVALID_INPUT',
      'Instance create operation id must contain 1-256 Admin-compatible ASCII characters.',
    )
  }
  return input
}

function instanceCreateOptions(opts: ProvisionOpts): ProvisionOpts {
  return { ...opts, timeout: opts.timeout ?? SAGA_TIMEOUT_MS }
}

/** Whether Admin was sent the creation, and whether it answered that it accepted it. */
type CreateProgress = 'unsent' | 'sent' | 'accepted'

/** What stopping `instance create` leaves behind: it cancels nothing at Admin. */
function renderInterruptedCreate(
  progress: CreateProgress,
  operation: { readonly id: string; readonly resend: string },
  machine: boolean,
): void {
  const { message, fields, lines } = interruptedCreate(progress, operation)
  if (machine) {
    process.stderr.write(`${JSON.stringify({ error: 'INTERRUPTED', message, ...fields })}\n`)
    return
  }
  log.warn(message)
  for (const line of lines) log.dim(`  ${line}`)
}

function interruptedCreate(
  progress: CreateProgress,
  operation: { readonly id: string; readonly resend: string },
): { readonly message: string } & Pick<FailureNotes, 'fields' | 'lines'> {
  const { id, resend } = operation
  switch (progress) {
    case 'unsent':
      return { message: 'Interrupted before the creation was sent.', fields: {}, lines: [] }
    case 'sent':
      return {
        message: 'Interrupted before Admin answered the creation.',
        ...operationUnknown(operation),
      }
    case 'accepted':
      return {
        message: 'Interrupted: Admin accepted the creation, and stopping here does not cancel it.',
        fields: { operation: id, resend },
        lines: [`operation: ${id}`, `Continue it: ${resend}`],
      }
  }
}

/** The command that sends the same creation again: its operation, target, place and identity. */
function createCommand(slug: string, operationId: string, opts: ProvisionOpts): string {
  const flag = (name: string, value: string | undefined) =>
    value === undefined ? [] : [name, value]
  return shellCommand([
    'astrale',
    'instance',
    'create',
    `${slug}.${ALIAS_DOMAIN}`,
    '--operation',
    operationId,
    ...flag('--admin', opts.admin),
    ...flag('--admin-url', opts.adminUrl),
    ...flag('--domain-issuer', opts.domainIssuer),
    ...flag('--fleet', opts.fleet),
    ...flag('--organization', opts.organization),
    ...flag('--on', opts.on),
    ...targetFlags({ as: opts.as, creds: opts.creds }),
  ])
}

/**
 * Admin refuses a creation with a declared error once its Operation has failed; every replay of
 * that operation id returns the same refusal. Stop, name the failed operation and its cause, and
 * point at a new operation: a plain rerun mints one, `--operation <id>` would replay the refusal.
 */
function refusedCreate(
  error: unknown,
  attempt: Readonly<{
    slug: string
    operationId: string
    fleet: string | undefined
    on: string | undefined
    organization: string | undefined
  }>,
): AstraleError | undefined {
  if (!(error instanceof ResponseError)) return undefined
  const code = reasonCode(error.reason)
  const fleetFlag = attempt.fleet === undefined ? '' : ` --fleet '${attempt.fleet}'`
  const command = `astrale instance create ${attempt.slug}.${ALIAS_DOMAIN}${fleetFlag}`
  const organizationFlag =
    attempt.organization === undefined ? '' : ` --organization '${attempt.organization}'`
  const placeFlag = attempt.on === undefined ? '' : ` --on '${attempt.on}'`
  const rerun = `rerun \`${command}${organizationFlag}${placeFlag}\` without --operation`
  if (code === 'INSTANCE_ORGANIZATION_REQUIRED') {
    return organizationRequired(reasonDetail(error.reason, 'reason'), command)
  }
  if (code === 'INSTANCE_CAPACITY_UNAVAILABLE') {
    const fleet = reasonDetail(error.reason, 'fleet') ?? attempt.fleet
    const provisionHost =
      fleet === undefined
        ? 'Fleet.provisionHost'
        : `astrale call "${fleet}::admin.astrale.ai:class.Fleet.method.provisionHost" --admin -d '{"operationId":"<new-id>","id":"<host-id>","provider":{"kind":"scaleway"}}'`
    return new AstraleError(
      code,
      `No ready consumer Host in this Fleet can take Instance "${attempt.slug}". Creation operation ${attempt.operationId} failed; replaying it returns this refusal.`,
      `A Fleet administrator provisions a Host first: ${provisionHost}. Then ${rerun}.`,
    )
  }
  if (code === 'ORGANIZATION_PLACE_NOT_GRANTED') {
    return new AstraleError(
      code,
      reasonDetail(error.reason, 'reason') === 'no-subscription'
        ? 'This Organization has no subscription in force, so it cannot create an Instance.'
        : 'The subscription of this Organization does not open this place.',
      "Check its subscription on https://console.astrale.ai. For a Fleet you were given access to, rerun with --fleet '@<fleet-id>' instead of --on.",
    )
  }
  if (code === 'OPERATION_CONFLICT') {
    return new AstraleError(
      code,
      `Creation operation ${attempt.operationId} cannot continue: ${reasonDetail(error.reason, 'reason') ?? error.message}`,
      `Fix the cause, then ${rerun} to start a new creation operation.`,
    )
  }
  return undefined
}

/** Every Instance belongs to one Organization, which its creator administers. */
function organizationRequired(reason: string | undefined, command: string): AstraleError {
  const choose = `rerun \`${command} --organization '@<organization-id>'\``
  const where =
    'the id follows /organizations/ in the address of its page on https://console.astrale.ai'
  const code = 'INSTANCE_ORGANIZATION_REQUIRED'
  if (reason === 'subscription-ended') {
    return new AstraleError(
      code,
      'The subscription of this Organization has ended, so it cannot create an Instance.',
      'Subscribe again on https://console.astrale.ai, or choose another Organization with --organization.',
    )
  }
  if (reason === 'not-administered') {
    return new AstraleError(
      code,
      'You do not administer this Organization, so you cannot create an Instance for it.',
      `Ask one of its administrators, or choose another: ${choose}; ${where}.`,
    )
  }
  return new AstraleError(
    code,
    'Name the Organization this Instance is for: you administer none, or more than one.',
    `To choose one, ${choose}; ${where}. To create your first one, open https://console.astrale.ai.`,
  )
}

function reasonDetail(reason: unknown, name: string): string | undefined {
  if (typeof reason !== 'object' || reason === null || !('details' in reason)) return undefined
  const details = reason.details
  if (typeof details !== 'object' || details === null) return undefined
  const value = (details as Readonly<Record<string, unknown>>)[name]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Whether the same creation is sent again under its operation, which starts it once at most. A slow
 * Admin answers an unknown outcome just before the request times out, so it counts as the timeout.
 */
function retryableCreate(error: unknown): boolean {
  if (error instanceof TransportError) return true
  if (error instanceof ResponseError)
    return error.code === INTERNAL_ERROR || error.code === OUTCOME_UNKNOWN
  if (!(error instanceof ClientError)) return false
  const failure = (error as ClientError & { readonly failure?: unknown }).failure
  return failure === 'timeout' || failure === 'closed'
}

async function instanceCreateAuthentication(opts: ProvisionOpts): Promise<{
  readonly opts: ProvisionOpts
  readonly defaultIdentity?: string
}> {
  if (opts.creds) return { opts }
  const store = await readIdentities()
  const defaultIdentity = selectInstanceCreateIdentity(store, opts)
  return {
    opts: opts.as ? opts : { ...opts, as: defaultIdentity },
    defaultIdentity,
  }
}

export function selectInstanceCreateIdentity(
  store: IdentityStore,
  opts: Pick<ProvisionOpts, 'as'> = {},
): string {
  assertInstanceCreateIdentity(store, opts)
  return opts.as ?? store.default
}

function assertInstanceCreateIdentity(
  store: IdentityStore,
  opts: Pick<ProvisionOpts, 'as'> = {},
): void {
  const name = opts.as ?? store.default
  const identity = findIdentity(store, name)
  if (identity && identity.source === 'idp') return
  throw new AuthError(
    'WorkOS login required for `astrale instance create`',
    'Run: astrale auth login',
  )
}
