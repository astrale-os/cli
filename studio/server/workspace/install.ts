/**
 * The Studio's installs, and the Domains they bring back.
 *
 * `installDomains` asks for the install of some Domains: it groups them by install root, starts
 * one run per root (or joins the one under way), and says why it left the others. A Domain no
 * lockfile pins is installed only when the reader names it and asks for the lockfile that install
 * writes: never on the Studio's own. When a run ends its Domains are read again; when it fails,
 * every Domain it installs reads `install-failed` until the next run there.
 *
 * `watchDependencies` notices an install made outside the Studio (`pnpm install` in a terminal,
 * a branch switch): each few seconds it compares what each Domain's install looks like on disk,
 * and reads again a Domain whose dependency state changed.
 */
import type { DependencyState, InstallStart } from '../../shared/contracts/dependencies'

import { needsInstall } from '../../shared/contracts/dependencies'
import { broadcast } from '../api/sse'
import {
  clearInstallFailure,
  dependencyFingerprint,
  dependencyState,
  recordInstallFailure,
} from '../domain/dependencies'
import {
  createInstaller,
  installLeftUnpinned,
  installStillDiffers,
  type Installer,
  type InstallerHooks,
} from '../domain/install'
import { allDomains, getDomain } from '../domain/registry'
import { invalidate, rebuildAndAnnounce } from '../introspect/cache'
import { invalidateKernel } from '../introspect/kernel'

/** What the poller last saw of a Domain's install. */
interface Seen {
  installRoot: string
  fingerprint: string
  state: string
}

const seen = new Map<string, Seen>()

function look(root: string, state: DependencyState = dependencyState(root)): Seen {
  return {
    installRoot: state.installRoot,
    fingerprint: dependencyFingerprint(root, state.installRoot),
    state: JSON.stringify(state),
  }
}

/** Read Domains again from scratch, and tell every page. */
function readAgain(ids: Iterable<string>): void {
  invalidateKernel()
  for (const id of ids) {
    const handle = getDomain(id)
    if (!handle) continue
    seen.set(id, look(handle.root))
    invalidate(id, 'all')
    void rebuildAndAnnounce(id, broadcast)
      .then(() => broadcast({ type: 'datasets', domainId: id }))
      .catch((error: unknown) => {
        console.error(`  ✗ ${id}: ${error instanceof Error ? error.message : String(error)}`)
      })
  }
  broadcast({ type: 'project-domains', domains: allDomains().map((domain) => domain.id) })
}

/** The registered Domains installed from `root`. */
const domainsAt = (root: string): string[] =>
  allDomains()
    .filter((handle) => dependencyState(handle.root).installRoot === root)
    .map((handle) => handle.id)

const studioInstallHooks: InstallerHooks = {
  announce: (run) => broadcast({ type: 'install', run }),
  output: (root, lines) => broadcast({ type: 'install-output', root, lines }),
  started: (root) => {
    clearInstallFailure(root)
    broadcast({ type: 'project-domains', domains: allDomains().map((domain) => domain.id) })
  },
  async ended(run, failure) {
    const ids = new Set([...run.domainIds, ...domainsAt(run.root)])
    const stateOf = (id: string) => {
      const handle = getDomain(id)
      const state = handle ? dependencyState(handle.root) : undefined
      return state?.installRoot === run.root ? state : undefined
    }
    const differs = [...ids].some((id) => {
      const state = stateOf(id)
      return state !== undefined && needsInstall(state)
    })
    // a Domain installed to write its lockfile that still has none pinning it
    const unpinned = run.domainIds.some((id) => {
      const state = stateOf(id)
      return state?.status === 'no-lockfile' && !state.installed
    })
    const output = run.output.join('\n')
    const standing =
      failure ??
      (differs ? installStillDiffers(output) : unpinned ? installLeftUnpinned(output) : null)
    if (standing) recordInstallFailure(run.root, standing)
    readAgain(ids)
    return standing
  },
}

export const installer: Installer = createInstaller(studioInstallHooks)

/**
 * Install the dependencies of `domainIds` (every Domain that needs it when none are named): one
 * run per install root. A Domain no lockfile pins is installed only when it is named and
 * `writeLockfile` is set: the install writes its lockfile, which every later one is frozen to.
 * A Domain whose state needs no install, or that Studio may not install for, is skipped with why.
 */
export function installDomains(
  domainIds?: readonly string[],
  { writeLockfile = false }: { writeLockfile?: boolean } = {},
): InstallStart {
  const ids = domainIds ?? allDomains().map((handle) => handle.id)
  const skipped: { domainId: string; reason: string }[] = []
  const byRoot = new Map<string, { state: DependencyState; ids: string[] }>()
  for (const id of ids) {
    const handle = getDomain(id)
    if (!handle) {
      skipped.push({ domainId: id, reason: 'No Domain by this id is open.' })
      continue
    }
    const state = dependencyState(handle.root)
    const writes = writeLockfile && domainIds !== undefined && state.status === 'no-lockfile'
    if (!needsInstall(state) && !writes) {
      if (domainIds) skipped.push({ domainId: id, reason: skipReason(state) })
      continue
    }
    const group = byRoot.get(state.installRoot)
    if (!group) byRoot.set(state.installRoot, { state, ids: [id] })
    else {
      group.ids.push(id)
      // a root that installs a Domain no lockfile pins yet runs the install that writes it
      if (writes) group.state = state
    }
  }
  const runs = [...byRoot.values()].map(({ state, ids: group }) =>
    installer.install(state.command, group),
  )
  return { runs, skipped }
}

function skipReason(state: DependencyState): string {
  if (state.status === 'no-lockfile') {
    return 'No pnpm-lock.yaml pins its dependencies: Studio installs them only when asked to write one.'
  }
  return 'Its dependencies are installed as its lockfile pins.'
}

/** How often the poller looks at each Domain's install. */
const DEPENDENCY_POLL_MS = 2_000

/**
 * Read again each Domain whose dependency state changed on disk, outside a Studio install. Runs
 * until the server ends; answers a stop.
 */
export function watchDependencies(intervalMs = DEPENDENCY_POLL_MS): () => void {
  const tick = () => {
    const changed: string[] = []
    for (const handle of allDomains()) {
      const before = seen.get(handle.id)
      if (!before) {
        seen.set(handle.id, look(handle.root))
        continue
      }
      // the run under way reads its Domains again when it ends
      if (installer.run(before.installRoot)?.status === 'running') continue
      if (dependencyFingerprint(handle.root, before.installRoot) === before.fingerprint) continue
      const now = look(handle.root)
      seen.set(handle.id, now)
      if (now.state !== before.state) changed.push(handle.id)
    }
    for (const id of seen.keys()) if (!getDomain(id)) seen.delete(id)
    if (changed.length > 0) readAgain(changed)
  }
  const timer = setInterval(tick, intervalMs)
  timer.unref?.()
  tick()
  return () => clearInterval(timer)
}
