import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { StudioRuntime } from '../../shared/contracts/runtime'

import { runStudioCliText, studioCliCommand } from '../cli'
import { studioHost } from '../host'
import { createFactCache } from '../reads/fact-cache'

let launch: { target: string | null; port: number } | undefined

/**
 * Preserve the original target (including a config file; null when the Studio started with no
 * Project) and the actual listening port.
 */
export function initStudioRuntime(target: string | null, port: number): void {
  launch = { target, port }
}

/** The Studio now reads another folder: a restart command names that one. */
export function retargetStudioRuntime(target: string): void {
  if (launch) launch = { ...launch, target }
}

/** The server and its delegated CLI can belong to different releases after an update. */
export async function getStudioRuntime(): Promise<StudioRuntime> {
  if (!launch) throw new Error('The Studio launch context is unavailable')
  const installedVersion = await installedVersions.read(
    await installationStamp(studioCliCommand([])),
  )
  return {
    // the CLI this process runs, as it was built: never read from the mutable installation on disk
    runningVersion: studioHost().cliVersion,
    installedVersion,
    restartCommand: studioCliCommand([
      'studio',
      ...(launch.target === null ? [] : [launch.target]),
      '--port',
      String(launch.port),
      ...(process.env.DOMAIN_STUDIO_DEV === '1' ? ['--dev'] : []),
      ...(['claude', 'codex'].includes(process.env.DOMAIN_STUDIO_HARNESS ?? '')
        ? ['--harness', process.env.DOMAIN_STUDIO_HARNESS!]
        : []),
    ]),
  }
}

/**
 * The installed version is a fact of the files the launching command runs, read once for each
 * stamp of them. The stamp is taken before the CLI runs, so a file replaced during a read changes
 * the next stamp, and that read is made again.
 */
const installedVersions = createFactCache<string>(
  { freshMs: Infinity, keeps: () => true, bound: 1 },
  readInstalledVersion,
)

async function readInstalledVersion(): Promise<string> {
  const result = await runStudioCliText(['--version'], {
    timeoutMs: 5_000,
    env: { ASTRALE_TELEMETRY_NO_TRIGGER: '1' },
  })
  const installedVersion = result.stdout.trim()
  if (!result.ok || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(installedVersion)) {
    throw new Error(result.detail || 'The installed Astrale CLI version could not be read')
  }
  return installedVersion
}

/**
 * The files one installation answers `--version` from: its executable, a source entry, and the
 * package.json a source checkout reads its version from. An update replaces at least one of them.
 */
async function installationStamp(command: readonly string[]): Promise<string> {
  const files = [...command]
  for (const entry of command.slice(1)) {
    const manifest = await manifestAbove(entry)
    if (manifest) files.push(manifest)
  }
  const stamps = await Promise.all(files.map(fileStamp))
  return JSON.stringify(files.map((file, at) => [file, stamps[at]]))
}

async function manifestAbove(entry: string): Promise<string | undefined> {
  for (let folder = dirname(entry); ; folder = dirname(folder)) {
    const manifest = join(folder, 'package.json')
    if (await fileStamp(manifest)) return manifest
    if (dirname(folder) === folder) return undefined
  }
}

async function fileStamp(file: string): Promise<string | undefined> {
  try {
    const { dev, ino, size, mtimeMs } = await stat(file)
    return `${dev}:${ino}:${size}:${mtimeMs}`
  } catch {
    return undefined
  }
}
