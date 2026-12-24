/**
 * The CLI's own child processes, which run outside the command program and its failure report:
 * Studio's modes (`@astrale-os/studio/modes`), such as its server, its engine's workers, its
 * islands and its agent bridges. A CLI command that has prepared what they read starts them, so
 * they are dispatched before the source checkout's asset check and before the program loads. A
 * Studio starts a process for the Domains it reads, and one needs a few modules, not the program's
 * hundreds.
 */
import { STUDIO_MODES } from '@astrale-os/studio/modes'

import { GIT_REMOTE_HELPER_MODE } from '../src/git-remote/mode'

/** Studio's host: this CLI, loaded only by the mode that asks for it. */
const studioHost = async () => (await import('../src/studio-host')).cliStudioHost

/**
 * The internal mode a command line names, to run with the arguments that follow its name; none
 * when it names a command.
 */
export function internalMode(argv: string[] = process.argv): (() => Promise<void>) | undefined {
  if (argv[2] === GIT_REMOTE_HELPER_MODE) {
    return async () => {
      const { runGitRemoteHelper } = await import('../src/git-remote/helper')
      process.exit(await runGitRemoteHelper(argv.slice(3)))
    }
  }
  const run = STUDIO_MODES.get(argv[2] ?? '')
  if (run === undefined) return undefined
  return () => {
    argv.splice(2, 1)
    return run(studioHost)
  }
}
