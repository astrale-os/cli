/**
 * Installing a Domain's dependencies: the one operation that brings what is installed in line
 * with what its lockfile pins, `pnpm install --frozen-lockfile` at the Domain's install root.
 *
 * - It writes a lockfile only when asked. `--frozen-lockfile` fails rather than update one; a
 *   Domain no lockfile pins is installed (`pnpm install`, which writes it) only when the reader
 *   asks for that Domain, never on the Studio's own.
 * - It runs through the Studio's runner: past its deadline its whole process group is killed.
 * - One run per install root at a time. A second request for a root joins the run under way.
 * - Its output comes line by line to whoever follows it: the CLI's terminal, the Studio's page.
 *
 * `runInstall` is the run itself, shared by `astrale studio` before it opens and the Studio
 * server. `createInstaller` keeps the runs of one server: it deduplicates them by root, records a
 * failure on the root so every Domain it installs reads `install-failed` until the next run, and
 * hands the Domains a run installed back to be read again.
 */
import type {
  InstallCommand,
  InstallFailure,
  InstallRun,
} from '../../shared/contracts/dependencies'

import { captureProcess, type ChildRunner } from '../process'

/** How long one install may take; past it, its process group ends. */
export const INSTALL_TIMEOUT_MS = 10 * 60_000

/** How many of a run's last lines it keeps, for a page that opens while it runs. */
const KEPT_LINES = 200

/** The program run for `pnpm`: a test, or a reader whose pnpm is elsewhere, names another. */
export const PNPM_ENV = 'DOMAIN_STUDIO_PNPM'

/**
 * The pnpm a Mac without one runs, fetched by the Studio's own Bun. It hands over to the version a
 * Domain's `packageManager` names, as any pnpm does.
 */
export const PNPM_FALLBACK = 'pnpm@10.34.9'

/**
 * What runs for `pnpm <args>`: the program `DOMAIN_STUDIO_PNPM` names, else the pnpm on `PATH`,
 * else, on a Mac without one, pnpm through the Bun this server runs on (`bun x`; a compiled CLI
 * is that Bun once `BUN_BE_BUN` is set), so a new Mac installs a Domain too.
 */
export function pnpmCommand(
  args: readonly string[],
  found: (program: string) => string | null = (program) => Bun.which(program),
  runtime = process.execPath,
): { argv: string[]; env: Record<string, string> } {
  const named = process.env[PNPM_ENV]
  if (named) return { argv: [named, ...args], env: {} }
  if (found('pnpm') !== null) return { argv: ['pnpm', ...args], env: {} }
  return { argv: [runtime, 'x', PNPM_FALLBACK, ...args], env: { BUN_BE_BUN: '1' } }
}

const ANSI = /\u001B\[[0-?]*[ -/]*[@-~]/gu

/**
 * Run `command` (an install command a Domain's state named) to its end, handing each line it
 * writes to `onLine`. Answers null when it succeeded, or why it did not. Never throws.
 */
export async function runInstall(
  command: InstallCommand,
  options: {
    onLine?: (line: string) => void
    timeoutMs?: number
    runner?: ChildRunner
    signal?: AbortSignal
  } = {},
): Promise<InstallFailure | null> {
  const timeoutMs = options.timeoutMs ?? INSTALL_TIMEOUT_MS
  const kept: string[] = []
  const take = (line: string) => {
    kept.push(line)
    if (kept.length > KEPT_LINES) kept.shift()
    options.onLine?.(line)
  }
  const stdout = lineReader(take)
  const stderr = lineReader(take)
  const [program, ...rest] = command.argv
  const { argv, env } =
    program === 'pnpm' ? pnpmCommand(rest) : { argv: [...command.argv], env: {} }
  const ran = await (options.runner ?? captureProcess)(argv, {
    cwd: command.cwd,
    timeoutMs,
    env: {
      ...env,
      // pnpm asks before it empties a node_modules another install laid out differently; nobody
      // is there to answer, and the reader already asked for this install
      npm_config_confirm_modules_purge: 'false',
      pnpm_config_confirm_modules_purge: 'false',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
    },
    onStdout: stdout.push,
    onStderr: stderr.push,
    ...(options.signal ? { signal: options.signal } : {}),
  })
  stdout.end()
  stderr.end()
  const output = kept.join('\n')
  const failure = (message: string, exitCode: number | null): InstallFailure => ({
    message,
    output,
    exitCode,
    timedOut: ran.timedOut,
    at: new Date().toISOString(),
  })
  // the runner starts the command through a shell, which answers 127 for a program not found
  if (ran.spawnError || ran.exitCode === 127) {
    return failure(
      `${argv[0]} could not run${ran.spawnError ? `: ${ran.spawnError}` : ''}. Install pnpm (https://pnpm.io/installation), then try again.`,
      ran.spawnError ? null : ran.exitCode,
    )
  }
  if (ran.timedOut) {
    return failure(
      `The install did not finish within ${Math.round(timeoutMs / 60_000) || 1} minutes and was stopped.`,
      null,
    )
  }
  if (ran.aborted) return failure('The install was stopped.', null)
  if (ran.exitCode !== 0) {
    const cause = kept.find((line) => /\bERR_PNPM_\w+/u.test(line))?.trim()
    return failure(
      cause ? `pnpm install failed: ${cause}` : `pnpm install failed (exit ${ran.exitCode}).`,
      ran.exitCode,
    )
  }
  return null
}

/**
 * What stands after pnpm answered success but what is installed still differs from the lockfile:
 * a failure, or the reader would press Install again and again for nothing.
 */
export function installStillDiffers(output: string): InstallFailure {
  return {
    message: 'pnpm install finished, but what is installed still differs from the lockfile.',
    output,
    exitCode: 0,
    timedOut: false,
    at: new Date().toISOString(),
  }
}

/**
 * What stands after an install that was to write a Domain's lockfile succeeded and none pins the
 * Domain yet (a folder outside the pnpm workspace it sits in, say).
 */
export function installLeftUnpinned(output: string): InstallFailure {
  return {
    message: 'pnpm install finished, but no pnpm-lock.yaml pins the Domain yet.',
    output,
    exitCode: 0,
    timedOut: false,
    at: new Date().toISOString(),
  }
}

/** Cut a stream's chunks into lines, without colours, skipping blank ones. */
function lineReader(onLine: (line: string) => void): {
  push: (chunk: string) => void
  end: () => void
} {
  let pending = ''
  const emit = (text: string) => {
    const line = text.replace(ANSI, '').trimEnd()
    if (line.trim()) onLine(line)
  }
  return {
    push: (chunk) => {
      const parts = `${pending}${chunk}`.split(/\r?\n|\r/u)
      pending = parts.pop() ?? ''
      for (const part of parts) emit(part)
    },
    end: () => {
      if (pending) emit(pending)
      pending = ''
    },
  }
}

/** What an installer needs from the server around it. */
export interface InstallerHooks {
  /** A run started, or ended: as it now stands. */
  announce(run: InstallRun): void
  /** Lines a run wrote since the last call, oldest first. */
  output(root: string, lines: readonly string[]): void
  /** The run at `root` is about to start: what failed there before no longer stands. */
  started(root: string): void
  /**
   * The run at `root` ended, with `failure` or none. The installer has recorded nothing: the
   * server records the failure and reads the Domains again. What it answers is the failure that
   * stands once it has looked (an install that succeeded but left them unread is one).
   */
  ended(run: InstallRun, failure: InstallFailure | null): Promise<InstallFailure | null>
  run?: typeof runInstall
}

export interface Installer {
  /** Start an install at `command.cwd` for `domainIds`, or join the one running there. */
  install(command: InstallCommand, domainIds: readonly string[]): InstallRun
  /** The run under way at `root`, or the last one there; nothing when none ran. */
  run(root: string): InstallRun | undefined
  runs(): InstallRun[]
  /** Settles when the run at `root` ends; at once when none runs there. */
  settled(root: string): Promise<void>
}

/** How long a run's lines wait to be sent together. */
const OUTPUT_BATCH_MS = 120

export function createInstaller(hooks: InstallerHooks): Installer {
  const runs = new Map<string, InstallRun>()
  const running = new Map<string, Promise<void>>()

  const start = (command: InstallCommand, domainIds: readonly string[]): InstallRun => {
    const root = command.cwd
    const output: string[] = []
    let run: InstallRun = {
      root,
      domainIds: [...domainIds],
      status: 'running',
      command,
      startedAt: new Date().toISOString(),
      output: [],
    }
    runs.set(root, run)
    hooks.started(root)
    hooks.announce(run)

    let batch: string[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      if (timer) clearTimeout(timer)
      timer = undefined
      if (batch.length === 0) return
      const lines = batch
      batch = []
      hooks.output(root, lines)
    }
    const onLine = (line: string) => {
      output.push(line)
      if (output.length > KEPT_LINES) output.shift()
      run = { ...run, output: [...output] }
      runs.set(root, run)
      batch.push(line)
      timer ??= setTimeout(flush, OUTPUT_BATCH_MS)
    }

    const work = (async () => {
      let failure: InstallFailure | null
      try {
        failure = await (hooks.run ?? runInstall)(command, { onLine })
      } catch (error) {
        failure = {
          message: `The install could not run: ${error instanceof Error ? error.message : String(error)}`,
          output: output.join('\n'),
          exitCode: null,
          timedOut: false,
          at: new Date().toISOString(),
        }
      }
      flush()
      const ended: InstallRun = {
        ...run,
        status: failure ? 'failed' : 'succeeded',
        endedAt: new Date().toISOString(),
        output: [...output],
      }
      let standing = failure
      try {
        standing = await hooks.ended(ended, failure)
      } catch (error) {
        standing ??= {
          message: `The install finished, but the Domains could not be read again: ${error instanceof Error ? error.message : String(error)}`,
          output: output.join('\n'),
          exitCode: 0,
          timedOut: false,
          at: new Date().toISOString(),
        }
      }
      const final: InstallRun = standing ? { ...ended, status: 'failed', failure: standing } : ended
      runs.set(root, final)
      hooks.announce(final)
    })()
    running.set(root, work)
    void work.finally(() => {
      if (running.get(root) === work) running.delete(root)
    })
    return run
  }

  return {
    install(command, domainIds) {
      const current = runs.get(command.cwd)
      if (current?.status === 'running') return current
      return start(command, domainIds)
    },
    run: (root) => runs.get(root),
    runs: () => [...runs.values()],
    settled: async (root) => {
      await running.get(root)
    },
  }
}
