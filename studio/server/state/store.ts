/**
 * store.ts — the gateway for Studio-owned persistence. Under a domain that is
 * `<domain>/.domain-studio/`; under the studio's home on this machine (see state/home.ts)
 * it is the folder itself, since nothing else lives there. It rejects every target
 * outside that directory. Explicit user-requested domain edits (for example
 * environment files or workspace creation) belong to their own feature boundary, not
 * this state store.
 */
import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import { parseJson, type JsonDecoder } from '../../shared/json'
import { isMachineStateRoot } from './home'

const DOT = '.domain-studio'

/** The state folder of a root: the dotted folder of a domain, the folder itself on the machine. */
function dotDir(root: string): string {
  return isMachineStateRoot(root) ? resolve(root) : join(root, DOT)
}

function assertInsideDot(domainRoot: string, target: string): string {
  const abs = resolve(target)
  const root = resolve(dotDir(domainRoot))
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new Error(`state-allowlist violation: ${abs} is outside ${root}`)
  }

  // Lexical containment alone is insufficient: an existing `.domain-studio`
  // symlink (or any symlink below it) could otherwise redirect an allowed path
  // outside the state directory. Resolve every existing prefix against the
  // physical domain root. Resolving domainRoot first intentionally permits the
  // domain root itself to be a symlink.
  let physicalDomainRoot: string
  try {
    physicalDomainRoot = realpathSync(domainRoot)
  } catch {
    physicalDomainRoot = resolve(domainRoot)
  }
  const physicalRoot = isMachineStateRoot(domainRoot)
    ? physicalDomainRoot
    : resolve(physicalDomainRoot, DOT)
  const relativeTarget = relative(root, abs)
  const parts = relativeTarget === '' ? [] : relativeTarget.split(sep)
  let prefix = root
  for (const part of ['', ...parts]) {
    if (part) prefix = join(prefix, part)
    try {
      lstatSync(prefix)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') break
      throw error
    }

    let physicalPrefix: string
    try {
      physicalPrefix = realpathSync(prefix)
    } catch {
      throw new Error(`state-allowlist violation: ${prefix} is an unresolved symlink`)
    }
    if (physicalPrefix !== physicalRoot && !physicalPrefix.startsWith(physicalRoot + sep)) {
      throw new Error(`state-allowlist violation: ${prefix} resolves outside ${physicalRoot}`)
    }
  }
  return abs
}

/** Absolute path of a state file (allow-listed) — for reading/serving. */
export function statePath(domainRoot: string, subpath: string): string {
  return assertInsideDot(domainRoot, join(dotDir(domainRoot), subpath))
}

export function ensureDir(domainRoot: string, subpath = ''): string {
  const target = subpath ? join(dotDir(domainRoot), subpath) : dotDir(domainRoot)
  assertInsideDot(domainRoot, target)
  mkdirSync(target, { recursive: true })
  return target
}

function writeStateFile(domainRoot: string, subpath: string, data: string | Uint8Array): void {
  const abs = statePath(domainRoot, subpath)
  atomicWriteSync(abs, data)
}

/** Atomically publish one complete private file (0600) through a same-directory temporary file. */
export function atomicWriteSync(path: string, data: string | Uint8Array): void {
  const directory = dirname(path)
  const temporary = `${path}.${randomUUID()}.tmp`
  mkdirSync(directory, { recursive: true })

  let descriptor: number | undefined
  try {
    descriptor = openSync(temporary, 'wx', 0o600)
    writeFileSync(descriptor, data)
    fsyncSync(descriptor)
    closeSync(descriptor)
    descriptor = undefined
    renameSync(temporary, path)

    const directoryDescriptor = openSync(directory, 'r')
    try {
      fsyncSync(directoryDescriptor)
    } finally {
      closeSync(directoryDescriptor)
    }
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor)
    try {
      unlinkSync(temporary)
    } catch {
      // The temporary file was either never created or was already renamed.
    }
    throw error
  }
}

export function writeState(domainRoot: string, subpath: string, contents: string): void {
  writeStateFile(domainRoot, subpath, contents)
}

export function writeJson(domainRoot: string, subpath: string, value: unknown): void {
  writeState(domainRoot, subpath, JSON.stringify(value, null, 2))
}

/** Binary write (e.g. dropped documents), allow-listed to the dotted folder. */
export function writeStateBuffer(domainRoot: string, subpath: string, data: Uint8Array): void {
  writeStateFile(domainRoot, subpath, data)
}

export function readState(domainRoot: string, subpath: string): string | null {
  const target = statePath(domainRoot, subpath)
  if (!existsSync(target)) return null
  return readFileSync(target, 'utf8')
}

/** A state file's bytes, as they are on disk; `null` when it is not there. */
export function readStateBytes(domainRoot: string, subpath: string): Uint8Array | null {
  const target = statePath(domainRoot, subpath)
  if (!existsSync(target)) return null
  return readFileSync(target)
}

/**
 * A JSON state file whose loss is the same as its absence — a derived cache, a record a write
 * replaces whole — or `fallback`. A file the Studio reads, changes and writes back goes through
 * `state-file.ts` instead, which never writes over a file it did not read whole.
 */
export function readJson<T>(
  domainRoot: string,
  subpath: string,
  decode: JsonDecoder<T>,
  fallback: T,
): T {
  const raw = readState(domainRoot, subpath)
  if (raw == null) return fallback
  const parsed = parseJson(raw)
  if (parsed === undefined) return fallback
  return decode(parsed) ?? fallback
}

export function listState(domainRoot: string, subpath: string): string[] {
  const target = statePath(domainRoot, subpath)
  if (!existsSync(target)) return []
  return readdirSync(target)
}

export function removeState(domainRoot: string, subpath: string): void {
  const abs = statePath(domainRoot, subpath)
  if (existsSync(abs)) rmSync(abs, { recursive: true, force: true })
}

export function stateExists(domainRoot: string, subpath: string): boolean {
  return existsSync(statePath(domainRoot, subpath))
}

/** Initialise the dotted folder skeleton + a .cache/.gitignore (never touches the user's root .gitignore). */
export function initDotDir(domainRoot: string): void {
  ensureDir(domainRoot)
  ensureDir(domainRoot, 'context/user')
  ensureDir(domainRoot, 'context/auto')
  ensureDir(domainRoot, '.cache')
  if (!stateExists(domainRoot, '.cache/.gitignore'))
    writeState(domainRoot, '.cache/.gitignore', '*\n')
}
