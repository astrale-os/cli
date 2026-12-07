import chalk from 'chalk'

import type { CommandDefinition } from '../../program/index'

import { log } from '../../lib/terminal/log'
import { isMachine, output, RAW_OUTPUT_OPTIONS } from '../../lib/terminal/output'
import { listSessions } from '../../telemetry/store'

export default {
  name: 'list',
  description: 'List locally recorded work sessions',
  options: [...RAW_OUTPUT_OPTIONS],
  action: async (opts: { raw?: boolean; json?: boolean }) => {
    const sessions = listSessions()
    if (isMachine(opts)) {
      output(sessions, opts)
      return
    }
    if (sessions.length === 0) {
      log.dim('  No sessions recorded yet. Run any astrale command in a workspace to start one.')
      return
    }
    for (const s of sessions) {
      const state = s.closed ? chalk.dim('closed') : chalk.cyan('open')
      const when = s.lastEventAt ? s.lastEventAt.toISOString().slice(0, 16) : 'no events'
      console.log(`${chalk.bold(s.id)}  ${state}`)
      console.log(chalk.dim(`  ${s.meta?.root ?? '(unknown root)'} — last activity ${when}`))
    }
  },
} satisfies CommandDefinition
