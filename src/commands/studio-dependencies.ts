/**
 * What `astrale studio` checks before it opens a Project: the Domains whose dependencies are not
 * installed as their lockfile pins. On a terminal it lists them and asks to install them;
 * `--install` installs them without asking; `--json` and a non-TTY never ask, and carry each
 * Domain's state in their output.
 *
 * The states and the install are the Studio's own (`dependencyState`, `runInstall`), so the
 * terminal and the Studio say the same thing about the same Domain.
 */
import chalk from 'chalk'
import { basename, relative } from 'node:path'

import type { DependencyState, InstallCommand } from '../../studio/shared/contracts/dependencies'

import {
  commandLine,
  needsInstall,
  NEEDS_INSTALL_WORDS,
} from '../../studio/shared/contracts/dependencies'
import { log, spinner } from '../lib/terminal/log'
import { promptYesNo } from '../lib/terminal/prompt'

/** One Domain of the Project, and its dependencies. */
export interface DomainDependencies {
  /** The Domain's folder, as the Project names it. */
  domain: string
  root: string
  state: DependencyState
}

/** The Studio's own reader and installer, loaded only when a Project is opened. */
async function studioModules() {
  const [scan, dependencies, install] = await Promise.all([
    import('../../studio/server/workspace/scan'),
    import('../../studio/server/domain/dependencies'),
    import('../../studio/server/domain/install'),
  ])
  return { ...scan, ...dependencies, ...install }
}

/**
 * Check the dependencies of every Domain `target` opens, and install what needs it when asked
 * to (`install`) or when the reader says yes. Machine output never asks and prints nothing.
 * Answers each Domain's state once done.
 */
export async function prepareDependencies(
  target: string,
  project: string,
  options: { install: boolean; machine: boolean },
): Promise<DomainDependencies[]> {
  const studio = await studioModules()
  const domains = studio.resolveTarget(target).map((handle) => ({
    domain: relative(project, handle.root) || basename(handle.root),
    root: handle.root,
  }))
  const read = (): DomainDependencies[] =>
    domains.map((domain) => ({ ...domain, state: studio.dependencyState(domain.root) }))

  const before = read()
  const needing = before.filter((domain) => needsInstall(domain.state))
  if (!options.machine) describe(before)
  if (needing.length === 0) return before

  const install =
    options.install ||
    (!options.machine && (await promptYesNo('Install now?', { default: true })) === true)
  if (!install) {
    if (!options.machine) log.dim('  Install from the Studio, or with --install.')
    return before
  }

  for (const [root, group] of byInstallRoot(needing)) {
    const failure = await installGroup(group, options.machine, studio)
    const after = group.map((domain) => studio.dependencyState(domain.root))
    const standing = failure ?? (after.some(needsInstall) ? studio.installStillDiffers('') : null)
    if (standing) studio.recordInstallFailure(root, standing)
    if (!options.machine) {
      const names = group.map((domain) => domain.domain).join(', ')
      if (standing) {
        log.error(`${names}: ${standing.message}`)
        for (const line of standing.output.split('\n').filter(Boolean).slice(-5)) {
          log.dim(`    ${line}`)
        }
        log.dim(`  Run it yourself: ${commandLine(group[0]!.state.command)}`)
      } else {
        log.success(`Installed ${names}`)
      }
    }
  }
  return read()
}

/** Say which Domains need an install, and which no lockfile pins. */
function describe(domains: readonly DomainDependencies[]): void {
  const needing = domains.filter((domain) => needsInstall(domain.state))
  const unpinned = domains.filter(
    (domain) => domain.state.status === 'no-lockfile' && !domain.state.installed,
  )
  if (needing.length + unpinned.length === 0) return
  const width = Math.max(...[...needing, ...unpinned].map((domain) => domain.domain.length))
  if (needing.length > 0) {
    log.warn(
      needing.length === 1
        ? '1 Domain needs its dependencies installed'
        : `${needing.length} Domains need their dependencies installed`,
    )
    for (const { domain, state } of needing) {
      if (!needsInstall(state)) continue
      const differs = state.status === 'missing' ? '' : firstDifference(state)
      log.dim(`  ${domain.padEnd(width)}  ${NEEDS_INSTALL_WORDS[state.status]}${differs}`)
    }
  }
  for (const { domain, state } of unpinned) {
    log.dim(`  ${domain.padEnd(width)}  not installed, no lockfile · ${commandLine(state.command)}`)
  }
}

function firstDifference(
  state: Extract<DependencyState, { status: 'stale' | 'install-failed' }>,
): string {
  const [first, ...rest] = state.differences
  const more = rest.length + state.transitive
  if (!first) return more > 0 ? ` · ${more} packages differ` : ''
  const change = `${first.name} ${first.installed ?? 'missing'} → ${first.locked}`
  return ` · ${change}${more > 0 ? ` +${more}` : ''}`
}

function byInstallRoot(domains: readonly DomainDependencies[]): Map<string, DomainDependencies[]> {
  const groups = new Map<string, DomainDependencies[]>()
  for (const domain of domains) {
    const group = groups.get(domain.state.installRoot)
    if (group) group.push(domain)
    else groups.set(domain.state.installRoot, [domain])
  }
  return groups
}

/**
 * Run one install root's install, its last line beside a spinner. Ctrl-C stops it, with every
 * process it started, and ends the command.
 */
async function installGroup(
  group: readonly DomainDependencies[],
  machine: boolean,
  studio: Awaited<ReturnType<typeof studioModules>>,
) {
  const command: InstallCommand = group[0]!.state.command
  const label = `Installing ${group.map((domain) => domain.domain).join(', ')}`
  const spin = machine
    ? null
    : spinner(label, {
        interruptible: true,
        safetyMs: studio.INSTALL_TIMEOUT_MS + 5_000,
        longRunningText: `${label}…`,
      })
  const stop = new AbortController()
  const interrupt = () => stop.abort()
  process.once('SIGINT', interrupt)
  try {
    const failure = await studio.runInstall(command, {
      signal: stop.signal,
      onLine: (line) => {
        if (!spin) return
        const room = (process.stderr.columns ?? 80) - label.length - 5
        spin.text = room > 10 ? `${label} ${chalk.dim(line.slice(0, room))}` : label
      },
    })
    spin?.stop()
    if (stop.signal.aborted) {
      log.error('Install stopped.')
      process.exit(130)
    }
    return failure
  } finally {
    process.off('SIGINT', interrupt)
  }
}
