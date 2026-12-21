import { type Command, CommanderError } from 'commander'

import { renderCommanderError } from '../src/lib/command-dx'
import { upgradeUnversionedState } from '../src/lib/legacy-state'
import { maybeRunStartupMaintenance } from '../src/lib/startup-maintenance'
import { configureInvocation } from '../src/lib/terminal/output'
import { buildProgram, normalizeRootVersionArgv } from '../src/program/index'
import { beginInvocation } from '../src/telemetry/recorder'
import { sweepExpiredSessions } from '../src/telemetry/retention'
import { scanSessions } from '../src/telemetry/store'
import { internalMode } from './internal-modes'

// exitOverride must be applied to every subcommand: Commander copies the exit
// callback into subcommands at creation time, so setting it on the root only
// would let subcommand parse errors (e.g. missing required argument) call
// process.exit() directly — bypassing the renderCommanderError catch below
// while writeErr suppression still applies, i.e. a silent exit. Commander 15 copies the output
// configuration the same way, so errors are silenced on every subcommand too: the catch below
// renders them.
function overrideExits(command: Command): void {
  command.exitOverride()
  command.configureOutput({ writeErr: () => undefined })
  for (const child of command.commands) overrideExits(child)
}

async function main(): Promise<void> {
  const argv = normalizeRootVersionArgv(process.argv)
  configureInvocation(argv)
  await upgradeUnversionedState()
  if (await maybeRunStartupMaintenance(argv)) return

  // One store scan feeds recording and retention. Internal Studio modes and
  // startup maintenance intentionally bypass user-command telemetry.
  const sessions = scanSessions()
  const finalize =
    process.argv[2] === 'session' ? undefined : beginInvocation(process.argv, sessions)
  let errorName: string | undefined
  if (finalize) process.on('exit', (code) => finalize(code ?? 0, errorName))
  sweepExpiredSessions(sessions)

  // Only the command argv names is loaded: the others' modules (the Kernel Schema among them) cost
  // every invocation their evaluation otherwise.
  const program = await buildProgram(argv)
  overrideExits(program)

  try {
    await program.parseAsync(argv)
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.exitCode === 0) process.exit(0)
      errorName = error.code ?? 'CommanderError'
      // The report names the commands nearest a mistake: it reads the complete program.
      process.stderr.write(renderCommanderError(await buildProgram(), error) + '\n')
      // an app reads an embedded launch's refusal on stdout, as every other one
      if (argv.includes('--embedded')) {
        const launch = await import('../src/commands/studio-launch')
        if (launch.launchesEmbedded(argv))
          process.exit(launch.refuseEmbeddedArguments(error.message, process.env))
      }
      process.exit(error.exitCode ?? 1)
    }
    errorName = error instanceof Error ? error.name : 'UnknownError'
    throw error
  }
}

// `astrale.ts` dispatches these before this program loads; a direct launch of this file still can
const internal = internalMode()
if (internal) await internal()
else {
  try {
    await main()
  } catch (error) {
    // Ctrl-C at an interactive (@inquirer/prompts) prompt exits quietly, the shell convention for
    // SIGINT. Every other failure gets the one report, so none reaches the runtime's own uncaught
    // error report, which prints source.
    if (error instanceof Error && error.name === 'ExitPromptError') process.exit(130)
    const { reportFailure } = await import('../src/connection/errors')
    await reportFailure(error, { debug: process.argv.includes('--debug') })
  }
}
