/**
 * The dependencies of a Domain, as Studio reads them: one state per Domain, computed in one place
 * on the server (`server/domain/dependencies.ts`), and the install runs that bring them in line.
 *
 * A Domain's packages are installed by pnpm at its install root: the directory whose
 * `pnpm-lock.yaml` lists the Domain as an importer (its own folder, or the pnpm workspace it is a
 * member of). The state compares what that lockfile pins with what is installed.
 */

/** A command a reader can run by hand, in `cwd`. */
export interface InstallCommand {
  cwd: string
  argv: readonly string[]
}

/** One direct dependency whose installed version is not the one the lockfile pins. */
export interface PackageDifference {
  name: string
  /** The version the lockfile pins (`link:…` and `file:…` as written). */
  locked: string
  /** The installed version; null when the package is not installed. */
  installed: string | null
}

/** Why the last install at an install root failed. */
export interface InstallFailure {
  /** One plain sentence. */
  message: string
  /** The last lines pnpm wrote. */
  output: string
  exitCode: number | null
  timedOut: boolean
  /** ISO time it ended. */
  at: string
}

interface DependencyFacts {
  /** The directory pnpm installs from: where the lockfile and `node_modules/.pnpm` are. */
  installRoot: string
  /** What to run by hand at `installRoot`. */
  command: InstallCommand
}

interface Locked extends DependencyFacts {
  /** The `pnpm-lock.yaml` that pins the Domain's packages. */
  lockfile: string
}

/**
 * The dependencies of one Domain:
 *
 * - `ok`: what is installed is what the lockfile pins.
 * - `missing`: nothing is installed for the Domain.
 * - `stale`: something is installed, but not what the lockfile pins: `differences` names its direct
 *   dependencies that differ, `transitive` counts the packages below them that do.
 * - `no-lockfile`: no `pnpm-lock.yaml` pins the Domain. Studio installs for it only when the
 *   reader asks for that Domain, an install that writes the lockfile; never on its own.
 *   `installed` says whether the SDK is there to read it with anyway.
 * - `install-failed`: the last install at `installRoot` failed, and the Domain is still `cause`.
 */
export type DependencyState =
  | (Locked & { status: 'ok' })
  | (Locked & { status: 'missing' })
  | (Locked & {
      status: 'stale'
      differences: readonly PackageDifference[]
      transitive: number
    })
  | (DependencyFacts & { status: 'no-lockfile'; installed: boolean })
  | (Locked & {
      status: 'install-failed'
      cause: 'missing' | 'stale'
      differences: readonly PackageDifference[]
      transitive: number
      failure: InstallFailure
    })

export type DependencyStatus = DependencyState['status']

/** Studio can install for this Domain, and should: a lockfile pins it and the install differs. */
export function needsInstall(
  state: DependencyState,
): state is Extract<DependencyState, { status: 'missing' | 'stale' | 'install-failed' }> {
  return state.status === 'missing' || state.status === 'stale' || state.status === 'install-failed'
}

/** How a state that needs an install is said, wherever it is: "dependencies <words>". */
export const NEEDS_INSTALL_WORDS = {
  missing: 'not installed',
  stale: 'out of date',
  'install-failed': 'failed to install',
} as const satisfies Record<
  Extract<DependencyStatus, 'missing' | 'stale' | 'install-failed'>,
  string
>

/** The Domain's Schema can be read: its install matches its lockfile, or nothing pins it. */
export function canRead(state: DependencyState): boolean {
  return state.status === 'ok' || (state.status === 'no-lockfile' && state.installed)
}

/** The command as a reader types it. */
export function commandLine(command: InstallCommand): string {
  return `cd ${quoted(command.cwd)} && ${command.argv.map(quoted).join(' ')}`
}

function quoted(word: string): string {
  return /^[\w@%+=:,./-]+$/u.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`
}

/** One install, at one install root, for every Domain it installs. */
export interface InstallRun {
  /** The install root; one run at a time per root. */
  root: string
  /** The registered Domains this root installs, by id. */
  domainIds: readonly string[]
  status: 'running' | 'succeeded' | 'failed'
  command: InstallCommand
  startedAt: string
  endedAt?: string
  /** The last lines of output, oldest first. */
  output: readonly string[]
  failure?: InstallFailure
}

/** What `POST /api/workspace/install` answers: the runs it started or joined, and what it left. */
export interface InstallStart {
  runs: readonly InstallRun[]
  /** Domains not installed, each with why (`ok`, `no-lockfile`, unknown). */
  skipped: readonly { domainId: string; reason: string }[]
}
