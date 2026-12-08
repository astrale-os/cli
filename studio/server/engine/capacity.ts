/**
 * How the Studio's engine runs, and how wide.
 *
 * - `DOMAIN_STUDIO_ENGINE=island` reads each Domain's Schema in a process of its own and builds
 *   its overlay on the server's thread, as the Studio did before its engine had workers. Any
 *   other value, or none, runs the engine's pool of workers. Either host builds the same bundle.
 * - The pool runs a worker per two cores, `MOST_WORKERS` at most, and no more workers than the
 *   memory available holds at `WORKER_BUDGET_BYTES` each. `DOMAIN_STUDIO_CONCURRENCY` names
 *   another positive number (the bench's constrained run sets one, as a machine with few cores
 *   would want). The island host runs two reads at once, unless that names another.
 *
 * The environment is read on each call; the machine once, when the engine is first sized.
 */
import { execFileSync } from 'node:child_process'
import { availableParallelism, freemem, totalmem } from 'node:os'

export type EngineKind = 'pool' | 'island'

/**
 * What one engine worker is planned to hold: its runtime, a Domain's build and its overlay. A
 * worker reading the bench's Domains one after the other holds 400 to 600 MB.
 */
export const WORKER_BUDGET_BYTES = 768 * 1024 * 1024

/**
 * The most workers the pool runs. A worker keeps about two cores busy while it analyses (its own
 * thread, the bundler's and the collector's), and each one started spends about 3.5 s of CPU
 * before it reads at full speed. In the bench's cold launch of 24 Domains, more than four
 * workers did not index sooner; each one more cost about 6 s of CPU.
 */
export const MOST_WORKERS = 4

export function engineKind(env: NodeJS.ProcessEnv = process.env): EngineKind {
  return env.DOMAIN_STUDIO_ENGINE === 'island' ? 'island' : 'pool'
}

let machine: number | undefined

/** How many Domains the engine analyses at once. */
export function engineSize(env: NodeJS.ProcessEnv = process.env): number {
  const asked = Number(env.DOMAIN_STUDIO_CONCURRENCY)
  if (env.DOMAIN_STUDIO_CONCURRENCY !== undefined && Number.isInteger(asked) && asked >= 1) {
    return asked
  }
  if (engineKind(env) === 'island') return 2
  machine ??= poolSize(availableParallelism(), availableMemory())
  return machine
}

/** A worker per two cores, `MOST_WORKERS` at most, within what `memoryBytes` holds; one at least. */
export function poolSize(cores: number, memoryBytes: number): number {
  return Math.max(
    1,
    Math.min(MOST_WORKERS, Math.floor(cores / 2), Math.floor(memoryBytes / WORKER_BUDGET_BYTES)),
  )
}

/**
 * The memory the system can give. macOS counts as free only the pages nobody holds, a small part
 * of what it gives back at once: there, the pages it keeps for files and for what ran recently
 * (inactive, speculative) count too, as its own Activity Monitor counts them.
 */
function availableMemory(): number {
  if (process.platform === 'darwin') {
    const reclaimable = darwinAvailableMemory()
    if (reclaimable !== null) return reclaimable
  }
  const available = (process as { availableMemory?: () => number }).availableMemory?.()
  return typeof available === 'number' && available > 0 ? available : freemem()
}

function darwinAvailableMemory(): number | null {
  try {
    const stat = execFileSync('vm_stat', { encoding: 'utf8', timeout: 2_000 })
    const pageSize = Number(/page size of (\d+) bytes/u.exec(stat)?.[1])
    const pages = (name: string) =>
      Number(new RegExp(`Pages ${name}:\\s+(\\d+)`, 'u').exec(stat)?.[1])
    const available = (pages('free') + pages('inactive') + pages('speculative')) * pageSize
    return Number.isFinite(available) && available > 0 ? Math.min(available, totalmem()) : null
  } catch {
    return null
  }
}
