import { broadcast } from '../api/sse'
import { bootDomain } from '../domain/boot'
import { allDomains, isDomainDir, unregisterDomain } from '../domain/registry'
/**
 * Keeps the domain registry in sync with the workspace while
 * the studio is running. A domain dropped in (or one whose config + Domain definition
 * schema binding just became complete) is registered, booted, and announced over
 * SSE; one whose composition vanished is unregistered. It reuses
 * `scanWorkspace` (detection) + `bootDomain` (lifecycle), so there is no second
 * source of truth for "what is a domain" or "how a domain comes online".
 *
 * It RE-SCANS on a timer rather than watching the tree. Watching meant a recursive
 * chokidar over the whole workspace: on a real monorepo that is four thousand
 * directory watchers, and registering them starved the event loop for a minute and
 * a half — the studio's port was open that whole time and answered nothing. A scan
 * is the same walk detection already does at boot, costs about a tenth of a second,
 * and the thing it is watching for — a domain appearing on disk from somewhere
 * other than Studio — is rare and in no hurry. `create new` never waits on this: it
 * registers and boots the domain it just scaffolded itself (see workspace/create).
 */
import { invalidate } from '../introspect/cache'
import { scanWorkspace } from './scan'

/** How often the workspace is re-read for domains that appeared or vanished. */
const WORKSPACE_RESCAN_MS = 15_000

/** A workspace being watched. */
export interface WorkspaceWatch {
  /** Stops it: once it answers, it registers and boots nothing more. */
  stop(): Promise<void>
  /** Reads the workspace again now, unless a reading is under way. */
  rescan(): void
}

/**
 * Watch `root` for domains appearing/disappearing.
 * @param stoppers shared `domainId → file-watcher stop` map. The startup scan seeds
 *   it (via bootDomain); this watcher keeps it in sync as domains come and go.
 */
export function watchWorkspace(root: string, stoppers: Map<string, () => void>): WorkspaceWatch {
  let running: Promise<void> | undefined
  let stopped = false

  const reconcile = async () => {
    const previous = new Map(allDomains().map((domain) => [domain.id, domain]))
    const before = new Set(previous.keys())
    let refreshed = false

    // 1. drop domains whose Domain definition vanished.
    for (const h of allDomains()) {
      if (stopped) return
      if (isDomainDir(h.root)) continue
      stoppers.get(h.id)?.()
      stoppers.delete(h.id)
      unregisterDomain(h.id)
      console.log(`  Domain Studio — domain removed: ${h.id}`)
    }

    // 2. Register + boot new domains. If the Domain definition now selects another Schema
    //    module, replace the old per-domain watcher and invalidate its cached bundle.
    if (stopped) return
    for (const h of scanWorkspace(root)) {
      if (stopped) return
      const prior = previous.get(h.id)
      if (prior && prior !== h) {
        stoppers.get(h.id)?.()
        stoppers.delete(h.id)
        invalidate(h.id, 'all')
        refreshed = true
      }
      if (stoppers.has(h.id)) continue
      const { origin, stop } = await bootDomain(h)
      stoppers.set(h.id, stop)
      console.log(`  Domain Studio — domain added: ${origin} (${h.id})`)
    }

    // 3. announce if the set changed → clients refetch /api/project/domains
    const after = new Set(allDomains().map((d) => d.id))
    if (refreshed || before.size !== after.size || [...after].some((id) => !before.has(id))) {
      broadcast({ type: 'project-domains', domains: [...after] })
    }
  }

  // Never overlap: a reconcile boots domains, which is async and can outlast a tick.
  const run = () => {
    if (running || stopped) return
    running = reconcile()
      .catch((e) => console.error('  Domain Studio — workspace reconcile failed:', e))
      .finally(() => {
        running = undefined
      })
  }

  const timer = setInterval(run, WORKSPACE_RESCAN_MS)
  timer.unref?.() // a periodic scan must never be the reason the process stays alive
  return {
    // Stopping waits for a reconcile under way, which gives up at its next step: once it answers,
    // this watcher registers and boots nothing more.
    async stop() {
      stopped = true
      clearInterval(timer)
      await running
    },
    rescan: run,
  }
}
