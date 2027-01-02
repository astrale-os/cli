import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import pkg from '../../package.json' with { type: 'json' }
import { paths } from '../state'
import { atomicWrite } from '../state/files'
import { runInherit } from './proc'
import { checkAstraleSkills, syncAstraleSkills } from './skills'
import { canPrompt } from './terminal/interactive'
import { log } from './terminal/log'
import { confirmDefaultYes, promptSelect } from './terminal/prompt'
import {
  DEFAULT_UPDATE_CHANNEL,
  detectUpdateExecution,
  readInstallMetadata,
  updateAstrale,
} from './update'

const CACHE_VERSION = 1
const CACHE_TTL_MS = 24 * 60 * 60 * 1_000
const CHECK_TIMEOUT_MS = 4_000
const REEXEC_ENV = 'ASTRALE_UPDATE_REEXEC'

type UpdateNoticeCache = {
  version: typeof CACHE_VERSION
  checkedAt: string
  currentVersion: string
  latestVersion: string
  channel: string
  dismissedVersion?: string
}

type AvailableRelease = {
  currentVersion: string
  latestVersion: string
  channel: string
  dismissed: boolean
}

function cachePath(): string {
  return join(paths.home, 'update-notice.json')
}

function parseCache(value: unknown): UpdateNoticeCache | undefined {
  if (!value || typeof value !== 'object') return undefined
  const cache = value as Partial<UpdateNoticeCache>
  if (
    cache.version !== CACHE_VERSION ||
    typeof cache.checkedAt !== 'string' ||
    typeof cache.currentVersion !== 'string' ||
    typeof cache.latestVersion !== 'string' ||
    typeof cache.channel !== 'string' ||
    (cache.dismissedVersion !== undefined && typeof cache.dismissedVersion !== 'string')
  ) {
    return undefined
  }
  return cache as UpdateNoticeCache
}

async function readCache(): Promise<UpdateNoticeCache | undefined> {
  try {
    return parseCache(JSON.parse(await readFile(cachePath(), 'utf8')))
  } catch {
    return undefined
  }
}

async function writeCache(cache: UpdateNoticeCache): Promise<void> {
  await atomicWrite(cachePath(), `${JSON.stringify(cache, null, 2)}\n`).catch(() => undefined)
}

function cacheFresh(cache: UpdateNoticeCache, currentVersion: string, channel: string): boolean {
  const checkedAt = Date.parse(cache.checkedAt)
  return (
    Number.isFinite(checkedAt) &&
    Date.now() - checkedAt < CACHE_TTL_MS &&
    cache.currentVersion === currentVersion &&
    cache.channel === channel
  )
}

async function availableRelease(): Promise<AvailableRelease | undefined> {
  const execution = detectUpdateExecution()
  if (execution.kind !== 'standalone') return undefined

  const metadata = await readInstallMetadata().catch(() => undefined)
  if (!metadata) return undefined
  const currentVersion = metadata.version ?? pkg.version
  const channel = metadata.channel ?? DEFAULT_UPDATE_CHANNEL
  const cached = await readCache()
  if (cached && cacheFresh(cached, currentVersion, channel)) {
    if (cached.latestVersion === currentVersion) return undefined
    return {
      currentVersion,
      latestVersion: cached.latestVersion,
      channel: cached.channel,
      dismissed: cached.dismissedVersion === cached.latestVersion,
    }
  }

  try {
    const result = await updateAstrale({
      check: true,
      currentVersion: pkg.version,
      execution,
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    })
    if (result.status !== 'available' && result.status !== 'up-to-date') return undefined
    const next: UpdateNoticeCache = {
      version: CACHE_VERSION,
      checkedAt: new Date().toISOString(),
      currentVersion: result.currentVersion,
      latestVersion: result.latestVersion,
      channel: result.channel,
      ...(cached?.dismissedVersion === result.latestVersion
        ? { dismissedVersion: result.latestVersion }
        : {}),
    }
    await writeCache(next)
    if (result.status === 'up-to-date') return undefined
    return {
      currentVersion: result.currentVersion,
      latestVersion: result.latestVersion,
      channel: result.channel,
      dismissed: next.dismissedVersion === result.latestVersion,
    }
  } catch {
    // Cache failures too: an offline shell should not pay the timeout on every
    // command. Explicit `astrale update` still keeps full errors and retries.
    await writeCache({
      version: CACHE_VERSION,
      checkedAt: new Date().toISOString(),
      currentVersion,
      latestVersion: currentVersion,
      channel,
      ...(cached?.dismissedVersion ? { dismissedVersion: cached.dismissedVersion } : {}),
    })
    return undefined
  }
}

export function shouldRunStartupMaintenance(
  argv: readonly string[],
  environment: NodeJS.ProcessEnv = process.env,
  tty = process.stdin.isTTY === true && process.stdout.isTTY === true,
): boolean {
  // Maintenance opens with a question, so it runs exactly where a question is
  // allowed — and nowhere else. On top of that shared rule it stays out of the
  // way of its own machinery: the update re-exec, a bare or help/version
  // invocation, and the commands that own updating.
  const args = argv.slice(2)
  return canPrompt({ argv: args, env: environment, tty }) && isOrdinaryCommand(args, environment)
}

function isOrdinaryCommand(args: readonly string[], environment: NodeJS.ProcessEnv): boolean {
  if (environment[REEXEC_ENV] || args.length === 0) return false
  if (args.some((arg) => ['--help', '-h', '--version', '--cli-version', '-V'].includes(arg))) {
    return false
  }
  return !['update', 'skills', 'setup'].includes(args[0] ?? '')
}

/** Set by a coding agent on the commands it runs; `AI_AGENT` is the name they share. */
const AGENT_VARIABLES = [
  'AI_AGENT',
  'CLAUDECODE',
  'CODEX_CI',
  'CODEX_SANDBOX',
  'CODEX_THREAD_ID',
  'COPILOT_CLI',
  'CURSOR_AGENT',
  'GEMINI_CLI',
  'OPENCODE',
  'PI_CODING_AGENT',
] as const

/**
 * Whether to tell a coding agent that a release is available. It cannot answer the question a person
 * gets, so it reads a line instead. A script, a CI job and any other caller without a terminal are
 * told nothing: they did not choose to read notices.
 */
export function shouldNotifyAgent(
  argv: readonly string[],
  environment: NodeJS.ProcessEnv = process.env,
  tty = process.stdin.isTTY === true && process.stdout.isTTY === true,
): boolean {
  const args = argv.slice(2)
  if (environment.CI || environment.CONTINUOUS_INTEGRATION || args.includes('--ci')) return false
  if (!AGENT_VARIABLES.some((name) => environment[name])) return false
  return !canPrompt({ argv: args, env: environment, tty }) && isOrdinaryCommand(args, environment)
}

/** The one line an agent reads, with the exact command that applies the release. */
export function agentReleaseNotice(
  release: Pick<AvailableRelease, 'channel' | 'currentVersion' | 'latestVersion'>,
): string {
  const command = ['astrale', ...releaseUpdateArgs(release)].join(' ')
  return `Astrale CLI ${release.latestVersion} is available (current: ${release.currentVersion}). Run \`${command}\` to update it.`
}

/**
 * The `astrale update` arguments that apply an offered release. The offer reads the installed
 * channel, while `astrale update` alone targets `latest`: naming the offer's channel keeps a beta
 * installation from being reported up to date against an older `latest`.
 */
export function releaseUpdateArgs(release: Pick<AvailableRelease, 'channel'>): string[] {
  return ['update', '--no-deps', '--channel', release.channel]
}

async function updateAndReexec(
  release: AvailableRelease,
  argv: readonly string[],
): Promise<boolean> {
  const execution = detectUpdateExecution()
  if (execution.kind !== 'standalone') return false
  log.step(`Updating Astrale ${release.currentVersion} → ${release.latestVersion}`)
  const environment = { ...process.env, [REEXEC_ENV]: '1' }
  const updated = await runInherit(execution.executable, releaseUpdateArgs(release), {
    env: environment,
  })
  if (updated !== 0) {
    log.warn('Automatic update did not complete; continuing with the current command.')
    return false
  }
  await rm(cachePath(), { force: true }).catch(() => undefined)
  const resumed = await runInherit(execution.executable, argv.slice(2), { env: environment })
  process.exitCode = resumed
  return true
}

async function offerReleaseUpdate(argv: readonly string[]): Promise<boolean> {
  const release = await availableRelease()
  if (!release || release.dismissed) return false
  const action = await promptSelect(
    `Astrale ${release.latestVersion} is available (current: ${release.currentVersion}).`,
    [
      { name: 'Update now (recommended)', value: 'update' as const },
      { name: 'Later', value: 'later' as const },
      {
        name: `Do not offer ${release.latestVersion} again`,
        value: 'dismiss' as const,
      },
    ],
  )
  if (action === 'dismiss') {
    const cached = await readCache()
    if (cached) await writeCache({ ...cached, dismissedVersion: release.latestVersion })
    return false
  }
  return action === 'update' ? updateAndReexec(release, argv) : false
}

/** Where a declined skill update is remembered, so a "No" holds for a day on this CLI. */
function skillNoticePath(): string {
  return join(paths.home, 'skills-notice.json')
}

/** Whether the person declined the same skill maintenance on this CLI version within a day. */
export async function skillMaintenanceDeclined(status: string, now = Date.now()): Promise<boolean> {
  try {
    const notice = JSON.parse(await readFile(skillNoticePath(), 'utf8')) as {
      declinedAt?: unknown
      status?: unknown
      cliVersion?: unknown
    }
    const declinedAt = typeof notice.declinedAt === 'string' ? Date.parse(notice.declinedAt) : NaN
    return (
      Number.isFinite(declinedAt) &&
      now - declinedAt < CACHE_TTL_MS &&
      notice.status === status &&
      notice.cliVersion === pkg.version
    )
  } catch {
    return false
  }
}

export async function rememberSkillMaintenanceDeclined(status: string): Promise<void> {
  const notice = { declinedAt: new Date().toISOString(), status, cliVersion: pkg.version }
  await atomicWrite(skillNoticePath(), `${JSON.stringify(notice, null, 2)}\n`).catch(
    () => undefined,
  )
}

async function offerSkillMaintenance(): Promise<void> {
  const state = await checkAstraleSkills()
  if (state.installed === false) {
    const { configureAstraleSkills, renderSkillConfigureOutcome } =
      await import('../commands/skills/configure')
    try {
      renderSkillConfigureOutcome(await configureAstraleSkills({ source: 'reminder' }))
    } catch (error) {
      log.warn(
        `Skill configuration could not be offered; run \`astrale skills configure\`. ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    return
  }
  if (state.status !== 'update-available' && state.status !== 'repair-needed') return
  const label = state.status === 'repair-needed' ? 'need repair' : 'have an update available'
  if (await skillMaintenanceDeclined(state.status)) return
  if (!(await confirmDefaultYes(`Astrale agent skills ${label}. Update them now?`))) {
    await rememberSkillMaintenanceDeclined(state.status)
    log.info('Not asked again today. Run `astrale skills update` at any time.')
    return
  }
  try {
    const result = await syncAstraleSkills()
    if (result.status !== 'unchanged') log.success('Astrale agent skills are current')
  } catch (error) {
    log.warn(
      `Automatic skill update failed; run \`astrale skills update\`. ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/**
 * Cached startup maintenance: questions for a person, one line on stderr for a coding agent, on every
 * command until it updates. Returns true after re-executing the command.
 */
export async function maybeRunStartupMaintenance(argv: readonly string[]): Promise<boolean> {
  if (shouldNotifyAgent(argv)) {
    const release = await availableRelease()
    if (release && !release.dismissed) process.stderr.write(`${agentReleaseNotice(release)}\n`)
    return false
  }
  if (!shouldRunStartupMaintenance(argv)) return false
  if (await offerReleaseUpdate(argv)) return true
  await offerSkillMaintenance()
  return false
}
