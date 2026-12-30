import type { DeploymentRecordV1 } from '@astrale-os/sdk/deployment/address'

import chalk from 'chalk'

import type { RegistryIndexV1 } from '../../admin/registry'
import type { CommandDefinition } from '../../program/index'
import type { RegistryCommandDependencies, RegistryCommandOpts } from '../domain-registry/shared'

import { registryOrigin } from '../../admin/registry'
import { ADMIN_TARGET_OPTIONS } from '../../lib/admin/target'
import { mapBounded } from '../../lib/concurrency'
import {
  DEPLOYMENT_RECORD_READS,
  readDeploymentRecord,
  type PinnedDeployment,
} from '../../lib/deployment/record'
import { withSpinner } from '../../lib/terminal/log'
import { isMachine } from '../../lib/terminal/output'
import { renderTable } from '../../lib/terminal/table'
import { runRegistryCommand } from '../domain-registry/shared'

/** The SDK version of a deployment whose record declares none, or that has no record to trust. */
export const UNKNOWN_SDK = 'unknown'

interface VersionsDependencies extends RegistryCommandDependencies {
  readonly record?: (pinned: PinnedDeployment) => Promise<DeploymentRecordV1 | undefined>
}

/**
 * The human listing of Résolution [.79737]: version, release digest, the SDK version its
 * deployment was built with, and what keeps it apart. `records` follow the publications' order.
 */
export function versionRows(
  index: RegistryIndexV1,
  records: readonly (DeploymentRecordV1 | undefined)[],
): Array<Record<string, string>> {
  return index.publications.map((publication, position) => ({
    version: publication.version,
    digest: shortDigest(publication.releaseDigest),
    sdk: records[position]?.sdkVersion ?? UNKNOWN_SDK,
    status: [
      publication.version.includes('-') ? 'pre-release' : '',
      publication.yanked ? 'yanked' : '',
    ]
      .filter((token) => token !== '')
      .join(', '),
  }))
}

export function renderVersions(
  index: RegistryIndexV1,
  records: readonly (DeploymentRecordV1 | undefined)[],
): string {
  if (index.publications.length === 0)
    return chalk.dim(`  ${index.origin} has no published version readable by this caller.`)
  return renderTable(versionRows(index, records), {
    showHeader: true,
    columns: [
      { key: 'version', header: 'VERSION', color: chalk.bold },
      { key: 'digest', header: 'RELEASE', color: chalk.dim },
      { key: 'sdk', header: 'SDK' },
      { key: 'status', header: 'STATUS', color: chalk.yellow },
    ],
  })
}

/** Each publication's deployment record, in the index's order. */
function readRecords(
  index: RegistryIndexV1,
  read: NonNullable<VersionsDependencies['record']> = readDeploymentRecord,
): Promise<(DeploymentRecordV1 | undefined)[]> {
  return mapBounded(index.publications, DEPLOYMENT_RECORD_READS, (publication) =>
    read({
      origin: index.origin,
      url: publication.url,
      pin: { release: publication.releaseDigest, build: publication.buildDigest },
    }),
  )
}

/** `sha256:` and the first 12 hex digits: enough to tell releases apart on one screen. */
export function shortDigest(digest: string): string {
  return `${digest.slice(0, 'sha256:'.length + 12)}…`
}

export async function runVersions(
  origin: string,
  opts: RegistryCommandOpts,
  dependencies?: VersionsDependencies,
): Promise<number> {
  return runRegistryCommand({
    opts,
    // An explicit --format asks for the document, on a TTY too (as `presentList` does).
    machine: isMachine(opts) || opts.format !== undefined,
    // `--format yaml` prints the document as YAML (as `output` does); `--json` and `--raw` keep JSON.
    notation: opts.format === 'yaml' && !opts.json && !opts.raw ? 'yaml' : 'json',
    action: 'read',
    admit: () => registryOrigin(origin),
    work: (registry, admitted) => registry.index(admitted),
    // Only the table shows the SDK: the document stays the index as Admin answers it.
    present: async (index) => {
      const records = await withSpinner('Reading deployment records', true, () =>
        readRecords(index, dependencies?.record),
      )
      console.log(renderVersions(index, records))
    },
    ...(dependencies === undefined ? {} : { dependencies }),
  })
}

export default {
  name: 'versions',
  description: 'List the published versions of a Domain in the Admin registry',
  arguments: [
    { name: 'origin', description: 'Domain origin, e.g. issues.astrale.app', required: true },
  ],
  afterHelpText: `
Behavior:
  Reads every Publication of the Domain the caller may read from the Admin
  registry, in one Query with the caller's own credential: versions are
  readable by the Domain's domain_admin and domain_installer holders (a
  User or a Group, CI included). A Fleet whose catalog lists the Domain
  lets its members read the Domain, not its versions. Pre-releases and
  yanked versions are listed; a yanked version is never chosen by a line
  reference such as @1.5.

  A Domain that is absent and one the caller may not read are the same
  answer, REGISTRY_DOMAIN_NOT_FOUND. Nothing is installed or changed.

  The table shows VERSION, RELEASE (release digest), SDK (the SDK version
  the deployment was built with, as its public record declares it, else
  "unknown"; table only) and STATUS (pre-release, yanked) on a TTY.
  --json, --ci, --format or a pipe print one astrale.registry-index
  document (YAML under --format yaml); a refusal prints
  { "error": { "code", "message", "details" } } and exits 1.

Examples:
  $ astrale domain versions issues.astrale.app
  $ astrale domain versions issues.astrale.app --json
  $ astrale domain versions issues.astrale.app --admin-url https://admin.example.com/api --as ci
`,
  options: [...ADMIN_TARGET_OPTIONS],
  action: async (origin: string, opts: RegistryCommandOpts) => {
    const code = await runVersions(origin, opts)
    if (code !== 0) process.exit(code)
  },
} satisfies CommandDefinition
