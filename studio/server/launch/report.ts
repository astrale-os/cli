/**
 * The private channel to `astrale studio` (fd 3, `--report 3`): what the server tells the CLI
 * that launched it, one JSON line per report. The CLI turns them into the events an app reads
 * (shared/contracts/launch.ts); nothing else reads this channel, which is why the page's first
 * bootstrap is handed on it and never over HTTP.
 *
 * A report the CLI can no longer read is dropped: the server hears the CLI's end on the same
 * channel (parent.ts) and stops.
 */
import { writeSync } from 'node:fs'

import type { ServerReport } from '../../shared/contracts/launch'

export interface LaunchReport {
  send(report: ServerReport): void
}

/** No CLI listening: a server run by hand, or in a test. */
export const noReport: LaunchReport = { send: () => {} }

/** Reports written to `fd`. */
export function channelReport(fd: number): LaunchReport {
  return {
    send(report) {
      try {
        writeSync(fd, `${JSON.stringify(report)}\n`)
      } catch {
        /* the CLI is gone: its end stops this server */
      }
    },
  }
}
