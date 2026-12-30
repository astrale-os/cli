import type {
  Installation,
  InstalledPin,
  InstalledRelease,
  InstallRequest,
  InstallResult,
} from '@astrale-os/sdk/client/schema'
import type { ClientSession } from '@astrale-os/sdk/client/session'
import type { NodeId } from '@astrale-os/sdk/graph/node'

import { parseReference } from '@astrale-os/sdk/versioning'
import chalk from 'chalk'

import type { AdminRegistryApi } from '../../admin/registry'
import type { KernelCommandOpts } from '../../connection'
import type { ConnectionContext } from '../../connection/session'
import type { ConnectionTarget } from '../../connection/target'
import type { AdminTargetCommandOpts } from '../../lib/admin/target'
import type { InstallFailure } from './install-call'
import type { DependentProposal, InstallPrecheck, PrecheckRoot } from './install-precheck'
import type { PlannedReference, SavedInstall, SavedOperations } from './saved-operation'
import type { ResolvedVersion, VersionReference } from './version-reference'

import { connectAdminRegistry, RegistryError, registryFailure } from '../../admin/registry'
import { withAdminClientSession, withClientSession } from '../../connection'
import { operationRecovery } from '../../connection/command'
import {
  announcingLifecycle,
  answerMembers,
  completedExecutionLine,
  installationResult,
  openSessionReport,
  renderOpenSession,
  renderRunning,
  runningReport,
  conflictFailure,
  replayLine,
  outcomeKnown,
  stillRunning,
  type Lifecycle,
} from '../../connection/installation-result'
import { commandWait } from '../../connection/session'
import { targetFlags } from '../../connection/target'
import { AstraleError } from '../../errors'
import {
  DeploymentReadError,
  readReleaseBundle,
  readServedDeployment,
  samePin,
  type ServedDeployment,
} from '../../lib/deployment/release'
import { shellCommand } from '../../lib/shell-command'
import { log } from '../../lib/terminal/log'
import { isMachine, output } from '../../lib/terminal/output'
import { exitWithInstallFailure, predictedRefusal, runInstallCall } from './install-call'
import { askInstall, DRY_RUN_ASKS } from './install-dry-run'
import {
  isAbsentDomain,
  precheckInstall,
  precheckSchedules,
  proposeDependentVersions,
} from './install-precheck'
import {
  askAtTerminal,
  confirmSchedules,
  presentSchedules,
  type ScheduleQuestion,
} from './install-schedules'
import {
  admitIssuerChanges,
  firstInstallNotice,
  issuerChangeConsent,
  issuerConsentRequest,
  plannedIssuerChange,
  type IssuerChange,
  type IssuerChangeConsent,
} from './issuer-consent'
import { acceptDomainOperationId, createDomainOperationId } from './operation'
import { registrySessionOptions } from './registry-identity'
import {
  admitSavedOperation,
  exactName,
  findSavedOperation,
  installFlags,
  savedOperations,
  sender,
} from './saved-operation'
import {
  admitVersionReference,
  exactReference,
  isVersionReference,
  resolveVersionReferences,
} from './version-reference'

/**
 * How long the CLI's read of a deployment that answers 503 (not serving yet) is retried. Only that
 * read is retried: the Kernel refuses its own failed read as SCHEMA_BACKEND_FAILED, the code it also
 * gives backend failures, so a refused install is never sent again (AM-97).
 */
const NOT_YET_ACTIVE_WINDOW_MS = 60_000

export type ReferenceInstallOpts = KernelCommandOpts &
  AdminTargetCommandOpts & {
    readonly mode?: 'online' | 'maintenance'
    readonly validationScope?: 'incremental' | 'full'
    readonly validationCounts?: 'sample' | 'exact'
    readonly wait?: boolean
    readonly operation?: string
    /** `--dry-run`: ask whether the install would be accepted; nothing is installed. */
    readonly dryRun?: boolean
    readonly token?: string
    /** Every `--allow-issuer-change` occurrence: `''` without an origin, else the origin it names. */
    readonly allowIssuerChange?: readonly string[]
    readonly revokePrevious?: boolean
    /** `--yes`: install without the question new or changed schedules ask at a terminal. */
    readonly yes?: boolean
    /** `--registry-as`: the identity that reads the Admin registry, when it is not the installer. */
    readonly registryAs?: string
  }

/** An installation as a report shows it. */
type InstalledState = NonNullable<PlannedReference['previous']>

/**
 * What one reference installed: the reference as written, the deployment URL it names (for
 * a version, the URL its Publication names), the pin the install expected, the installation
 * before and after as the caller can read it (null when absent or not readable), and the issuer
 * consent its root carried, present only when the install changed its issuer. The expected pin of
 * a version is the release its Publication names; for a URL it is the pin read from what the URL
 * serves before the install, null when the CLI could not read it. A version reference also names
 * the version it resolved to, and carries `yanked: true` when that version is yanked, which only an
 * exact reference installs ([.79339]); a URL reference carries neither.
 */
type InstallReference = Omit<PlannedReference, 'line'> & {
  readonly installed: InstalledState | null
}

/**
 * `--json` of an install: the Kernel result, unchanged, its Execution and status, and one entry per
 * reference.
 */
type InstallReport = InstallResult & {
  readonly execution: Installation['execution']
  readonly status: Installation['status']
  readonly references: readonly InstallReference[]
  /** The Kernel's marker: whether its answer replayed the operation's recorded Execution. */
  readonly replayed?: boolean
  /** The request sent is the one saved for the operation: nothing was planned for this answer. */
  readonly savedRequest?: true
  /**
   * The advisory pre-check this install ran before it was sent ([.78239] [.69634]); absent when a
   * saved request was sent again.
   */
  readonly precheck?: InstallPrecheck
}

export interface ReferenceInstallDependencies {
  readonly createOperationId: () => string
  readonly withClientSession: typeof withClientSession
  /**
   * The install syscall of a session, telling `started` the Execution the Kernel answered and its
   * replay marker.
   */
  readonly lifecycle: (
    session: ClientSession,
    started: (execution: NodeId, replayed?: boolean) => void,
  ) => Lifecycle
  /**
   * Opens the Admin registry of the configured Admin target (`--admin`, `--admin-url`, or the CLI
   * configuration) with the caller's own identity ([.79495]), or the account that reads for an
   * instance Root (`registrySessionOptions`): never the install target that
   * `-i`/`--url` select, and never `--creds`, the raw credential of that target.
   */
  readonly openRegistry: <Value>(
    opts: ReferenceInstallOpts,
    work: (registry: Pick<AdminRegistryApi, 'index'>) => Promise<Value>,
  ) => Promise<Value>
  readonly readDeployment: (url: string, signal?: AbortSignal) => Promise<ServedDeployment>
  /** Reads the Schema Bundle a served release names, for the pre-check. */
  readonly readBundle: (
    release: ServedDeployment['release'],
    url: string,
    signal: AbortSignal,
    bundleLink?: string,
  ) => ReturnType<typeof readReleaseBundle>
  /** Asks at a terminal whether to install new or changed schedules. */
  readonly ask: ScheduleQuestion
  /** The requests saved on this machine until their outcome is known. */
  readonly operations: SavedOperations
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
}

const defaultDependencies: ReferenceInstallDependencies = {
  createOperationId: () => createDomainOperationId('install'),
  withClientSession,
  lifecycle: announcingLifecycle,
  openRegistry: async (opts, work) =>
    withAdminClientSession(await registrySessionOptions(opts), async (context) =>
      work(connectAdminRegistry(context)),
    ),
  readDeployment: readServedDeployment,
  readBundle: (release, url, signal, link) =>
    readReleaseBundle(release, url, signal, globalThis.fetch, link),
  ask: askAtTerminal,
  operations: savedOperations(),
  now: Date.now,
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}

/**
 * One root of an install: the reference as the operator wrote it and the deployment URL it names.
 * A version reference also carries the Publication it resolved to, whose release the Kernel must
 * find at that URL.
 */
interface ReleaseSource {
  readonly reference: string
  readonly url: string
  readonly publication?: ResolvedVersion
}

/** One reference as written: a deployment URL, or a version the registry resolves. */
type WrittenReference =
  | { readonly kind: 'url'; readonly reference: string }
  | { readonly kind: 'version'; readonly reference: string; readonly version: VersionReference }

/**
 * What the CLI knows of one root before the install: what its URL serves, its origin (named by its
 * version reference, else read from what its URL serves) and the pin the install expects.
 */
interface PlannedRoot {
  readonly source: ReleaseSource
  readonly served: ServedDeployment | undefined
  readonly origin: string | undefined
  readonly expected: Extract<InstalledPin, { readonly kind: 'release' }> | null
}

/**
 * Install every reference in one atomic Kernel operation on the instance Kernel. The syntax
 * decides ([.78896]): a deployment URL is installed as is, without any lookup; a version
 * reference (`<origin>@<major>.<minor>.<patch>[-<pre>]` or `<origin>@<major>.<minor>`) is first
 * translated, once, into the deployment URL and release of one Publication the caller may read in
 * Admin (Résolution [.78020] [.78086]). An Admin that cannot answer fails the version references
 * only, before any Kernel is contacted. An install of URLs alone reads Admin only to propose a
 * compatible version of an installed dependent the pre-check finds broken ([.69634]).
 *
 * The Kernel receives the `release` request, guarded by the release digest each root must serve
 * (the Publication's for a version, the one read from the URL otherwise; [.78352]) and carrying
 * the operator's consent for each root whose issuer it changes (D7).
 */
export async function installByReference(
  references: readonly [string, ...string[]],
  opts: ReferenceInstallOpts,
  dependencies: Partial<ReferenceInstallDependencies> = {},
): Promise<void> {
  const deps = { ...defaultDependencies, ...dependencies }
  if (opts.dryRun) refuseDryRunFlags(opts)
  const consent = issuerChangeConsent(opts.allowIssuerChange, opts.revokePrevious)
  const written = references.map((reference): WrittenReference =>
    isVersionReference(reference)
      ? { kind: 'version', reference, version: admitVersionReference(reference) }
      : { kind: 'url', reference: admitInstallUrl(reference) },
  )
  // The syntax names the origin of a version, so two versions of one origin are refused before
  // Admin is opened; a URL names its origin only once it is read.
  refuseRepeated(
    written.map((entry) => [
      entry.kind === 'url' ? new URL(entry.reference).origin : entry.version.selector.origin,
      entry.reference,
    ]),
  )
  if (opts.token !== undefined && (written.length > 1 || written[0]!.kind !== 'url')) {
    throw new AstraleError(
      'INVALID_FLAG',
      '--token is valid only with a single URL reference.',
      'A delivery token is sent to one deployment; install private Domains one at a time.',
    )
  }
  const operation =
    opts.operation === undefined
      ? deps.createOperationId()
      : acceptDomainOperationId(opts.operation, 'install')
  const saved =
    opts.operation === undefined ? undefined : await findSavedOperation(deps.operations, operation)
  const install =
    saved === undefined
      ? await planning(written, { operation, consent, opts, deps })
      : async ({ session, target, identity }: InstallConnection) => {
          const asked = {
            lifecycle: 'install' as const,
            roots: references,
            flags: installFlags(opts),
            ...sender(target, identity),
          }
          const admitted = admitSavedOperation(saved, asked)
          return 'error' in admitted
            ? admitted
            : sendInstall(session, { saved: admitted }, { opts, deps })
        }
  const failure = await deps
    .withClientSession(opts, install, { principal: 'caller' })
    .catch((error: unknown): InstallFailure => ({ error, render: 'kernel' }))
  if (failure !== undefined) await exitWithInstallFailure(failure, opts, 'install')
}

type InstallConnection = Pick<ConnectionContext, 'session' | 'target' | 'identity'>

/**
 * Resolve the version references through the registry, then plan and send the install in the
 * session of its Instance.
 */
async function planning(
  written: readonly WrittenReference[],
  run: Omit<InstallRun, 'instance' | 'sender'>,
): Promise<(connection: InstallConnection) => Promise<InstallFailure | undefined>> {
  const { opts, deps } = run
  const versions = written.flatMap((entry) => (entry.kind === 'version' ? [entry.version] : []))
  let sources: readonly ReleaseSource[]
  try {
    const resolved =
      versions.length === 0
        ? []
        : await deps.openRegistry(opts, (registry) => resolveVersionReferences(versions, registry))
    let next = 0
    sources = written.map((entry): ReleaseSource => {
      if (entry.kind === 'url') return { reference: entry.reference, url: entry.reference }
      const publication = resolved[next++]!
      return { reference: publication.reference, url: publication.url, publication }
    })
    refuseRepeated(sources.map(({ url, reference }) => [new URL(url).origin, reference]))
  } catch (error) {
    return exitWithInstallFailure(
      { error: registryFailure(error, 'read'), render: 'kernel' },
      opts,
      'install',
    )
  }
  if (!isMachine(opts)) {
    for (const { publication } of sources) {
      if (publication?.yanked === true) {
        log.warn(
          `${publication.origin} ${publication.version} is yanked: ${opts.dryRun ? 'it is accepted' : 'it is installed'} only because ${publication.reference} names it exactly.`,
        )
      }
    }
  }

  return async ({ session, target, identity }) =>
    (opts.dryRun ? askReleases : installReleases)(session, sources, {
      ...run,
      instance: instanceName(opts, target),
      sender: sender(target, identity),
    })
}

/** The flags that contradict one question, answered now, under an operation of its own. */
function refuseDryRunFlags(opts: ReferenceInstallOpts): void {
  const refused =
    opts.mode === 'maintenance'
      ? '--mode maintenance'
      : opts.operation !== undefined
        ? '--operation'
        : opts.wait === false
          ? '--no-wait'
          : undefined
  if (refused !== undefined) {
    throw new AstraleError('INVALID_FLAG', `--dry-run cannot be used with ${refused}.`)
  }
}

/** What every step of one install shares. */
interface InstallRun {
  readonly operation: string
  readonly consent: IssuerChangeConsent
  readonly opts: ReferenceInstallOpts
  readonly deps: ReferenceInstallDependencies
  /** The instance as the operator selected it, for what the install shows. */
  readonly instance: string
  /** The Instance and the identity its saved request names. */
  readonly sender: Pick<SavedInstall, 'instance' | 'identity'>
  /** The plan was already shown: this one is made again without showing it. */
  readonly shown?: true
}

/** The instance an install targets, named as the operator selected it. */
function instanceName(opts: ReferenceInstallOpts, target: ConnectionTarget): string {
  return opts.instance ?? target.slug ?? new URL(target.url).host
}

/** What the install call gives the presentation: the Kernel result and the listing read after it. */
interface InstallOutcome {
  readonly installation: Installation
  readonly result: InstallResult
  readonly after: readonly InstalledRelease[] | undefined
}

/**
 * What an install answers: its outcome, the maintenance session it opened, awaiting Root, or its
 * Execution still running when the command stopped waiting.
 */
type InstallAnswer =
  | InstallOutcome
  | { readonly session: Installation }
  | { readonly running: Installation }

/** A session watch reads the status again at most a second after its last read. */
const WATCH_PAUSE_MS = 1_000
/** What a status read of a session watch has past the command's deadline to come back. */
const WATCH_READ_GRACE_MS = 1_000

/** How long a dry run waits for its answer before it reads its status. */
const FIRST_ANSWER_MS = 1_000

/** One install as it is sent, with what only its plan knows. */
interface InstallPlan {
  readonly saved: SavedInstall
  readonly planned: {
    readonly before: readonly InstalledRelease[]
    readonly precheck: InstallPrecheck
  }
}

/** Plan one install, then send it. */
async function installReleases(
  session: ClientSession,
  sources: readonly ReleaseSource[],
  run: InstallRun,
): Promise<InstallFailure | undefined> {
  const plan = await planInstall(session, sources, run)
  return 'error' in plan ? plan : sendInstall(session, plan, run)
}

/**
 * Plan one install, then ask whether the Kernel would accept it (`--dry-run`). An answer that says
 * nothing of it, because the Instance or its Kernel changed meanwhile, is asked for again from a new
 * plan and under a new operation, {@link DRY_RUN_ASKS} times in all.
 */
async function askReleases(
  session: ClientSession,
  sources: readonly ReleaseSource[],
  run: InstallRun,
): Promise<InstallFailure | undefined> {
  const { opts, deps } = run
  let spent = 0
  for (let ask = 1; ; ask += 1) {
    const plan = await planInstall(
      session,
      sources,
      ask === 1 ? run : { ...run, operation: deps.createOperationId(), shown: true },
    )
    if ('error' in plan) return plan
    const { saved, planned } = plan
    const { wait, options } = commandWait(opts.timeout, spent)
    const began = deps.now()
    const asked = await askInstall(opts, {
      saved,
      ...planned,
      last: ask === DRY_RUN_ASKS,
      recovery: installRecovery(saved, opts),
      guards: installGuards(saved),
      // The first answer is waited for; past it the status is read, which shows a lost run at once.
      call: async (started) => {
        const waitMs = Math.min(wait.waitMs, FIRST_ANSWER_MS)
        const answer = await deps
          .lifecycle(session, started)
          .install(sentRequest(saved, opts, waitMs), options)
        return watchSession(session, answer, began + wait.waitMs, deps)
      },
    })
    if (asked !== 'again') return asked
    spent += deps.now() - began
  }
}

/** Plan one install from what its references serve and what is installed now. */
async function planInstall(
  session: ClientSession,
  sources: readonly ReleaseSource[],
  run: InstallRun,
): Promise<InstallPlan | InstallFailure> {
  const { operation, consent, opts } = run
  const before = await session.schema.installed()
  const machine = isMachine(opts) || run.shown === true
  const knownIssuers = new Map(before.map(({ origin, issuer }) => [origin, issuer]))
  let roots: readonly PlannedRoot[]
  let states: readonly PlannedState[]
  try {
    roots = plannedRoots(sources, await readServed(sources, run.deps, machine, opts.dryRun))
    refuseRepeated(roots.map(({ origin, source }) => [origin, source.reference]))
    refuseUnknownConsentOrigins(consent, roots)
    states = await Promise.all(
      roots.map((root) => plannedState(session, root, before, knownIssuers)),
    )
    for (const [index, { source, served }] of roots.entries()) {
      // A version names its deployment through Admin's registry, so only a URL claims an origin.
      if (
        !machine &&
        source.publication === undefined &&
        states[index]!.change === undefined &&
        served !== undefined &&
        !knownIssuers.has(served.origin)
      ) {
        const notice = firstInstallNotice(served, source.url)
        if (notice !== undefined) log.warn(notice)
      }
    }
  } catch (error) {
    return { error, render: 'input' }
  }
  const changes = states.map(({ change }) => change)
  // The pre-check informs the operator's issuer consent, so it is shown before that prompt.
  // Advisory: a defect anywhere in it reports every root failed and the install is still sent.
  const precheck = await precheckReferences(session, roots, before, changes, run).catch(() =>
    failedPrecheck(roots),
  )
  if (!machine) presentPrecheck(precheck, opts.dryRun)
  try {
    await admitIssuerChanges(
      changes.filter((change): change is IssuerChange => change !== undefined),
      consent,
      machine,
      opts,
    )
  } catch (error) {
    return { error, render: 'input' }
  }
  if (!machine) {
    warnUnreadableConsentOrigins(consent, roots, knownIssuers)
    if (consent.revokePrevious && changes.every((change) => change === undefined)) {
      log.dim('  --revoke-previous: no installed issuer changes, so there is nothing to revoke.')
    }
  }
  // What each root will run on this instance, as that root, and one question when it is new.
  const schedules = precheck.schedules ?? []
  if (!machine) presentSchedules(schedules, run.instance)
  try {
    await confirmSchedules(schedules, {
      subject: installSubject(roots),
      yes: opts.yes === true || opts.dryRun === true,
      machine,
      gate: opts,
      ask: run.deps.ask,
    })
  } catch (error) {
    return { error, render: 'input' }
  }

  return {
    saved: {
      version: 1,
      lifecycle: 'install',
      ...run.sender,
      request: plannedRequest(
        operation,
        opts,
        roots.map(({ source, expected }, index) => ({
          url: source.url,
          digest: expected?.release,
          ...states[index]!,
        })),
        consent,
      ),
      references: plannedReferences(roots, before, changes, consent),
    },
    planned: { before, precheck },
  }
}

/**
 * The one place that makes an install request. Every root carries the revision the plan read for
 * its Domain, `null` when none was installed, so the Kernel refuses the request once that changed
 * instead of installing it late over a newer one. Only a root whose origin the plan could not
 * learn (`undefined`) carries none.
 */
function plannedRequest(
  operation: string,
  opts: ReferenceInstallOpts,
  roots: readonly ({
    readonly url: string
    readonly digest: string | undefined
  } & PlannedState)[],
  consent: IssuerChangeConsent,
): SavedInstall['request'] {
  return {
    operation,
    ...(opts.mode === undefined ? {} : { mode: opts.mode }),
    ...(opts.validationScope === undefined && opts.validationCounts === undefined
      ? {}
      : {
          validation: {
            ...(opts.validationScope === undefined ? {} : { scope: opts.validationScope }),
            ...(opts.validationCounts === undefined ? {} : { counts: opts.validationCounts }),
          },
        }),
    domains: roots.map(({ url, digest, currentRevision, change }) => ({
      release: { url, ...(digest === undefined ? {} : { digest }) },
      ...(currentRevision === undefined ? {} : { currentRevision }),
      ...(change === undefined ? {} : { consent: issuerConsentRequest(change, consent) }),
    })),
  }
}

/**
 * The request as the Kernel receives it, the only one this command sends: with `--dry-run` it always
 * says so, and nothing else in it differs. The delivery token joins it only here, so what is saved
 * never holds it.
 */
function sentRequest(
  { request }: SavedInstall,
  { dryRun, token }: ReferenceInstallOpts,
  waitMs: number,
): InstallRequest {
  return {
    ...request,
    ...(dryRun ? { dryRun: true } : {}),
    waitMs,
    domains: request.domains.map((root) =>
      token === undefined ? root : { ...root, release: { ...root.release, token } },
    ),
  } as unknown as InstallRequest
}

/** What the request expects of the Domains it installs. */
function installGuards({ request, references }: SavedInstall) {
  return {
    revisions: request.domains.flatMap(({ currentRevision }) => currentRevision ?? []),
    releases: request.domains.flatMap(({ release }) => release.digest ?? []),
    consents: consentedOrigins(references),
    addresses: request.domains.map(({ release }) => release.url),
  }
}

/**
 * The commands that ask for this install again. A version is named by the exact one it resolved to:
 * a line could resolve to a newer version meanwhile.
 */
function installRecovery({ request, references }: SavedInstall, opts: ReferenceInstallOpts) {
  return operationRecovery({
    operation: request.operation,
    fresh: installCommand(references.map(exactName), opts, consentedOrigins(references)),
    named: opts.operation !== undefined,
    target: targetFlags(opts),
  })
}

/**
 * Send one install, planned now or saved when its operation was first sent, wait for its outcome
 * and present it. `planned` is what only the plan knows; without it, the request is the saved one.
 */
async function sendInstall(
  session: ClientSession,
  { saved, planned }: Pick<InstallPlan, 'saved'> & Partial<InstallPlan>,
  { opts, deps }: Pick<InstallRun, 'opts' | 'deps'>,
): Promise<InstallFailure | undefined> {
  const { request, references } = saved
  const { operation } = request
  const machine = isMachine(opts)
  const precheck = planned === undefined ? {} : { precheck: planned.precheck }
  // --timeout bounds the whole install, its wait included; --no-wait answers at once.
  const { wait, options } = commandWait(opts.timeout)
  const sent = sentRequest(saved, opts, opts.wait === false ? 0 : wait.waitMs)
  let mismatched: readonly InstallReference[] = []
  const failure = await runInstallCall<InstallAnswer>(opts, {
    label:
      references.length === 1
        ? `Installing domain from ${references[0]!.reference} (operation ${operation})`
        : `Installing ${references.length} domains (operation ${operation})`,
    operations: deps.operations,
    saved,
    again: planned === undefined,
    guards: installGuards(saved),
    recovery: installRecovery(saved, opts),
    call: async (started) => {
      const deadline = deps.now() + wait.waitMs
      let installation: Installation
      try {
        installation = await deps.lifecycle(session, started).install(sent, options)
      } catch (error) {
        // A conflict over the operation refuses this install: the request it names is read only
        // to say which one it is.
        throw await conflictFailure(error, session.schema, options && (() => deadline - deps.now()))
      }
      // A maintenance session drains the Instance, then awaits Root's command: what it asked for.
      if (request.mode === 'maintenance') {
        if (opts.wait !== false) {
          installation = await watchSession(session, installation, deadline, deps)
        }
        if (installation.status.detail?.phase === 'awaiting') return { session: installation }
      }
      if (stillRunning(installation.status)) return { running: installation }
      const result = installationResult(installation)
      return { installation, result, after: await installedAfter(session, machine) }
    },
    outcome: (answer) => ('running' in answer ? 'running' : 'session' in answer ? 'open' : 'known'),
    format: (answer, raw, context) => {
      if ('running' in answer) {
        if (raw) output({ ...runningReport(answer.running, context), ...precheck }, opts)
        else renderRunning(answer.running, context, opts.wait !== false)
        return
      }
      if ('session' in answer) {
        if (raw) output({ ...openSessionReport(answer.session, context), ...precheck }, opts)
        else renderOpenSession(answer.session, context)
        return
      }
      const { installation, result, after } = answer
      const report = installReferences(references, planned?.before, after)
      const moved = report.filter((reference) => {
        const installed = after?.find((entry) => entry.origin === reference.origin)
        return (
          reference.pin !== null &&
          installed !== undefined &&
          !installedAsExpected(installed, reference.pin, reference.url)
        )
      })
      // A recorded outcome is the one of an earlier run: what is installed now can be newer.
      const recorded = context.replayed ?? context.savedRequest === true
      if (!recorded) mismatched = moved
      if (raw) {
        output(
          {
            ...result,
            execution: installation.execution,
            status: installation.status,
            ...answerMembers(context),
            references: report,
            ...precheck,
          } satisfies InstallReport,
          opts,
        )
        return
      }
      presentReferences(report, operation, result)
      log.dim(`  ${completedExecutionLine(installation)}`)
      const replayed = replayLine(context, installation.status)
      if (replayed !== undefined) log.dim(`  ${replayed}`)
      for (const { origin, consent: change, line } of references) {
        if (change === undefined) continue
        log.dim(
          `  ${origin}: issuer ${change.from} -> ${change.to} ` +
            `(${line === 'same' ? 'same line' : 'another line'}; ` +
            `the previous issuer ${change.previous === 'revoke' ? 'is revoked' : 'drains'})`,
        )
      }
      for (const reference of report) {
        if (reference.installed === null && after !== undefined) {
          log.warn(
            `The installation of ${reference.origin ?? reference.reference} is not readable by this identity; its pin was not verified.`,
          )
        }
      }
      if (recorded) {
        for (const { origin, installed } of moved) {
          log.warn(
            `${origin} is now installed from another release (${pinLabel(installed!.pin)}): it changed since this operation ran.`,
          )
        }
      }
    },
  })
  if (failure !== undefined) {
    // Only a refusal that ended this install: beside an unknown outcome, the proposed install could
    // be a second one.
    const ended = failure.lifecycle !== undefined && outcomeKnown(failure.lifecycle, failure.error)
    return ended && predictedRefusal(failure.error) ? { ...failure, ...precheck } : failure
  }
  if (mismatched.length > 0) return { error: pinMismatchError(mismatched), render: 'input' }
  return undefined
}

/**
 * Read what each root's URL serves. A deployment that answers 503 (not serving yet) is read again
 * until {@link NOT_YET_ACTIVE_WINDOW_MS} after the first 503 of the install, a window every root
 * shares. The CLI only reads what the URL serves to guard and report the install; the Kernel reads
 * it again and stays the authority, so an unreadable document is installed without a digest read
 * from it: a version still carries the one its Publication names.
 */
async function readServed(
  sources: readonly ReleaseSource[],
  deps: ReferenceInstallDependencies,
  machine: boolean,
  dryRun = false,
): Promise<readonly (ServedDeployment | undefined)[]> {
  let deadline: number | undefined
  return Promise.all(
    sources.map(async ({ url, publication }) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await deps.readDeployment(url, AbortSignal.timeout(10_000))
        } catch (error) {
          if (error instanceof DeploymentReadError && error.retryable) {
            const now = deps.now()
            deadline ??= now + NOT_YET_ACTIVE_WINDOW_MS
            if (deadline > now) {
              const backoff = Math.min(1_000 * 2 ** Math.min(attempt, 4), 10_000)
              await deps.sleep(Math.min(error.retryAfterMs ?? backoff, deadline - now))
              continue
            }
          }
          if (!machine) {
            log.warn(
              `Could not read what ${url} serves (${error instanceof Error ? error.message : 'unreadable'}) — ` +
                (dryRun
                  ? 'the Kernel reads it itself.'
                  : publication === undefined
                    ? 'installing it without an expected release digest; the installed pin is reported after install.'
                    : `installing it with the release digest ${publication.origin} ${publication.version} names; the Kernel refuses any other release.`),
            )
          }
          return undefined
        }
      }
    }),
  )
}

/**
 * The roots of an install. A version is installed only from a deployment that serves the release
 * its Publication names ([.78352]): a deployment the CLI reads serving another release is refused
 * before anything is sent. A deployment the CLI cannot read is left to the Kernel, which receives
 * the Publication's release digest and refuses any other release.
 */
function plannedRoots(
  sources: readonly ReleaseSource[],
  served: readonly (ServedDeployment | undefined)[],
): readonly PlannedRoot[] {
  return sources.map((source, index) => {
    const { publication } = source
    const deployment = served[index]
    if (
      publication !== undefined &&
      deployment !== undefined &&
      deployment.pin.release !== publication.pin.release
    ) {
      throw new RegistryError(
        'PUBLICATION_RELEASE_MISMATCH',
        `${publication.url} no longer serves the release ${publication.origin} ${publication.version} names (${publication.pin.release}); nothing was installed.`,
        {
          origin: publication.origin,
          version: publication.version,
          url: publication.url,
          expected: publication.pin.release,
          served: deployment.pin.release,
        },
      )
    }
    return {
      source,
      served: deployment,
      origin: publication?.origin ?? deployment?.origin,
      expected: publication?.pin ?? deployment?.pin ?? null,
    }
  })
}

/**
 * What is installed for one root when the install is planned: the revision its request expects
 * there, `null` when none is installed and `undefined` when the root's origin is unknown, and the
 * issuer change installing it makes.
 */
interface PlannedState {
  readonly currentRevision: string | null | undefined
  readonly change?: IssuerChange
}

/**
 * Read what is installed for one root. The installed listing is caller-scoped and omits
 * registrations with no deployment pin, so its omission does not establish a first install: the
 * root's origin is read before consent is planned, without inventing an installed release or
 * broadening access, and the issuer it shows joins `knownIssuers`.
 */
async function plannedState(
  session: ClientSession,
  { source, served, origin }: PlannedRoot,
  before: readonly InstalledRelease[],
  knownIssuers: Map<string, string>,
): Promise<PlannedState> {
  if (origin === undefined) return { currentRevision: undefined }
  const changing = (
    currentRevision: string,
    installed: readonly Pick<InstalledRelease, 'origin' | 'issuer'>[],
  ): PlannedState => {
    const change =
      served === undefined ? undefined : plannedIssuerChange(source.url, served, installed)
    return { currentRevision, ...(change === undefined ? {} : { change }) }
  }
  const listed = before.find((entry) => entry.origin === origin)
  if (listed !== undefined) return changing(listed.revision, before)
  let installed
  try {
    installed = await session.schema.inspect(origin as never)
  } catch (error) {
    if (isAbsentDomain(error)) return { currentRevision: null }
    throw error
  }
  const issuer = installed.release?.identity.issuer
  if (issuer === undefined) return { currentRevision: installed.revision }
  if (served !== undefined) knownIssuers.set(installed.origin, issuer)
  return changing(installed.revision, [{ origin: installed.origin, issuer }])
}

/** What the plan read of each reference, as its report shows it and its saved request keeps it. */
function plannedReferences(
  roots: readonly PlannedRoot[],
  before: readonly InstalledRelease[],
  changes: readonly (IssuerChange | undefined)[],
  consent: IssuerChangeConsent,
): PlannedReference[] {
  return roots.map(({ source, origin, expected }, index) => {
    const change = changes[index]
    const { publication } = source
    return {
      reference: source.reference,
      origin: origin ?? null,
      url: source.url,
      ...(publication === undefined ? {} : { version: publication.version }),
      ...(publication?.yanked === true ? { yanked: true as const } : {}),
      pin: expected,
      previous: installedState(before, origin),
      ...(change === undefined
        ? {}
        : {
            consent: {
              from: change.from,
              to: change.to,
              previous: consent.revokePrevious ? ('revoke' as const) : ('drain' as const),
            },
            line: change.line,
          }),
    }
  })
}

function installedState(
  listing: readonly InstalledRelease[] | undefined,
  origin: string | null | undefined,
): InstalledState | null {
  const installed = listing?.find((entry) => entry.origin === origin)
  return installed === undefined
    ? null
    : { revision: installed.revision, pin: installed.pin, issuer: installed.issuer }
}

/**
 * Join what each reference expected with the installed listing read after. The origin of a
 * deployment the plan could not read is known only now, from the URL that listing names.
 */
function installReferences(
  references: readonly PlannedReference[],
  before: readonly InstalledRelease[] | undefined,
  after: readonly InstalledRelease[] | undefined,
): readonly InstallReference[] {
  return references.map(({ line: _line, ...planned }) => {
    const url = new URL(planned.url).origin
    const origin = planned.origin ?? after?.find((installed) => installed.url === url)?.origin
    return {
      ...planned,
      origin: origin ?? null,
      previous: planned.previous ?? installedState(before, origin),
      installed: installedState(after, origin),
    }
  })
}

/** The origins whose issuer change an install consents to. */
function consentedOrigins(references: readonly PlannedReference[]): readonly string[] {
  return references.flatMap(({ origin, consent }) =>
    origin === null || consent === undefined ? [] : [origin],
  )
}

/** Whether an installation pins what the install expected, from the deployment it named. */
function installedAsExpected(
  installed: InstalledRelease,
  expected: InstalledPin,
  url: string,
): boolean {
  return samePin(expected, installed.pin) && installed.url === new URL(url).origin
}

/**
 * Run the advisory pre-check of one install ([.78239] [.69634]) and, for each broken dependent,
 * read the registry for a compatible version to propose. Only a broken dependent opens the
 * registry, so an install of URLs that the pre-check passes never reads Admin. What the CLI
 * cannot read is reported as skipped or unevaluated, and the install is sent for the Kernel to
 * decide.
 */
async function precheckReferences(
  session: ClientSession,
  roots: readonly PlannedRoot[],
  before: readonly InstalledRelease[],
  changes: readonly (IssuerChange | undefined)[],
  { opts, deps }: InstallRun,
): Promise<InstallPrecheck> {
  const checked = await Promise.all(
    roots.map(async ({ source, served, origin }): Promise<PrecheckRoot> => {
      const skip = (
        reason: Extract<PrecheckRoot, { kind: 'skipped' }>['reason'],
      ): PrecheckRoot => ({
        kind: 'skipped',
        reference: source.reference,
        ...(origin === undefined ? {} : { origin }),
        ...(served === undefined ? {} : { revision: served.revision }),
        reason,
      })
      if (served === undefined) return skip('release-unread')
      try {
        const bundle = await deps.readBundle(
          served.release,
          source.url,
          AbortSignal.timeout(10_000),
          served.bundleLink,
        )
        return {
          kind: 'release',
          reference: source.reference,
          origin: served.origin,
          release: served.release,
          bundle,
        }
      } catch {
        return skip('bundle-unread')
      }
    }),
  )
  const [{ indirect, ...verdict }, schedules] = await Promise.all([
    precheckInstall(checked, before, session.schema),
    precheckSchedules(checked, before, session.schema),
  ])
  // A dependent that breaks on a dependency it reaches only through another Domain has no answer
  // in the registry, so only the others open it.
  const direct = verdict.dependents.filter(({ domain }) => !indirect.has(domain.origin))
  const registered =
    direct.length === 0
      ? []
      : await deps
          .openRegistry(opts, (registry) => proposeDependentVersions(direct, before, registry))
          .catch((error: unknown) => {
            const { code } = registryFailure(error, 'read')
            return uniqueOrigins(direct).map((origin): DependentProposal => ({
              origin,
              kind: 'unread',
              code,
            }))
          })
  const proposals = uniqueOrigins(verdict.dependents).map((origin): DependentProposal => {
    const through = indirect.get(origin)
    return through === undefined
      ? registered.find((proposal) => proposal.origin === origin)!
      : { origin, kind: 'indirect', dependencies: through }
  })
  const versions = proposals.flatMap((proposal) =>
    proposal.kind === 'version' ? [`${proposal.origin}@${proposal.version}`] : [],
  )
  const command =
    proposals.length > 0 && versions.length === proposals.length
      ? installCommand(
          [...roots.map(({ source }) => namedAgain(source)), ...versions],
          opts,
          changes.flatMap((change) => change?.origin ?? []),
        )
      : undefined
  return { ...verdict, proposals, ...(command === undefined ? {} : { command }), schedules }
}

function uniqueOrigins(dependents: InstallPrecheck['dependents']): readonly string[] {
  return [...new Set(dependents.map(({ domain }) => domain.origin))]
}

/** The pre-check of an install it could not run: every root is reported failed, nothing predicted. */
function failedPrecheck(roots: readonly PlannedRoot[]): InstallPrecheck {
  return {
    compared: 0,
    invalid: [],
    dependencies: [],
    dependents: [],
    skipped: roots.map(({ source }) => ({ reference: source.reference, reason: 'failed' })),
    unevaluated: [],
    proposals: [],
  }
}

/**
 * The pre-check for a human, before the install is sent: what the engine predicts the Kernel will
 * refuse, the grouped install that would pass, and what it could not evaluate.
 */
function presentPrecheck(precheck: InstallPrecheck, dryRun = false): void {
  for (const finding of precheck.invalid) {
    log.warn(
      `Pre-check: ${finding.origin} is invalid on the closure it was built against ` +
        `(SCHEMA_ARTIFACT_INVALID): ${issuesLabel(finding)}.`,
    )
  }
  for (const finding of precheck.dependencies) {
    log.warn(
      finding.expected === finding.actual
        ? `Pre-check: ${finding.origin} cannot bind ${finding.dependency} ${shortDigest(finding.actual)}: ${issuesLabel(finding)}.`
        : `Pre-check: ${finding.origin} was built against ${finding.dependency} ${shortDigest(finding.expected)}, ` +
            `which ${shortDigest(finding.actual)} changes: ${issuesLabel(finding)}.`,
    )
  }
  for (const finding of precheck.dependents) {
    log.warn(
      `Pre-check: installing ${finding.dependency} ${shortDigest(finding.actual)} breaks installed ` +
        `${finding.domain.origin}, built against ${shortDigest(finding.expected)}: ${issuesLabel(finding)}.`,
    )
  }
  for (const proposal of precheck.proposals) {
    if (proposal.kind === 'none') {
      // The registry lists each Publication's exact dependency revisions; a version built against
      // others may still hold, and the Kernel decides.
      log.warn(
        `  No published version of ${proposal.origin} is built against the revisions this install brings.`,
      )
    } else if (proposal.kind === 'indirect') {
      log.warn(
        `  No version of ${proposal.origin} is proposed: it reaches ${proposal.dependencies.join(', ')} only through another Domain, and Publications list their direct dependencies only.`,
      )
    } else if (proposal.kind === 'unread') {
      log.dim(
        `  ${proposal.origin}: the registry could not be read (${proposal.code}), so no version is proposed.`,
      )
    } else if (proposal.issuer !== undefined) {
      log.dim(
        `  ${proposal.origin}@${proposal.version} changes its issuer (${proposal.issuer.from} -> ${proposal.issuer.to}): the install asks for that consent, or name it with --allow-issuer-change=${proposal.origin}.`,
      )
    }
  }
  if (precheck.command !== undefined) log.info(`  Proposed grouped install: ${precheck.command}`)
  for (const { reference, reason } of precheck.skipped) {
    log.dim(`  Pre-check skipped ${reference}: ${SKIPPED[reason]}`)
  }
  const count = precheck.unevaluated.length
  if (count > 0) {
    log.dim(
      `  Pre-check could not evaluate ${count === 1 ? '1 Domain' : `${count} Domains`} (${precheck.unevaluated.join(', ')}): ` +
        `${count === 1 ? 'its' : 'their'} installed Schema, or one it imports, is not readable here, or the SDK could not judge it.`,
    )
  }
  // The Kernel's own answer follows a dry run at once.
  if (dryRun) return
  if (
    precheck.invalid.length > 0 ||
    precheck.dependencies.length > 0 ||
    precheck.dependents.length > 0
  ) {
    log.dim('  The pre-check is advisory: the install is sent and the Kernel decides.')
  } else if (precheck.compared > 0) {
    log.dim(
      `  Pre-check: ${precheck.compared === 1 ? '1 Domain holds' : `${precheck.compared} Domains hold`} on what this install leaves; the Kernel checks again.`,
    )
  }
}

const SKIPPED: Readonly<Record<InstallPrecheck['skipped'][number]['reason'], string>> = {
  'release-unread': 'what its deployment serves could not be read.',
  'bundle-unread': 'the Schema Bundle its release names could not be read or is not valid.',
  failed: 'the pre-check failed; the Kernel still checks the install.',
}

/** How many issues a finding describes, as many as a Kernel refusal does; `--json` names all. */
const DESCRIBED = 5

/**
 * The first issues of a finding in words, as the Kernel's refusal states them (`sentences` in
 * `runtime/schema/compatibility/refusal.ts`): a Key that is gone, else what the Domain lacks at which
 * place.
 */
function issuesLabel(finding: {
  readonly issues: InstallPrecheck['invalid'][number]['issues']
  readonly changes?: InstallPrecheck['dependencies'][number]['changes']
}): string {
  const gone = new Set(
    (finding.changes ?? []).filter(({ kind }) => kind === 'missing').map(({ key }) => key),
  )
  const all = [
    ...new Set(
      finding.issues.map(({ code, at, key, message }) =>
        gone.has(key)
          ? `${key} missing`
          : `${key} — ${code} at ${at}: ${message.replace(/\.$/u, '')}`,
      ),
    ),
  ]
  const shown = all.slice(0, DESCRIBED).join('; ')
  return all.length > DESCRIBED ? `${shown}; and ${all.length - DESCRIBED} more` : shown
}

/**
 * An origin named by `--allow-issuer-change=<origin>` must be one this install names; a typo would
 * otherwise consent to nothing. A root whose origin is unknown (an unreadable URL) leaves the
 * check open.
 */
function refuseUnknownConsentOrigins(
  consent: IssuerChangeConsent,
  roots: readonly PlannedRoot[],
): void {
  const origins = roots.map((root) => root.origin)
  if (origins.includes(undefined)) return
  for (const origin of consent.origins) {
    if (!origins.includes(origin)) {
      throw new AstraleError(
        'INVALID_FLAG',
        `--allow-issuer-change=${origin} names no Domain of this install.`,
        `The references serve ${origins.join(', ')}.`,
      )
    }
  }
}

/**
 * An origin named by `--allow-issuer-change=<origin>` that this install names but whose
 * installation the caller cannot read gets no consent: the CLI plans consents from the installed
 * listing and the exact root's installed publication, never from a Kernel refusal. Either the
 * origin is not installed or neither observation exposes its issuer; the operator is told before
 * the send.
 */
function warnUnreadableConsentOrigins(
  consent: IssuerChangeConsent,
  roots: readonly PlannedRoot[],
  knownIssuers: ReadonlyMap<string, string>,
): void {
  for (const origin of consent.origins) {
    if (knownIssuers.has(origin) || !roots.some((root) => root.origin === origin)) continue
    log.warn(
      `--allow-issuer-change=${origin}: ${origin} is not among the installations this identity can read, so no consent is sent. ` +
        'If it is installed, consenting to its issuer change needs read access to its installation.',
    )
  }
}

/**
 * Follow an install until it ends or pauses, or its session awaits Root's command, within `deadline`,
 * at the pace of the Kernel client's `installation.watch`: each status read follows the last one
 * after a quarter of the time watched, never less than that read took nor 1 ms, and never more
 * than a second, so the session is seen within a quarter of the time it took to await. A session
 * first drains the Instance's open work.
 */
async function watchSession(
  session: ClientSession,
  installation: Installation,
  deadline: number,
  deps: Pick<ReferenceInstallDependencies, 'now' | 'sleep'>,
): Promise<Installation> {
  const { execution } = installation
  let { status } = installation
  const started = deps.now()
  let took = 0
  while (stillRunning(status) && status.detail?.phase !== 'awaiting') {
    const now = deps.now()
    const left = deadline - now
    if (left <= 0) break
    await deps.sleep(
      Math.min(WATCH_PAUSE_MS, Math.max(1, took, Math.ceil((now - started) / 4)), left),
    )
    const read = deps.now()
    status = await session.schema.installation.status(execution, {
      timeoutMs: Math.max(1, deadline - read) + WATCH_READ_GRACE_MS,
    })
    took = deps.now() - read
  }
  return { ...installation, status }
}

async function installedAfter(
  session: ClientSession,
  machine: boolean,
): Promise<readonly InstalledRelease[] | undefined> {
  try {
    return await session.schema.installed()
  } catch (error) {
    if (!machine) {
      log.warn(
        `Installed, but the installed releases could not be read back (${error instanceof Error ? error.message : 'unknown failure'}); the pins were not verified.`,
      )
    }
    return undefined
  }
}

/** Admit a reference that names no version: an http(s) URL written as the Kernel reads it. */
function admitInstallUrl(reference: string): string {
  try {
    parseReference(reference)
  } catch (cause) {
    throw new AstraleError(
      'INVALID_DOMAIN_URL',
      (cause as TypeError).message,
      'Write the deployment URL as the Kernel reads it, for example https://crm.acme.dev',
      { cause },
    )
  }
  return reference
}

/**
 * One install pins one release per origin and reads each deployment once: a key (an origin, or a
 * deployment URL's origin) named by several references is refused. An unknown key is skipped.
 */
function refuseRepeated(named: readonly (readonly [string | undefined, string])[]): void {
  const byKey = new Map<string, string[]>()
  for (const [key, reference] of named) {
    if (key !== undefined) byKey.set(key, [...(byKey.get(key) ?? []), reference])
  }
  for (const [key, references] of byKey) {
    if (references.length > 1) {
      throw new AstraleError(
        'DUPLICATE_ORIGIN',
        `${key} is named by several references: ${references.join(', ')}.`,
        'Name each Domain once in one install; keep the reference you mean.',
      )
    }
  }
}

/** What a question about the whole install names: its one root, else how many it installs. */
function installSubject(roots: readonly PlannedRoot[]): string {
  if (roots.length !== 1) return `these ${roots.length} Domains`
  const [{ source, origin }] = roots as [PlannedRoot]
  if (source.publication !== undefined) return exactReference(source.publication)
  return origin ?? source.reference
}

/** A reference as an install names it again: a version by the exact version it resolved to. */
function namedAgain(source: ReleaseSource): string {
  return source.publication === undefined ? source.reference : exactReference(source.publication)
}

/**
 * One `astrale domain install` command line for `references`, with a fresh operation, the target,
 * identity and consents of this install (each change by its origin, never a prompt), and the Admin
 * target when a version reference needs the registry. A credential is only a placeholder in it.
 */
function installCommand(
  references: readonly string[],
  opts: ReferenceInstallOpts,
  consented: readonly string[],
): string {
  const flag = (name: string, value: string | undefined) =>
    value === undefined ? [] : [name, value]
  const admin = !references.some(isVersionReference)
    ? []
    : opts.admin !== undefined
      ? flag('--admin', opts.admin)
      : opts.adminUrl === undefined
        ? []
        : [...flag('--admin-url', opts.adminUrl), ...flag('--domain-issuer', opts.domainIssuer)]
  return shellCommand([
    'astrale',
    'domain',
    'install',
    ...references,
    ...(opts.dryRun ? ['--dry-run'] : []),
    ...flag('--mode', opts.mode),
    ...flag('--validation-scope', opts.validationScope),
    ...flag('--validation-counts', opts.validationCounts),
    ...(opts.wait === false ? ['--no-wait'] : []),
    ...(opts.token === undefined ? [] : ['--token', '<token>']),
    ...consented.map((origin) => `--allow-issuer-change=${origin}`),
    ...(opts.revokePrevious === true ? ['--revoke-previous'] : []),
    ...targetFlags(opts),
    ...flag('--timeout', opts.timeout),
    ...admin,
    ...(references.some(isVersionReference) ? flag('--registry-as', opts.registryAs) : []),
  ])
}

function pinMismatchError(mismatched: readonly InstallReference[]): AstraleError {
  const named = mismatched
    .map(
      (reference) =>
        `${reference.origin} (expected ${pinLabel(reference.pin!)} from ${reference.url})`,
    )
    .join(', ')
  return new AstraleError(
    'INSTALLED_PIN_MISMATCH',
    `The Kernel reports another installed release than the one the install expected: ${named}.`,
    'Another install may have run meanwhile. Read the installed releases with `astrale introspect` and install again.',
  )
}

/**
 * The status of the root installed from `origin`, read from the Kernel's result alone: a committed
 * transition without a previous generation installed it, one with a previous generation replaced
 * it, and a root without a transition did not move. `unknown` when the origin was not readable.
 */
function rootStatus(
  result: InstallResult,
  origin: string | null,
): 'installed' | 'replaced' | 'unchanged' | 'unknown' {
  if (!result.changed) return 'unchanged'
  if (origin === null) return 'unknown'
  const intent = result.receipt.transitions.find(
    (transition) => transition.intent.origin === origin,
  )?.intent
  if (intent === undefined) return 'unchanged'
  if (intent.previous === null) return 'installed'
  return intent.previous.generation === intent.generation?.generation ? 'unchanged' : 'replaced'
}

/**
 * One line per root ([.78492]): its origin, what the install did to it, the version a version
 * reference resolved to, and the release it pins.
 */
function presentReferences(
  references: readonly InstallReference[],
  operation: string,
  result: InstallResult,
): void {
  log.success(
    `${references.length === 1 ? 'Domain' : 'Domains'} ${result.changed ? 'installed' : 'already current'} (operation ${operation})`,
  )
  const width = Math.max(
    ...references.map((reference) => (reference.origin ?? reference.url).length),
  )
  for (const reference of references) {
    const status = rootStatus(result, reference.origin)
    const pin = reference.installed?.pin ?? reference.pin
    const version =
      reference.version === undefined
        ? ''
        : `${chalk.bold(reference.version)}${reference.yanked === true ? chalk.yellow(' (yanked)') : ''} `
    // The listings only detail a replacement: the Kernel's result alone decides the status.
    // A replay reads the listing after its install already moved it: no earlier pin to show.
    const was =
      status === 'replaced' &&
      reference.previous !== null &&
      (pin === null || !samePin(reference.previous.pin, pin))
        ? chalk.dim(` (was ${pinLabel(reference.previous.pin)})`)
        : ''
    console.log(
      `  ${(reference.origin ?? reference.url).padEnd(width)}  ${status.padEnd(9)}  ${version}${pin === null ? chalk.dim('pin not read') : pinLabel(pin)}${was}`,
    )
  }
}

function pinLabel(pin: InstalledPin): string {
  return pin.kind === 'release'
    ? `release ${shortDigest(pin.release)}`
    : `artifact ${shortDigest(pin.artifact)}`
}

function shortDigest(digest: string): string {
  return digest.startsWith('sha256:') ? `sha256:${digest.slice(7, 19)}` : digest
}
