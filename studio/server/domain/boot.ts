import type { DependencyState } from '../../shared/contracts/dependencies'
import type { DomainHandle } from './registry'

/**
 * Bring a single domain online: prepare its `.domain-studio` dir,
 * warm its bundle, seed the baseline, and start watching its files. Used by BOTH
 * the startup scan (index.ts) and the live workspace watcher (workspace/watch.ts),
 * so a domain added while the studio is running boots in exactly the same way as
 * one present at launch.
 */
import { getBundle } from '../introspect/cache'
import { seedBaseline } from '../state/baseline'
import { initDotDir } from '../state/store'
import { dependencyState } from './dependencies'
import { declaredOrigin } from './registry'
import { watchDomain } from './watch'

interface BootedDomain {
  origin: string
  dependencies: DependencyState
  /** identifies the render this boot produced, so clients can be told it landed */
  renderFingerprint: string
  /** stops the domain's file watcher */
  stop: () => void
}

/** Initialize + start watching one domain. Returns its origin + a stop handle. */
export async function bootDomain(
  handle: DomainHandle,
  /** Startup indexing: yields the thread to anyone actually reading. */
  options: { background?: boolean } = {},
): Promise<BootedDomain> {
  initDotDir(handle.root)
  const bundle = await getBundle(
    handle.id,
    false,
    options.background === true ? 'background' : 'reader',
  )
  seedBaseline(handle, bundle)
  // unread, it is named by the origin its sources declare; its first read replaces it
  if (!bundle?.ir && handle.origin === undefined)
    handle.origin = declaredOrigin(handle) ?? undefined
  const stop = watchDomain(handle)
  return {
    origin: bundle?.ir?.domain ?? handle.origin ?? handle.id,
    dependencies: dependencyState(handle.root),
    renderFingerprint: bundle?.renderFingerprint ?? 'sha-none',
    stop,
  }
}
