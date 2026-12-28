import type { InstalledPin, InstalledRelease } from '@astrale-os/sdk/client/schema'
import type { DeploymentRecordV1 } from '@astrale-os/sdk/deployment/address'

import { acceptVersion, deploymentName } from '@astrale-os/sdk/versioning'
import chalk from 'chalk'

import type { AdminRegistryApi, PublicationSummaryV1 } from '../../admin/registry'
import type { AdminConnectionOptions, ConnectionContext, KernelCommandOpts } from '../../connection'
import type { AdminTargetCommandOpts } from '../../lib/admin/target'

import { compareVersions, connectAdminRegistry } from '../../admin/registry'
import { adminSessionOptions, withAdminClientSession, withClientSession } from '../../connection'
import { DefaultIdentityError } from '../../errors'
import { mapBounded } from '../../lib/concurrency'
import {
  DEPLOYMENT_RECORD_READS,
  readDeploymentRecord,
  type PinnedDeployment,
} from '../../lib/deployment/record'
import { renderTable } from '../../lib/terminal/table'
import {
  describeCompatibility,
  kernelCompatibility,
  readCompatibility,
  type DomainCompatibility,
} from './compatibility'
import { shortDigest, UNKNOWN_SDK } from './versions'

/**
 * What runs on one instance (Résolution [.79716] [.80228], overview [.112991]), as `astrale domain
 * list -i <instance> --json` prints it (CT24): the digest comes from the Kernel pin, the version
 * from the Admin registry, the name of a preview and the SDK version from its deployment record.
 */
export interface InstalledListV1 {
  readonly format: 'astrale.installed-list'
  readonly version: 1
  /** The instance Kernel URL that answered the listing. */
  readonly kernel: string
  /**
   * Always true: the Kernel lists only the ready installations pinned to a deployment that the
   * caller can read (AM-83, AM-84) and its answer carries no completeness marker, so an origin
   * absent from `domains` is unknown, never "not installed". Built-in and local Domains are never
   * listed.
   */
  readonly partial: boolean
  /**
   * Present when the registry was not read, as this machine has no identity to read it as: an absent
   * `version` or `available` is then unknown.
   */
  readonly registry?: 'unread'
  readonly domains: readonly InstalledDomainV1[]
}

interface InstalledDomainV1 {
  readonly origin: string
  readonly revision: string
  readonly issuer: string
  /** The deployment URL; absent for a local install, pinned to a stored artifact. */
  readonly url?: string
  readonly pin: InstalledPin
  /**
   * The registry version naming this exact release (`1.5.0`), else the version naming the same
   * build from the same origin and issuer, in the deployment's environment (`1.5.0 · staging`).
   * A build digest alone never names a version (AM-73).
   */
  readonly version?: string
  /**
   * The deployment's name, printed verbatim (AM-57): the version naming it, else the CT28
   * `deploymentName` of its record (`1.4.2 + 7 commits · a1b2c3d · staging`); `unknown` for a
   * release no Publication and no record names; `local` for a stored artifact.
   */
  readonly name: string
  /** The SDK version the deployment was built with, when its record declares it. */
  readonly sdkVersion?: string
  /** The highest stable, non-yanked version above the installed one, when one is known. */
  readonly available?: string
  /**
   * The Domain Node's `compatibility`, as the Kernel records it (kernel#2265); absent when the Node
   * records none or the caller cannot read it.
   */
  readonly compatibility?: DomainCompatibility
}

/** The name of a release pin that neither a Publication nor a record names. */
const UNKNOWN_NAME = 'unknown'
/** The name of a local install: its stored artifact names no deployment. */
const LOCAL_NAME = 'local'

/**
 * Describe one installation from the Publications of its origin the caller can read and the
 * record of its deployment, when one was admitted for it. Only a Publication naming the exact
 * release, or naming the same build from the same issuer, names the deployment: a tenant of a
 * frozen Services Worker can declare any build digest, so a build named by another issuer is never
 * taken as this one (AM-73).
 */
export function describeInstalled(
  installed: InstalledRelease,
  publications: readonly PublicationSummaryV1[],
  record: DeploymentRecordV1 | undefined,
  compatibility?: DomainCompatibility,
): InstalledDomainV1 {
  const base = {
    origin: installed.origin,
    revision: installed.revision,
    issuer: installed.issuer,
    ...(installed.url === undefined ? {} : { url: installed.url }),
    pin: installed.pin,
    ...(compatibility === undefined ? {} : { compatibility }),
  }
  const pin = installed.pin
  if (pin.kind === 'artifact') return Object.freeze({ ...base, name: LOCAL_NAME })
  const exact = publications.filter((entry) => entry.releaseDigest === pin.release)
  const sameBuild =
    exact.length > 0
      ? []
      : publications.filter(
          (entry) => entry.buildDigest === pin.build && sameIssuer(entry.url, installed.issuer),
        )
  const naming = exact.length > 0 ? exact : sameBuild
  const named = highestVersion(naming)
  const deployment = {
    // Without a record the environment is unknown: deploymentName renders it `?`.
    environment: record?.environment ?? '',
    releaseDigest: pin.release,
    buildDigest: pin.build,
    commit: record?.commit ?? null,
  }
  const version = named === undefined ? undefined : deploymentName(deployment, naming)
  const name = version ?? (record === undefined ? UNKNOWN_NAME : deploymentName(record, []))
  const floor = named ?? baseVersion(record)
  const available = floor === undefined ? undefined : availableAbove(publications, floor)
  return Object.freeze({
    ...base,
    ...(version === undefined ? {} : { version }),
    name,
    ...(record?.sdkVersion === undefined ? {} : { sdkVersion: record.sdkVersion }),
    ...(available === undefined ? {} : { available }),
  })
}

/**
 * The highest version naming a deployment when several do: the highest not yanked, else the
 * highest yanked (AM-41), by SemVer precedence.
 */
function highestVersion(publications: readonly PublicationSummaryV1[]): string | undefined {
  const highest = (yanked: boolean) =>
    publications
      .filter((entry) => entry.yanked === yanked)
      .map((entry) => entry.version)
      .sort(compareVersions)
      .at(-1)
  return highest(false) ?? highest(true)
}

/**
 * The release a preview was built after, as its record declares it: only a canonical version
 * counts, as only a canonical one enters its name (AM-41).
 */
function baseVersion(record: DeploymentRecordV1 | undefined): string | undefined {
  const version = record?.commit?.base?.version
  if (version === undefined) return undefined
  try {
    return acceptVersion(version)
  } catch {
    return undefined
  }
}

/** The highest stable, non-yanked Publication strictly above `floor`. */
function availableAbove(
  publications: readonly PublicationSummaryV1[],
  floor: string,
): string | undefined {
  return publications
    .filter((entry) => !entry.yanked && !entry.version.includes('-'))
    .map((entry) => entry.version)
    .filter((version) => compareVersions(version, floor) > 0)
    .sort(compareVersions)
    .at(-1)
}

/** Whether a Publication's deployment URL is the installation's issuer: one deployment, one issuer. */
function sameIssuer(deploymentUrl: string, issuer: string): boolean {
  try {
    return issuerKey(deploymentUrl) === issuerKey(issuer)
  } catch {
    return false
  }
}

function issuerKey(input: string): string {
  const url = new URL(input)
  return `${url.origin}${url.pathname.replace(/\/+$/u, '')}`
}

export interface InstalledListDependencies {
  /**
   * Read the installed releases on the selected instance Kernel, and the `compatibility` each one's
   * Domain Node records, by origin.
   */
  readonly installed: (opts: KernelCommandOpts) => Promise<{
    readonly kernel: string
    readonly releases: readonly InstalledRelease[]
    readonly compatibility: ReadonlyMap<string, DomainCompatibility>
  }>
  /**
   * Open the Admin registry as the caller, with the options `adminSessionOptions` keeps: never the
   * instance target, its `--creds` or `--anonymous`.
   */
  readonly registry: <Value>(
    opts: AdminConnectionOptions,
    work: (registry: AdminRegistryApi) => Promise<Value>,
  ) => Promise<Value>
  readonly record: (pinned: PinnedDeployment) => Promise<DeploymentRecordV1 | undefined>
}

const defaultDependencies: InstalledListDependencies = Object.freeze({
  installed: (opts: KernelCommandOpts) =>
    withClientSession(opts, async (context: ConnectionContext) => {
      const releases = await context.session.schema.installed()
      const origins = releases.map((entry) => entry.origin)
      return {
        kernel: context.target.url,
        releases,
        compatibility: await readCompatibility(context.graph, origins),
      }
    }),
  registry: <Value>(
    opts: AdminConnectionOptions,
    work: (registry: AdminRegistryApi) => Promise<Value>,
  ) => withAdminClientSession(opts, async (context) => work(connectAdminRegistry(context))),
  record: (pinned: PinnedDeployment) => readDeploymentRecord(pinned),
})

/**
 * List what runs on the instance `-i`/`--url` selects. The Kernel listing comes first and decides
 * the rows; Admin is opened only when a release pin needs a version, and every deployment record
 * is read from its own dispatcher. A Kernel without the listing (before K14, such as the 1Pact Host
 * on beta.117) is refused before Admin or any deployment is contacted. A registry read that fails
 * fails the listing: versions are never silently dropped. An origin the caller cannot read in the
 * registry, or that is not registered, has no version. Only a machine without any identity, whose
 * caller is known to the instance alone (`--creds`, `--anonymous`), gets the listing without the
 * registry, and the listing says so.
 */
export async function listInstalled(
  opts: KernelCommandOpts & AdminTargetCommandOpts,
  dependencies: Partial<InstalledListDependencies> = {},
): Promise<InstalledListV1> {
  const deps = { ...defaultDependencies, ...dependencies }
  const { kernel, releases, compatibility } = await deps.installed(opts)
  const deployed = releases.filter((entry) => entry.pin.kind === 'release')
  // The Kernel lists a deployment URL exactly for a release pin.
  const recordOf = async ({ origin, url, pin }: InstalledRelease) =>
    pin.kind === 'release' && url !== undefined ? deps.record({ origin, url, pin }) : undefined
  const origins = [...new Set(deployed.map((entry) => entry.origin))]
  const [publications, records] = await Promise.all([
    origins.length === 0
      ? new Map<string, readonly PublicationSummaryV1[]>()
      : deps
          .registry(adminSessionOptions(opts), (registry) => registry.publications(origins))
          .catch((error: unknown) => {
            if (opts.as === undefined && noIdentity(error)) return undefined
            throw error
          }),
    mapBounded(
      deployed,
      DEPLOYMENT_RECORD_READS,
      async (entry) => [entry, await recordOf(entry)] as const,
    ),
  ])
  const recorded = new Map<InstalledRelease, DeploymentRecordV1 | undefined>(records)
  return Object.freeze({
    format: 'astrale.installed-list',
    version: 1,
    kernel,
    partial: true,
    ...(publications === undefined ? { registry: 'unread' as const } : {}),
    domains: Object.freeze(
      releases.map((entry) =>
        describeInstalled(
          entry,
          publications?.get(entry.origin) ?? [],
          recorded.get(entry),
          compatibility.get(entry.origin),
        ),
      ),
    ),
  })
}

/** Whether a read failed only because this machine has no identity at all to make it as. */
function noIdentity(error: unknown): boolean {
  return error instanceof DefaultIdentityError && error.missing === 'none'
}

/**
 * The human listing of Résolution [.79737]: ORIGIN, VERSION, DIGEST, SDK and AVAILABLE, then KERNEL,
 * the Kernel's recorded judgment of the Domain (kernel#2265).
 */
export function installedRows(list: InstalledListV1): Array<Record<string, string>> {
  return list.domains.map((domain) => ({
    origin: domain.origin,
    version: domain.version ?? domain.name,
    digest: shortDigest(domain.pin.kind === 'release' ? domain.pin.release : domain.pin.artifact),
    sdk: domain.sdkVersion ?? UNKNOWN_SDK,
    available: domain.available ?? '—',
    kernel: describeCompatibility(domain.compatibility),
  }))
}

export function renderInstalled(list: InstalledListV1): string {
  // An incompatible Domain stands out; a Domain with no recorded judgment recedes.
  const rows = installedRows(list).map((row, index) => {
    const status = kernelCompatibility(list.domains[index]?.compatibility)?.status
    const kernel = row.kernel ?? ''
    if (status === 'compatible') return row
    return { ...row, kernel: status === 'incompatible' ? chalk.red(kernel) : chalk.dim(kernel) }
  })
  const table =
    list.domains.length === 0
      ? chalk.dim('  No installed Domain is readable by this caller.')
      : renderTable(rows, {
          showHeader: true,
          columns: [
            { key: 'origin', header: 'ORIGIN', color: chalk.cyan },
            { key: 'version', header: 'VERSION', color: chalk.bold },
            { key: 'digest', header: 'DIGEST', color: chalk.dim },
            { key: 'sdk', header: 'SDK' },
            { key: 'available', header: 'AVAILABLE' },
            { key: 'kernel', header: 'KERNEL' },
          ],
        })
  const unread =
    list.registry === undefined
      ? ''
      : `\n${chalk.dim('  The registry was not read, so versions can be missing: this machine has no identity to read it as. Sign in: astrale auth login')}`
  return `${table}${unread}\n${chalk.dim(
    '  Only installations this caller can read are listed; built-in and local Domains never are.',
  )}`
}
