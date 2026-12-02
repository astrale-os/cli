/**
 * The one place Studio decides whether a Domain's packages are installed as its lockfile pins
 * them. Every reader asks `dependencyState`; nothing else derives "installed".
 *
 * A Domain is installed by pnpm at its install root: a directory, from the Domain up, whose
 * `pnpm-lock.yaml` lists the Domain as an importer. A Domain can be listed by more than one (its
 * own lockfile, and the pnpm workspace it is also a member of): the one whose store its installed
 * SDK comes from is the one that installed it; with nothing installed, the nearest is the one pnpm
 * would use from the Domain's folder.
 *
 * Staleness is read two ways, both against the lockfile: each direct dependency's installed
 * `package.json` version against the version the importer pins, and, below them, the packages the
 * lockfile reaches against the lockfile pnpm last installed from (`node_modules/.pnpm/lock.yaml`).
 *
 * Reading a Domain's Schema needs a `ReadableDependencies`, which only a readable state mints: a
 * Domain whose install differs from its lockfile is never handed to the bundler.
 */
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import type {
  DependencyState,
  InstallCommand,
  InstallFailure,
  PackageDifference,
} from '../../shared/contracts/dependencies'

import { canRead } from '../../shared/contracts/dependencies'

export const LOCKFILE = 'pnpm-lock.yaml'
/** The lockfile pnpm writes of what it installed, below the install root. */
const CURRENT_LOCKFILE = join('node_modules', '.pnpm', 'lock.yaml')
const SDK = '@astrale-os/sdk'

/** The command Studio runs, and shows, to install at a root. */
export function frozenInstallCommand(root: string): InstallCommand {
  return { cwd: root, argv: ['pnpm', 'install', '--frozen-lockfile'] }
}

// ── lockfiles ────────────────────────────────────────────────────────────────

type VersionMap = Readonly<Record<string, string>>

/** One importer of a lockfile: each dependency section, name → resolved version. */
interface Importer {
  readonly dependencies: VersionMap
  readonly devDependencies: VersionMap
  readonly optionalDependencies: VersionMap
}

interface Lockfile {
  readonly importers: ReadonlyMap<string, Importer>
  /** Snapshot key (`name@version(peers)`) → its non-optional dependencies. */
  readonly snapshots: ReadonlyMap<string, VersionMap>
}

const parsed = new Map<string, { mtimeMs: number; size: number; lockfile: Lockfile | null }>()

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** A dependency section, as `name → version`: `{ specifier, version }` (v6+) or a bare version. */
function versionMap(value: unknown): VersionMap {
  const entries = Object.entries(record(value) ?? {}).flatMap(([name, entry]) => {
    const version = typeof entry === 'string' ? entry : record(entry)?.version
    return typeof version === 'string' ? [[name, version] as const] : []
  })
  return Object.fromEntries(entries)
}

function importerOf(value: unknown): Importer {
  const entry = record(value) ?? {}
  return {
    dependencies: versionMap(entry.dependencies),
    devDependencies: versionMap(entry.devDependencies),
    optionalDependencies: versionMap(entry.optionalDependencies),
  }
}

/**
 * The lockfile a pnpm YAML stream holds. pnpm 11+ writes its own environment first, as a document
 * of its own: the project's lockfile is the last document.
 */
export function decodeLockfile(text: string): Lockfile | null {
  let documents: unknown
  try {
    documents = Bun.YAML.parse(text)
  } catch {
    return null
  }
  const main = record(Array.isArray(documents) ? documents.at(-1) : documents)
  if (!main || main.lockfileVersion === undefined) return null
  const importers = new Map<string, Importer>()
  const listed = record(main.importers)
  if (listed) {
    for (const [id, entry] of Object.entries(listed)) importers.set(id, importerOf(entry))
  } else {
    // a single project's lockfile before v9 states its dependencies at the top
    importers.set('.', importerOf(main))
  }
  const snapshots = new Map<string, VersionMap>()
  // v9 splits `snapshots` (what each instance depends on) from `packages`; before, `packages` was both
  const source = record(main.snapshots) ?? record(main.packages) ?? {}
  for (const [key, entry] of Object.entries(source)) {
    snapshots.set(key.startsWith('/') ? key.slice(1) : key, versionMap(record(entry)?.dependencies))
  }
  return { importers, snapshots }
}

/** A lockfile, parsed once per change on disk. Null when absent or unreadable. */
function readLockfile(path: string): Lockfile | null {
  let stat
  try {
    stat = statSync(path)
  } catch {
    parsed.delete(path)
    return null
  }
  const held = parsed.get(path)
  if (held && held.mtimeMs === stat.mtimeMs && held.size === stat.size) return held.lockfile
  let lockfile: Lockfile | null = null
  try {
    lockfile = decodeLockfile(readFileSync(path, 'utf8'))
  } catch {
    lockfile = null
  }
  parsed.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, lockfile })
  return lockfile
}

// ── where a Domain is installed from ─────────────────────────────────────────

function realPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/** The importer id a lockfile at `root` gives the Domain at `domainRoot`. */
function importerId(root: string, domainRoot: string): string {
  return relative(root, domainRoot).split(sep).join('/') || '.'
}

interface Candidate {
  readonly root: string
  readonly lockfile: Lockfile
  readonly importer: Importer
}

/** Every lockfile, from the Domain up, that lists it as an importer: nearest first. */
function candidatesFor(domainRoot: string): Candidate[] {
  const found: Candidate[] = []
  for (let directory = domainRoot; ; directory = dirname(directory)) {
    const lockfile = readLockfile(join(directory, LOCKFILE))
    const importer = lockfile?.importers.get(importerId(directory, domainRoot))
    if (lockfile && importer) found.push({ root: directory, lockfile, importer })
    if (dirname(directory) === directory) return found
  }
}

/** The installed `package.json` of `name` as the Domain resolves it, up to its install root. */
function installedManifest(domainRoot: string, root: string, name: string): string | null {
  for (let directory = domainRoot; ; directory = dirname(directory)) {
    const manifest = join(directory, 'node_modules', name, 'package.json')
    if (existsSync(manifest)) return manifest
    if (directory === root || dirname(directory) === directory) return null
  }
}

/** Is `path` inside `directory` (both real paths)? */
function within(path: string, directory: string): boolean {
  return (
    path === directory || path.startsWith(directory.endsWith(sep) ? directory : directory + sep)
  )
}

/**
 * Which listing installed the Domain: the one whose store holds the SDK the Domain resolves; with
 * none installed, or a store kept elsewhere, the nearest.
 */
function installRootOf(domainRoot: string, candidates: readonly Candidate[]): Candidate {
  const manifest = installedManifest(domainRoot, '/', SDK)
  if (manifest !== null && candidates.length > 1) {
    const sdk = realPath(dirname(manifest))
    const owner = candidates.find((candidate) =>
      within(sdk, realPath(join(candidate.root, 'node_modules'))),
    )
    if (owner) return owner
  }
  return candidates[0]!
}

/** The pnpm workspace a Domain without a lockfile sits in, else its own folder. */
function unlockedRoot(domainRoot: string): string {
  for (let directory = domainRoot; ; directory = dirname(directory)) {
    if (existsSync(join(directory, 'pnpm-workspace.yaml'))) return directory
    if (dirname(directory) === directory) return domainRoot
  }
}

// ── comparing ────────────────────────────────────────────────────────────────

/** The version a lockfile entry pins, as a `package.json` states it; null when it pins a path. */
function pinnedVersion(version: string): string | null {
  const bare = version.split('(')[0]!
  if (/^(link|file|workspace|https?|git\+?[a-z]*):/u.test(bare)) return null
  // an alias pins `real-name@version`
  const at = bare.lastIndexOf('@')
  return at > 0 ? bare.slice(at + 1) : bare
}

function installedVersion(manifest: string): string | null {
  try {
    const version = (JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }).version
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

/** The snapshot key a dependency's resolved version names; null for a linked path. */
function snapshotKey(name: string, version: string): string | null {
  if (/^(link|file):/u.test(version)) return null
  // an alias resolves to `real-name@version`
  return /^@?[^@]+@/u.test(version) && !/^\d/u.test(version) ? version : `${name}@${version}`
}

/**
 * How many packages the importer reaches through the lockfile that the last install did not
 * install as pinned. Optional branches are not followed: pnpm leaves out what a platform skips.
 */
function transitiveDifferences(
  importer: Importer,
  wanted: Lockfile,
  current: Lockfile | null,
  id: string,
): number {
  if (current === null || !current.importers.has(id)) return 0
  const queue: string[] = []
  for (const [name, version] of Object.entries({
    ...importer.dependencies,
    ...importer.devDependencies,
  })) {
    const key = snapshotKey(name, version)
    if (key !== null) queue.push(key)
  }
  const seen = new Set<string>()
  let differing = 0
  while (queue.length > 0) {
    const key = queue.pop()!
    if (seen.has(key)) continue
    seen.add(key)
    if (!current.snapshots.has(key)) differing++
    for (const [name, version] of Object.entries(wanted.snapshots.get(key) ?? {})) {
      const next = snapshotKey(name, version)
      if (next !== null && !seen.has(next)) queue.push(next)
    }
  }
  return differing
}

/** What the Domain's disk says, before any install failure is laid over it. */
export function diskDependencyState(domainRoot: string): DependencyState {
  const root = resolve(domainRoot)
  const candidates = candidatesFor(root)
  if (candidates.length === 0) {
    const installRoot = unlockedRoot(root)
    return {
      status: 'no-lockfile',
      installRoot,
      command: { cwd: installRoot, argv: ['pnpm', 'install'] },
      installed: installedManifest(root, '/', SDK) !== null,
    }
  }
  const { root: installRoot, lockfile, importer } = installRootOf(root, candidates)
  const facts = {
    installRoot,
    lockfile: join(installRoot, LOCKFILE),
    command: frozenInstallCommand(installRoot),
  }

  const differences: PackageDifference[] = []
  let present = 0
  let pinned = 0
  const required = { ...importer.dependencies, ...importer.devDependencies }
  for (const [name, locked] of Object.entries(required)) {
    pinned++
    const manifest = installedManifest(root, installRoot, name)
    if (manifest === null) {
      // a linked package is a folder: present is all there is to check
      const linked = /^link:/u.test(locked) && linkExists(join(root, 'node_modules', name))
      if (linked) present++
      else differences.push({ name, locked: locked.split('(')[0]!, installed: null })
      continue
    }
    present++
    const expected = pinnedVersion(locked)
    const installed = installedVersion(manifest)
    if (expected !== null && installed !== expected) {
      differences.push({ name, locked: expected, installed })
    }
  }
  for (const [name, locked] of Object.entries(importer.optionalDependencies)) {
    const manifest = installedManifest(root, installRoot, name)
    const expected = pinnedVersion(locked)
    if (manifest === null || expected === null) continue // a platform may skip an optional one
    const installed = installedVersion(manifest)
    if (installed !== expected) differences.push({ name, locked: expected, installed })
  }

  const nothingInstalled =
    pinned > 0 ? present === 0 : installedManifest(root, installRoot, SDK) === null
  if (nothingInstalled) return { status: 'missing', ...facts }

  const current = readLockfile(join(installRoot, CURRENT_LOCKFILE))
  const transitive = transitiveDifferences(
    importer,
    lockfile,
    current,
    importerId(installRoot, root),
  )
  if (differences.length > 0 || transitive > 0) {
    differences.sort((left, right) => left.name.localeCompare(right.name))
    return { status: 'stale', ...facts, differences, transitive }
  }
  return { status: 'ok', ...facts }
}

function linkExists(path: string): boolean {
  try {
    lstatSync(path)
    return existsSync(path)
  } catch {
    return false
  }
}

// ── install failures ─────────────────────────────────────────────────────────

/** The last failed install at each root, kept until the next install there starts. */
const failures = new Map<string, InstallFailure>()

export function recordInstallFailure(root: string, failure: InstallFailure): void {
  failures.set(resolve(root), failure)
}

export function clearInstallFailure(root: string): void {
  failures.delete(resolve(root))
}

/** The dependencies of the Domain at `domainRoot`: its disk, and the last install's failure there. */
export function dependencyState(domainRoot: string): DependencyState {
  const disk = diskDependencyState(domainRoot)
  if (disk.status !== 'missing' && disk.status !== 'stale') return disk
  const failure = failures.get(resolve(disk.installRoot))
  if (failure === undefined) return disk
  return {
    status: 'install-failed',
    installRoot: disk.installRoot,
    lockfile: disk.lockfile,
    command: disk.command,
    cause: disk.status,
    differences: disk.status === 'stale' ? disk.differences : [],
    transitive: disk.status === 'stale' ? disk.transitive : 0,
    failure,
  }
}

/**
 * What changes on disk when a Domain's install does: its lockfiles, what pnpm last installed, and
 * the Domain's own `node_modules`. Cheap enough to read every few seconds.
 */
export function dependencyFingerprint(domainRoot: string, installRoot: string): string {
  const parts = [
    join(installRoot, LOCKFILE),
    join(installRoot, CURRENT_LOCKFILE),
    join(installRoot, 'node_modules', '.modules.yaml'),
    join(domainRoot, LOCKFILE),
    join(domainRoot, 'package.json'),
    join(domainRoot, 'node_modules'),
    join(domainRoot, 'node_modules', '@astrale-os', 'sdk', 'package.json'),
  ]
  return parts
    .map((path) => {
      try {
        const stat = statSync(path)
        return `${stat.mtimeMs}:${stat.size}`
      } catch {
        return '-'
      }
    })
    .join('|')
}

// ── the proof a read needs ───────────────────────────────────────────────────

declare const readable: unique symbol

/**
 * Dependencies a Domain's Schema may be read with. Only `readableDependencies` makes one, and only
 * from a state Studio can read: the extractors take nothing else.
 */
export interface ReadableDependencies {
  readonly [readable]: true
  /** The Domain (or project) folder the reader resolves packages from. */
  readonly domainRoot: string
  readonly state: DependencyState
}

export function readableDependencies(
  domainRoot: string,
  state: DependencyState = dependencyState(domainRoot),
): ReadableDependencies | null {
  return canRead(state)
    ? ({ domainRoot: resolve(domainRoot), state } as unknown as ReadableDependencies)
    : null
}
