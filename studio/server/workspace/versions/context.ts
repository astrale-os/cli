/**
 * Everything the Project-level modules reach outside themselves, as one injectable value: the
 * Admin registry, the Domain's own commands and git, the versions island, the Project's Domains
 * and their bundles, the facts kept on this machine, a scratch directory, the pages listening, and
 * the clock. Routes use the default context; tests pass fakes, so no test ever starts a real
 * command or reaches the network.
 */
import { rmSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DeploymentReader } from '../../../../src/admin/registry/deployment'
import type { StudioSchemaBundle } from '../../../shared/contracts/schema'
import type { DomainHandle } from '../../domain/registry'
import type { DiskStore } from '../../reads/disk-store'
import type { IslandRequest } from './island'
import type { RegistryPort } from './registry/port'

import { broadcast } from '../../api/sse'
import { allDomains, getDomain } from '../../domain/registry'
import { getBundle } from '../../introspect/cache'
import { captureProcess, type ChildRunner } from '../../process'
import { createDiskStore } from '../../reads/disk-store'
import { studioCache } from '../../state/home'
import { runIsland } from './island-runner'
import { createCliSessionRegistry } from './registry/cli-session'

declare const __ASTRALE_BUNDLED__: true | undefined

/** Answers one versions-island request with the SDK installed in `request.projectRoot`. */
type IslandRunner = (request: IslandRequest, timeoutMs: number) => Promise<unknown>

export interface VersionsContext {
  /** The Admin registry, asked through the caller's own CLI session. */
  registry: RegistryPort
  /** How a published deployment's `release.json` is read: one bounded GET each. */
  deployment: DeploymentReader
  /** Runs a command to completion, such as `git` or the Domain's own `astrale-domain`. */
  run: ChildRunner
  island: IslandRunner
  domains(): DomainHandle[]
  domain(id: string): DomainHandle | undefined
  /** The Domain's Studio bundle; `rebuild` reads its sources again. */
  bundle(id: string, rebuild?: boolean): Promise<StudioSchemaBundle | null>
  /** Facts that never change, kept on this machine for every Studio process. */
  store: DiskStore
  /** A directory this process owns, for downloaded Publication bundles, removed at its exit. */
  scratch(): Promise<string>
  /** Whether this Studio's Publish route may start a Publish: `publishSwitchOf`. */
  publishing(): boolean
  /** Tells every page the Project read holds a new answer. */
  announce(): void
  now(): number
}

/**
 * `ASTRALE_STUDIO_PUBLISH`, read strictly. Unset or `on`: the Studio's Publish route may start a
 * Publish. `off`: that route refuses every Publish (`publish-disabled`). Anything else — `OFF`,
 * `0`, `false`, an empty value — is no answer, and the Studio does not start on it rather than
 * guess which was meant.
 *
 * It covers the Studio's own Publish route, and only it. It does not cover the agent: an agent
 * turn runs commands with your own access and your own CLI sign-in (as the agent access level
 * lets it), so an agent can publish from a Studio started with `off`.
 */
export function publishSwitchOf(
  value: string | undefined,
): { readonly publishing: boolean } | { readonly problem: string } {
  if (value === undefined || value === 'on') return { publishing: true }
  if (value === 'off') return { publishing: false }
  return {
    problem: `ASTRALE_STUDIO_PUBLISH is ${JSON.stringify(value)}, and it is either on or off (unset is on): the Studio does not start on another value.`,
  }
}

/**
 * The registry module an E2E run names in `DOMAIN_STUDIO_REGISTRY`. Only a run from source reads
 * it: a build of the CLI defines `__ASTRALE_BUNDLED__`, so the read and the variable's name are
 * left out of it, and nothing in a shipped binary loads a module named by the environment.
 */
const registryAdapter =
  typeof __ASTRALE_BUNDLED__ === 'undefined' ? process.env.DOMAIN_STUDIO_REGISTRY : undefined

/**
 * The registry this Studio reads: the CLI's Admin session, in this process. An E2E run names a
 * module (`registryAdapter`) whose `adaptRegistry(port)` answers the origins it serves and hands
 * every other read to that session, as it does `DOMAIN_STUDIO_CLI_DESCRIPTOR` for commands.
 */
function studioRegistry(): RegistryPort {
  const session = createCliSessionRegistry()
  const adapter = registryAdapter
  if (!adapter) return session
  let adapted: Promise<RegistryPort> | undefined
  const port = () =>
    (adapted ??= import(adapter).then(
      (module: { adaptRegistry(port: RegistryPort): RegistryPort }) =>
        module.adaptRegistry(session),
    ))
  return {
    indexes: async (origins) => (await port()).indexes(origins),
    bundle: async (origin, version, file) => (await port()).bundle(origin, version, file),
    domains: async () => (await port()).domains(),
  }
}

/** How long a deployment has to answer a read of its release, body included. */
const DEPLOYMENT_MS = 10_000

/**
 * How this Studio reads what a deployment serves: the network, bounded. An E2E run's registry
 * module (`registryAdapter`) may answer it instead (`fetchDeployment`), for the deployments of the
 * Publications it serves.
 */
function studioDeployments(): DeploymentReader {
  const adapter = registryAdapter
  let adapted: Promise<DeploymentReader['fetch']> | undefined
  const fetchOf = () =>
    (adapted ??= adapter
      ? import(adapter).then(
          (module: { fetchDeployment?: DeploymentReader['fetch'] }) =>
            module.fetchDeployment ?? fetch,
        )
      : Promise.resolve(fetch))
  return { fetch: async (input, init) => (await fetchOf())(input, init), timeoutMs: DEPLOYMENT_MS }
}

let scratchDirectory: Promise<string> | undefined

/** How many bytes of facts this machine keeps at most. */
const STORE_BOUND = 256 * 1024 * 1024

export const defaultVersionsContext: VersionsContext = {
  registry: studioRegistry(),
  deployment: studioDeployments(),
  // A Studio started by a Bun that is the `astrale` binary (`BUN_BE_BUN=1`) hands that down, and
  // the `astrale` the platform tooling starts would then answer as Bun.
  run: (command, options) =>
    captureProcess(command, { ...options, env: { ...options.env, BUN_BE_BUN: '0' } }),
  island: runIsland,
  domains: allDomains,
  domain: getDomain,
  bundle: (id, rebuild = false) => getBundle(id, rebuild),
  store: createDiskStore({ root: join(studioCache(), 'facts'), bound: STORE_BOUND }),
  scratch: () =>
    (scratchDirectory ??= mkdtemp(join(tmpdir(), 'astrale-studio-publications-')).then(
      (directory) => {
        // Fetched bundles live exactly as long as the process that verified them.
        process.once('exit', () => rmSync(directory, { recursive: true, force: true }))
        return directory
      },
      (error: unknown) => {
        scratchDirectory = undefined
        throw error
      },
    )),
  // a value the start refused cannot reach here; were it changed since, it publishes nothing
  publishing: () => {
    const publish = publishSwitchOf(process.env.ASTRALE_STUDIO_PUBLISH)
    return 'publishing' in publish && publish.publishing
  },
  announce: announceProject,
  now: Date.now,
}

/** How long answers that land together wait to be announced as one. */
const ANNOUNCE_MS = 50
let announcing: ReturnType<typeof setTimeout> | undefined

function announceProject(): void {
  announcing ??= setTimeout(() => {
    announcing = undefined
    broadcast({ type: 'project' })
  }, ANNOUNCE_MS)
}
