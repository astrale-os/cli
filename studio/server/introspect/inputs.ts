/**
 * What a Domain's bundle is read from, as digests a cache can be keyed by.
 *
 * Neither the extractor island nor the SDK's analysis says which files it reads, so the inputs are
 * a superset of what either can reach:
 *
 * - `sources`: every file under the Domain root, except what no reading of it takes as a source
 *   (`UNAUTHORED_DIRS`: installed packages, version control, Studio and CLI state, build output);
 * - `linked`: every file of each package the Domain links rather than installs (a `workspace:`,
 *   `link:` or `file:` dependency, a sibling Domain say), followed transitively: a link resolves to
 *   a folder outside any `node_modules`, which neither the lockfile nor the install pins;
 * - `config`: the package, TypeScript and Bun configuration and the lockfiles of every folder
 *   above a root read, which module resolution reads too;
 * - `installed`: what is installed, as each `node_modules` read records it, and the Domain's
 *   dependency state and SDK;
 * - the Studio's and the extractor's own extraction, and the entry format.
 *
 * Each component is a digest of its own, so an entry can say which one moved. A file is digested
 * by its content. Within one process, a file whose identity on disk (inode, size, mtime, ctime)
 * has not changed since it was digested is not read again: a write always sets ctime to the time
 * of the write, and a digest is kept only for a file whose ctime is older than the read by more
 * than any filesystem's timestamp step (`SETTLED_NS`), so a write after the read cannot leave the
 * identity as it was. The digests kept are handed on to the next process (`keptDigestsOf`,
 * `keepDigests`) under the same proof, with the file's device besides: a write made while no
 * process ran sets the change time as well.
 */
import { createHash } from 'node:crypto'
import {
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  type BigIntStats,
  type Dirent,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

/** Folders that hold no source a Domain is read from, at any depth under its root. */
export const UNAUTHORED_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  '.domain-studio',
  '.astrale',
  'dist',
  '.dist',
])

/**
 * Under a linked package, its build output may be what it exports (`main: dist/index.js`): only
 * installed packages and tool state are left out.
 */
const UNLINKED_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  '.domain-studio',
  '.astrale',
])

/**
 * Whether `path`, from the root of a Domain or of a package it links, lies in a folder no reading
 * of the Domain takes a source from.
 */
export function isUnread(path: string, under: 'domain' | 'linked' = 'domain'): boolean {
  const skipped = under === 'domain' ? UNAUTHORED_DIRS : UNLINKED_DIRS
  return path.split(/[\\/]/u).some((segment) => skipped.has(segment))
}

/** Configuration module resolution reads in each folder above a root. */
const CONFIG_FILE =
  /^(?:package\.json|bunfig\.toml|pnpm-workspace\.yaml|(?:ts|js)config(?:\..+)?\.json|bun\.lockb?|pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/u

/** What an install leaves to say what it installed, under each `node_modules`. */
const INSTALL_RECORDS = ['.pnpm/lock.yaml', '.modules.yaml', '.package-lock.json']

/** One digest per input, in a fixed order. */
export interface BundleInputComponents {
  format: string
  studio: string
  extractor: string
  sources: string
  linked: string
  config: string
  installed: string
}

export interface BundleInputs {
  key: string
  components: BundleInputComponents
  /**
   * The real folders read outside the Domain root, whose changes move the key too: the packages
   * it links, and any folder a link among its sources leads to.
   */
  linkedRoots: readonly string[]
}

/** What one reading of the inputs digested: each file, and how many it read rather than kept. */
export interface Reading {
  files: string[]
  read: number
}

export interface BundleInputsOf {
  root: string
  /** The Domain definition: under the root, or wherever its configuration selects it. */
  domainFile: string
  /** The entry format, the Schema folder's name, and anything else the caller keys by. */
  format: string
  studio: string
  extractor: string
  /** Facts derived from the install: the dependency state, the SDK's manifest. */
  installed: string
}

export function bundleInputs(
  of: BundleInputsOf,
  reading: Reading = { files: [], read: 0 },
): BundleInputs {
  const root = realPathOf(resolve(of.root))
  const nodeModules = new Set<string>()
  const configFolders = new Set<string>()
  const away = new Set<string>()

  const sources = createHash('sha256')
  walk({ base: root, skipped: UNAUTHORED_DIRS, hash: sources, nodeModules, away, reading }, root)
  const domainFile = realPathOf(resolve(of.domainFile))
  if (!within(domainFile, root))
    digestFile(sources, `domain-file:${domainFile}`, domainFile, reading)
  noteAncestors(root, nodeModules, configFolders)

  // packages linked from any `node_modules` read, then from theirs, until none is new
  const linkedRoots: string[] = []
  const linked = createHash('sha256')
  const scanned = new Set<string>()
  for (let pending = [...nodeModules]; pending.length > 0;) {
    const next: string[] = []
    for (const folder of pending) {
      if (scanned.has(folder)) continue
      scanned.add(folder)
      for (const target of linksIn(folder)) {
        if (target === root || within(target, root) || within(root, target)) continue
        if (linkedRoots.includes(target)) continue
        linkedRoots.push(target)
        const found = new Set<string>()
        linked.update(`root\0${target}\0`)
        walk(
          { base: target, skipped: UNLINKED_DIRS, hash: linked, nodeModules: found, away, reading },
          target,
        )
        noteAncestors(target, found, configFolders)
        next.push(...found)
      }
    }
    pending = next
  }

  const config = createHash('sha256')
  for (const folder of [...configFolders].sort()) {
    for (const name of entriesOf(folder)
      .filter((entry) => !entry.isDirectory() && CONFIG_FILE.test(entry.name))
      .map((entry) => entry.name)
      .sort())
      digestFile(config, join(folder, name), join(folder, name), reading)
  }

  const installed = createHash('sha256')
  installed.update(`${of.installed}\0`)
  for (const folder of [...scanned].sort())
    for (const record of INSTALL_RECORDS)
      digestFile(installed, join(folder, record), join(folder, record), reading)

  const components: BundleInputComponents = {
    format: digestOf(of.format),
    studio: digestOf(of.studio),
    extractor: digestOf(of.extractor),
    sources: sources.digest('hex'),
    linked: linked.digest('hex'),
    config: config.digest('hex'),
    installed: installed.digest('hex'),
  }
  const key = createHash('sha256')
  for (const [name, digest] of Object.entries(components)) key.update(`${name}\0${digest}\0`)
  const outside = [...away].filter(
    (folder) =>
      !within(folder, root) && !linkedRoots.some((linkedRoot) => within(folder, linkedRoot)),
  )
  return { key: key.digest('hex'), components, linkedRoots: [...linkedRoots, ...outside].sort() }
}

/** The components that differ between two readings of the same Domain's inputs. */
export function movedComponents(
  before: BundleInputComponents,
  after: BundleInputComponents,
): Array<keyof BundleInputComponents> {
  return (Object.keys(after) as Array<keyof BundleInputComponents>).filter(
    (name) => before[name] !== after[name],
  )
}

// ─── Walking ─────────────────────────────────────────────────────────────────

interface Walk {
  /** What file paths are digested from. */
  base: string
  skipped: ReadonlySet<string>
  hash: ReturnType<typeof createHash>
  /** Each `node_modules` met, for the packages it links. */
  nodeModules: Set<string>
  /** Each folder a link leads to outside `base`: watching `base` does not see it change. */
  away: Set<string>
  reading: Reading
}

/**
 * Digests every file under `folder`, by its path from the walk's base, in name order. A linked
 * folder is followed once; a `node_modules` is not walked but noted.
 */
function walk(at: Walk, folder: string, visited = new Set<string>([realPathOf(folder)])): void {
  for (const entry of entriesOf(folder).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(folder, entry.name)
    if (entry.name === 'node_modules') {
      at.nodeModules.add(realPathOf(path))
      continue
    }
    if (at.skipped.has(entry.name)) continue
    let directory = entry.isDirectory()
    if (entry.isSymbolicLink()) {
      const stats = statOf(path)
      if (stats === null) {
        at.hash.update(`${relative(at.base, path)}\0dangling\0`)
        continue
      }
      directory = stats.isDirectory()
      if (directory) {
        const real = realPathOf(path)
        if (visited.has(real)) continue
        visited.add(real)
        if (real !== at.base && !within(real, at.base)) at.away.add(real)
      }
    }
    if (directory) walk(at, path, visited)
    else if (entry.isFile() || entry.isSymbolicLink())
      digestFile(at.hash, relative(at.base, path), path, at.reading)
  }
}

/** The `node_modules` and configuration of every folder above `root`, to the filesystem's root. */
function noteAncestors(root: string, nodeModules: Set<string>, configFolders: Set<string>): void {
  for (let folder = dirname(root); ; folder = dirname(folder)) {
    configFolders.add(folder)
    const installed = join(folder, 'node_modules')
    if (statOf(installed)?.isDirectory()) nodeModules.add(realPathOf(installed))
    if (dirname(folder) === folder) return
  }
}

/**
 * The real folders `node_modules` links to that no install holds: a package whose real path has
 * no `node_modules` in it is a folder of sources, pinned neither by a lockfile nor by an install.
 */
function linksIn(nodeModules: string): string[] {
  const targets: string[] = []
  const consider = (path: string) => {
    const real = realPathOf(path)
    if (real.split(sep).includes('node_modules')) return
    if (statOf(real)?.isDirectory()) targets.push(real)
  }
  for (const entry of entriesOf(nodeModules)) {
    if (entry.name.startsWith('.')) continue
    const path = join(nodeModules, entry.name)
    if (entry.name.startsWith('@') && entry.isDirectory()) {
      for (const scoped of entriesOf(path))
        if (scoped.isSymbolicLink()) consider(join(path, scoped.name))
    } else if (entry.isSymbolicLink()) consider(path)
  }
  return targets
}

// ─── Files ───────────────────────────────────────────────────────────────────

interface Digested {
  dev: bigint
  ino: bigint
  size: bigint
  mtimeNs: bigint
  ctimeNs: bigint
  digest: string
}

/** Each file digested in this process, kept while its identity on disk proves it unchanged. */
const digested = new Map<string, Digested>()

/** Older than this at its read, a file's ctime is past any filesystem's timestamp step. */
const SETTLED_NS = 2_000_000_000n

const sameFile = (a: Digested | BigIntStats, b: BigIntStats): boolean =>
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.size === b.size &&
  a.mtimeNs === b.mtimeNs &&
  a.ctimeNs === b.ctimeNs

function digestFile(
  hash: ReturnType<typeof createHash>,
  label: string,
  path: string,
  reading: Reading,
): void {
  const stats = statOf(path)
  if (stats === null || !stats.isFile()) return
  reading.files.push(path)
  hash.update(`${label}\0${contentDigest(path, stats, reading)}\0`)
}

function contentDigest(path: string, stats: BigIntStats, reading: Reading): string {
  const held = digested.get(path)
  if (held !== undefined && sameFile(held, stats)) return held.digest
  reading.read++
  const readAt = BigInt(Date.now()) * 1_000_000n
  let content: Buffer
  try {
    content = readFileSync(path)
  } catch {
    digested.delete(path)
    return 'unreadable'
  }
  const digest = createHash('sha256').update(content).digest('hex')
  const after = statOf(path)
  if (after !== null && sameFile(stats, after) && after.ctimeNs < readAt - SETTLED_NS) {
    digested.set(path, {
      dev: after.dev,
      ino: after.ino,
      size: after.size,
      mtimeNs: after.mtimeNs,
      ctimeNs: after.ctimeNs,
      digest,
    })
  } else digested.delete(path)
  return digest
}

// ─── Digests kept across processes ───────────────────────────────────────────

/** A file's identity on disk when its digest was kept (device, inode, size, mtime, ctime), then the digest. */
type KeptDigest = [
  dev: string,
  ino: string,
  size: string,
  mtimeNs: string,
  ctimeNs: string,
  digest: string,
]

/** The digests a process kept for the files of a reading, by path, for the next process to take. */
export interface KeptDigests {
  format: 1
  files: Record<string, KeptDigest>
}

/** The digests kept for `files`, as the next process can take them (`keepDigests`). */
export function keptDigestsOf(files: readonly string[]): KeptDigests {
  const kept: Record<string, KeptDigest> = {}
  for (const path of files) {
    const held = digested.get(path)
    if (held === undefined) continue
    kept[path] = [
      String(held.dev),
      String(held.ino),
      String(held.size),
      String(held.mtimeNs),
      String(held.ctimeNs),
      held.digest,
    ]
  }
  return { format: 1, files: kept }
}

/**
 * Takes the digests an earlier process kept. Each stands for its file only while the file's
 * identity is the one it was kept with, checked at every reading as a digest of this process's
 * own is; a file this process already digested keeps its own.
 */
export function keepDigests(kept: KeptDigests): void {
  for (const [path, [dev, ino, size, mtimeNs, ctimeNs, digest]] of Object.entries(kept.files)) {
    if (digested.has(path)) continue
    digested.set(path, {
      dev: BigInt(dev),
      ino: BigInt(ino),
      size: BigInt(size),
      mtimeNs: BigInt(mtimeNs),
      ctimeNs: BigInt(ctimeNs),
      digest,
    })
  }
}

const INTEGER = /^\d+$/u
const DIGEST = /^[0-9a-f]{64}$/u

/** Kept digests as a file holds them; anything else, a partial write say, is none. */
export function decodeKeptDigests(value: unknown): KeptDigests | null {
  if (typeof value !== 'object' || value === null) return null
  const { format, files } = value as { format?: unknown; files?: unknown }
  if (format !== 1 || typeof files !== 'object' || files === null) return null
  const kept: Record<string, KeptDigest> = {}
  for (const [path, entry] of Object.entries(files)) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 6 ||
      !entry.slice(0, 5).every((part) => typeof part === 'string' && INTEGER.test(part)) ||
      typeof entry[5] !== 'string' ||
      !DIGEST.test(entry[5])
    )
      return null
    kept[path] = entry as KeptDigest
  }
  return { format: 1, files: kept }
}

function statOf(path: string): BigIntStats | null {
  try {
    return statSync(path, { bigint: true })
  } catch {
    return null
  }
}

function entriesOf(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
  } catch {
    return []
  }
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const within = (path: string, folder: string): boolean => path.startsWith(`${folder}${sep}`)

const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex')
