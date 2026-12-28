import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rmdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'

import { STUDIO_PACKAGE, studioIsSource } from './studio-package'

const CACHE_FORMAT = 1
const CACHE_DIRECTORY = join('node_modules', '.cache', 'astrale-cli')
const CACHE_FILE = 'embedded-assets.json'
const LOCK_DIRECTORY = 'embedded-assets.lock'
const LOCK_OWNER_FILE = 'owner'
const OUTPUT = join('src', 'generated', 'embedded-assets.ts')
const LOCK_STALE_MS = 5 * 60_000
const LOCK_WAIT_MS = 2 * 60_000

type CacheRecord = {
  format: typeof CACHE_FORMAT
  inputDigest: string
  outputDigest: string
}

const DIRECTORY_INPUTS = [
  { path: 'skills', excludedDirectories: new Set<string>() },
  { path: 'notices', excludedDirectories: new Set<string>() },
  // The node selector island, with its stylesheet, which no module imports.
  { path: join('viewer', 'finder'), excludedDirectories: new Set<string>() },
] as const

const FILE_INPUTS = [
  '.bun-version',
  'THIRD-PARTY-NOTICES.md',
  'package.json',
  'pnpm-lock.yaml',
  'tsconfig.json',
  join('scripts', 'build-embedded-assets.ts'),
  join('scripts', 'build-viewer.ts'),
  join('scripts', 'bundled-notices.ts'),
  join('scripts', 'embedded-assets-cache.ts'),
  join('scripts', 'generate-embedded-assets.ts'),
  join('scripts', 'studio-notices.mjs'),
  join('scripts', 'studio-package.ts'),
  join('src', 'lib', 'view', 'viewer-bundle.ts'),
  join('viewer', 'index.html'),
  join('viewer', 'tsconfig.json'),
] as const

/**
 * What the CLI embeds of Studio's client. From a source checkout, what the client is built from: not
 * what it builds, here and for its browser tests (`dist-e2e`), which a test run writes after the
 * CLI's assets are generated. From the published package, the build it ships.
 */
function studioInputs(studio: string) {
  return studioIsSource(studio)
    ? {
        files: ['package.json', 'tsconfig.json', 'vite.config.ts'],
        directories: [
          { path: 'client', excludedDirectories: new Set(['dist', 'dist-e2e']) },
          { path: 'shared', excludedDirectories: new Set<string>() },
        ],
      }
    : {
        files: ['package.json'],
        directories: [{ path: join('client', 'dist'), excludedDirectories: new Set<string>() }],
      }
}

const MODULE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.json', '.css']

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

async function pathStat(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

async function collectDirectoryFiles(
  directory: string,
  files: Set<string>,
  excludedDirectories: ReadonlySet<string>,
): Promise<void> {
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  )) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (!excludedDirectories.has(entry.name)) {
        await collectDirectoryFiles(path, files, excludedDirectories)
      }
      continue
    }
    files.add(path)
  }
}

function transpilerLoader(path: string): 'ts' | 'tsx' | 'js' | 'jsx' | undefined {
  switch (extname(path)) {
    case '.ts':
    case '.mts':
      return 'ts'
    case '.tsx':
      return 'tsx'
    case '.js':
    case '.mjs':
      return 'js'
    case '.jsx':
      return 'jsx'
    default:
      return undefined
  }
}

async function resolveRelativeModule(importer: string, specifier: string): Promise<string> {
  const clean = specifier.split(/[?#]/u, 1)[0]!
  const base = resolve(dirname(importer), clean)
  const extension = extname(base)
  const candidates = extension
    ? [
        base,
        ...(extension === '.js' || extension === '.mjs'
          ? [base.slice(0, -extension.length) + '.ts', base.slice(0, -extension.length) + '.tsx']
          : []),
      ]
    : [
        base,
        ...MODULE_EXTENSIONS.map((candidate) => base + candidate),
        ...MODULE_EXTENSIONS.map((candidate) => join(base, `index${candidate}`)),
      ]
  for (const candidate of candidates) {
    if ((await pathStat(candidate))?.isFile()) return candidate
  }
  throw new Error(
    `could not resolve embedded viewer import ${JSON.stringify(specifier)} from ${importer}`,
  )
}

async function collectViewerModuleGraph(root: string, files: Set<string>): Promise<void> {
  const pending = [join(root, 'viewer', 'main.ts')]
  const visited = new Set<string>()
  while (pending.length > 0) {
    const current = pending.pop()!
    if (visited.has(current)) continue
    visited.add(current)
    files.add(current)
    const loader = transpilerLoader(current)
    if (!loader) continue
    const source = await readFile(current, 'utf8')
    const imports = new Bun.Transpiler({ loader }).scan(source).imports
    for (const imported of imports) {
      if (!imported.path.startsWith('.')) continue
      const resolved = await resolveRelativeModule(current, imported.path)
      repositoryPath(root, resolved)
      pending.push(resolved)
    }
  }
}

function repositoryPath(root: string, path: string): string {
  const value = within(root, path)
  if (value === undefined) throw new Error(`embedded asset input escapes the repository: ${path}`)
  return value
}

/** `path` from `folder`, with `/` separators, when it lies inside it */
function within(folder: string, path: string): string | undefined {
  const value = relative(folder, path)
  if (value === '..' || value.startsWith('../') || value.startsWith('..\\') || isAbsolute(value)) {
    return undefined
  }
  return value.split('\\').join('/')
}

/**
 * An input's name in the digest: its path in the repository, or, for a Studio package outside it (a
 * Studio checkout linked in as `@astrale-os/studio`), its path in that package.
 */
export function embeddedAssetInputName(root: string, studio: string, path: string): string {
  const inRepository = within(root, path)
  if (inRepository !== undefined) return inRepository
  const inStudio = within(studio, path)
  if (inStudio !== undefined) return `@astrale-os/studio/${inStudio}`
  return repositoryPath(root, path)
}

async function fileDigest(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
}

export function embeddedAssetOutput(root: string): string {
  return join(root, OUTPUT)
}

function cachePath(root: string): string {
  return join(root, CACHE_DIRECTORY, CACHE_FILE)
}

function lockPath(root: string): string {
  return join(root, CACHE_DIRECTORY, LOCK_DIRECTORY)
}

export async function embeddedAssetInputDigest(
  root: string,
  studio: string = STUDIO_PACKAGE,
): Promise<string> {
  const files = new Set<string>()
  const studioInput = studioInputs(studio)
  for (const input of FILE_INPUTS) files.add(join(root, input))
  for (const input of studioInput.files) files.add(join(studio, input))
  // the cloud Studio's page for a folder, where the checkout builds one
  if (studioIsSource(studio))
    for (const input of ['vite.folder.config.ts', 'vite.cloud.overlay.ts'])
      if (existsSync(join(studio, input))) files.add(join(studio, input))
  for (const input of DIRECTORY_INPUTS) {
    await collectDirectoryFiles(join(root, input.path), files, input.excludedDirectories)
  }
  for (const input of studioInput.directories) {
    await collectDirectoryFiles(join(studio, input.path), files, input.excludedDirectories)
  }
  await collectViewerModuleGraph(root, files)

  const hash = createHash('sha256')
  hash.update(`astrale-embedded-assets-cache-v${CACHE_FORMAT}\0bun-${Bun.version}\0`)
  const named = (path: string) => embeddedAssetInputName(root, studio, path)
  for (const path of [...files].sort((left, right) => {
    const leftPath = named(left)
    const rightPath = named(right)
    return leftPath < rightPath ? -1 : leftPath > rightPath ? 1 : 0
  })) {
    const metadata = await lstat(path)
    hash.update(named(path))
    hash.update('\0')
    hash.update(metadata.isSymbolicLink() ? 'link' : `file-${metadata.mode & 0o111}`)
    hash.update('\0')
    hash.update(metadata.isSymbolicLink() ? await readlink(path) : await readFile(path))
    hash.update('\0')
  }
  return hash.digest('hex')
}

async function readCacheRecord(root: string): Promise<CacheRecord | undefined> {
  try {
    const parsed = JSON.parse(await readFile(cachePath(root), 'utf8')) as Partial<CacheRecord>
    if (
      parsed.format !== CACHE_FORMAT ||
      typeof parsed.inputDigest !== 'string' ||
      typeof parsed.outputDigest !== 'string'
    ) {
      return undefined
    }
    return parsed as CacheRecord
  } catch {
    return undefined
  }
}

export async function embeddedAssetCacheIsCurrent(
  root: string,
  inputDigest: string,
): Promise<boolean> {
  const record = await readCacheRecord(root)
  const output = embeddedAssetOutput(root)
  if (!record || record.inputDigest !== inputDigest || !(await pathStat(output))?.isFile()) {
    return false
  }
  return (await fileDigest(output)) === record.outputDigest
}

export async function writeEmbeddedAssetCache(root: string, inputDigest: string): Promise<void> {
  const path = cachePath(root)
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  const record: CacheRecord = {
    format: CACHE_FORMAT,
    inputDigest,
    outputDigest: await fileDigest(embeddedAssetOutput(root)),
  }
  try {
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`)
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}

/**
 * Read the exact owner witness published with the cache lock.
 *
 * It happens: the Studio's introspection driver gives its extractor subprocess a
 * hard deadline and SIGKILLs it, and a SIGKILLed process never reaches the
 * `finally` that removes the lock. Every CLI call takes this lock — even one that
 * only checks the assets are already current — so dead owners must be recovered
 * without deleting a newer acquisition at the same path.
 *
 * A live PID retains ownership irrespective of mtime. An invalid PID witness
 * keeps the stale-age backstop; directories with unknown contents are preserved.
 * New locks publish their unique owner together with the directory.
 */
async function readLockOwner(lock: string): Promise<{ file: string; pid?: number } | undefined> {
  const entries = await readdir(lock).catch(() => [])
  if (entries.length !== 1) return undefined
  const file = entries[0]!
  if (file !== LOCK_OWNER_FILE && !file.startsWith(`${LOCK_OWNER_FILE}.`)) return undefined
  const pid = Number(await readFile(join(lock, file), 'utf8').catch(() => ''))
  return { file, ...(Number.isInteger(pid) && pid > 0 ? { pid } : {}) }
}

function lockOwnerIsGone(pid: number): boolean {
  try {
    // signal 0 checks for the process without touching it
    process.kill(pid, 0)
    return false
  } catch (error) {
    // EPERM means someone else's process holds it — alive, just not ours
    return errorCode(error) === 'ESRCH'
  }
}

async function removeOwnedLock(lock: string, ownerFile: string): Promise<void> {
  // A stale observer names only the owner it observed, never a successor's
  // unique file. A successor makes the directory nonempty, so rmdir cannot
  // remove it even if it replaced the emptied directory between these calls.
  await rm(join(lock, ownerFile), { force: true })
  try {
    await rmdir(lock)
  } catch (error) {
    if (!['ENOENT', 'EEXIST', 'ENOTEMPTY'].includes(errorCode(error) ?? '')) throw error
  }
}

export async function withEmbeddedAssetLock<T>(root: string, action: () => Promise<T>): Promise<T> {
  const cacheDirectory = join(root, CACHE_DIRECTORY)
  const lock = lockPath(root)
  await mkdir(cacheDirectory, { recursive: true })
  // Prepare a nonempty directory before making it the lock. A process killed
  // during preparation leaves no published ownerless lock. Rename cannot replace
  // another nonempty owner directory, so simultaneous contenders stay exclusive.
  const token = `${process.pid}.${randomUUID()}`
  const ownerFile = `${LOCK_OWNER_FILE}.${token}`
  const prepared = `${lock}.${token}.tmp`
  await mkdir(prepared)
  try {
    await writeFile(join(prepared, ownerFile), `${process.pid}\n`)
    const deadline = Date.now() + LOCK_WAIT_MS
    while (true) {
      try {
        await rename(prepared, lock)
        break
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(errorCode(error) ?? '')) throw error
        const owner = await readLockOwner(lock)
        const lockMetadata = await stat(lock).catch(() => undefined)
        if (
          owner &&
          (owner.pid !== undefined
            ? lockOwnerIsGone(owner.pid)
            : lockMetadata && Date.now() - lockMetadata.mtimeMs > LOCK_STALE_MS)
        ) {
          await removeOwnedLock(lock, owner.file)
          continue
        }
        if (Date.now() >= deadline)
          throw new Error('timed out waiting for embedded asset generation')
        await Bun.sleep(100)
      }
    }
  } finally {
    await rm(prepared, { recursive: true, force: true })
  }
  try {
    return await action()
  } finally {
    await removeOwnedLock(lock, ownerFile)
  }
}
