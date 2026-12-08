/**
 * The Studio's engine: what builds a Domain's bundle for the server. The server decides what a
 * Domain is read from (`readPlan`: its dependencies' state is the server's to know); the engine's
 * host reads it and assembles the bundle.
 *
 * The pool's workers (`./pool`) are started on the first analysis, the CLI's `__studio-engine`
 * mode, or `./worker.ts` with this Bun in direct Studio development. `stopEngine` puts them down.
 * The island host (`DOMAIN_STUDIO_ENGINE=island`) builds the bundle here, a process per read.
 */
import type { IntrospectionPhase } from '../../shared/contracts/runtime'
import type { StudioSchemaBundle } from '../../shared/contracts/schema'
import type { DomainHandle } from '../domain/registry'
import type { IntrospectionTimer } from '../introspect/timing'

import { studioCliCommand } from '../cli'
import { buildBundle, readPlan } from '../introspect/bundle'
import { studioSettings } from '../state/settings'
import { engineKind, engineSize } from './capacity'
import { EnginePool } from './pool'

const WORKER = new URL('./worker.ts', import.meta.url).pathname

let pool: EnginePool | undefined

/** The command that starts one worker: the launching CLI's mode, or this file's worker. */
function workerCommand(): string[] {
  try {
    return studioCliCommand(['__studio-engine'])
  } catch {
    return [process.execPath, WORKER]
  }
}

/** Build a Domain's bundle with the engine's host. */
export async function analyseDomain(
  handle: DomainHandle,
  timing?: IntrospectionTimer,
): Promise<StudioSchemaBundle> {
  if (engineKind() === 'island') return buildBundle(handle, timing)
  const plan = readPlan(handle, timing)
  pool ??= new EnginePool({ command: workerCommand(), size: engineSize() })

  // the time to a free worker counts as the read's, as an island's start does
  let phase: IntrospectionPhase = 'dependencies' in plan ? 'runtime-extract' : 'static-overlay'
  let since = performance.now()
  timing?.enter(phase)
  const close = () => timing?.recordCompletedPhase(phase, performance.now() - since)
  try {
    const bundle = await pool.analyse(handle, plan, {
      timeoutMs: studioSettings().introspectTimeoutMs,
      onPhase: (entered) => {
        if (entered !== 'overlay' || phase === 'static-overlay') return
        close()
        phase = 'static-overlay'
        since = performance.now()
        timing?.enter(phase)
      },
    })
    if (bundle.ir) handle.origin = bundle.ir.domain
    return bundle
  } finally {
    close()
  }
}

/** Put the engine's workers down; the next analysis starts others. */
export function stopEngine(): void {
  pool?.stop()
  pool = undefined
}
