/**
 * Session-store retention. A session idle past the age bound (see settings.ts)
 * has nothing left to say and is dropped. The bound is free to enforce —
 * scanSessions already stats every events.jsonl — so it is applied on every CLI
 * start, telemetry on or off: switching telemetry off must mean "and clean up
 * what is already there", not "freeze the store forever".
 */
import { rmSync } from 'node:fs'

import type { SessionScan } from './store'

import { sessionMaxAgeMs } from './settings'
import { sessionDir } from './store'

/** Cap per CLI start, so a large backlog drains over several runs instead of
 *  stalling one command on hundreds of rmSync. */
const MAX_REMOVALS_PER_START = 20

/**
 * Drop the sessions whose last activity predates the age bound. Sessions with
 * no events yet are exempt — one of them is the invocation running right now,
 * created by ensureSession and not written until exit. Studio sets
 * ASTRALE_TELEMETRY_NO_TRIGGER=1 on its `astrale --version` probe, which skips
 * the sweep. Never throws: retention must never affect the CLI.
 */
export function sweepExpiredSessions(sessions: readonly SessionScan[]): void {
  if (process.env.ASTRALE_TELEMETRY_NO_TRIGGER === '1') return
  const cutoff = Date.now() - sessionMaxAgeMs()
  let removed = 0
  for (const session of sessions) {
    if (removed >= MAX_REMOVALS_PER_START) return
    if (session.lastEventAt === null || session.lastEventAt.getTime() >= cutoff) continue
    try {
      rmSync(sessionDir(session.id), { recursive: true, force: true })
      removed++
    } catch {
      /* best effort */
    }
  }
}
