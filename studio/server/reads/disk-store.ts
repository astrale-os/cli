/**
 * Facts that never change, kept on this machine for every Studio process: a Publication's bundle, a
 * change report, a verdict. Each is kept by the identity of everything it was read from, so a kept
 * fact is never out of date, only absent. What a fact means, and how it is checked
 * when read back, is its kind's to declare; this module is the mechanics every kind shares:
 *
 * - a fact lives in one file, `<shelf>/<sha256 of its key>`, whose first line names its key: a
 *   file that is not the one asked for reads as absent;
 * - a file is written whole under a partial name, then renamed into place: a reader sees the whole
 *   fact or none. Nothing is synced: a file a crash cut short fails its key or its kind's check;
 * - a read marks the file as just used. Past `bound` bytes, the least recently used files are
 *   dropped until a fifth of the bound is free. No reader holds a file of the store beyond one
 *   read, so nothing in use is dropped from under it;
 * - the store is a cache: a read that fails is a miss, and a write that fails keeps nothing.
 *
 * Several Studios on one machine share the store. Each counts what it wrote since it last looked,
 * and looks again (one listing) before it drops anything.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { remember } from './limits'

export interface DiskStore {
  /** The payload kept under `key` on `shelf`, or nothing. */
  read(shelf: string, key: string): Promise<Uint8Array | undefined>
  /** Keeps `payload` under `key` on `shelf`, replacing what was kept. */
  write(shelf: string, key: string, payload: Uint8Array): Promise<void>
}

/** A writer's partial file older than this was left by a writer that stopped. */
const PARTIAL_AGE_MS = 60 * 60_000
/** What is dropped once the bound is passed: down to this share of it. */
const TRIMMED_TO = 0.8

export function createDiskStore(options: {
  root: string
  bound: number
  now?: () => number
}): DiskStore {
  const now = options.now ?? Date.now
  const fileOf = (shelf: string, key: string) =>
    join(options.root, shelf, createHash('sha256').update(key).digest('hex'))
  /** The bytes this process last saw in the store, with what it wrote since; unknown at first. */
  let held: number | undefined
  let trimming: Promise<void> | undefined

  async function files(): Promise<Array<{ path: string; size: number; usedAt: number }>> {
    const found: Array<{ path: string; size: number; usedAt: number }> = []
    const shelves = await readdir(options.root).catch(() => [])
    for (const shelf of shelves) {
      const names = await readdir(join(options.root, shelf)).catch(() => [])
      for (const name of names) {
        const path = join(options.root, shelf, name)
        const info = await stat(path).catch(() => undefined)
        if (info === undefined) continue
        if (!name.startsWith('.')) found.push({ path, size: info.size, usedAt: info.mtimeMs })
        else if (now() - info.mtimeMs > PARTIAL_AGE_MS) await rm(path, { force: true })
      }
    }
    return found
  }

  async function trim(): Promise<void> {
    const all = await files()
    let total = all.reduce((sum, file) => sum + file.size, 0)
    if (total > options.bound) {
      all.sort((left, right) => left.usedAt - right.usedAt)
      for (const file of all) {
        if (total <= options.bound * TRIMMED_TO) break
        await rm(file.path, { force: true }).catch(() => undefined)
        total -= file.size
      }
    }
    held = total
  }

  return {
    async read(shelf, key) {
      const path = fileOf(shelf, key)
      const bytes = await readFile(path).catch(() => undefined)
      if (bytes === undefined) return undefined
      const end = bytes.indexOf(0x0a)
      if (end < 0 || bytes.subarray(0, end).toString('utf8') !== JSON.stringify(key)) {
        return undefined
      }
      const at = new Date(now())
      await utimes(path, at, at).catch(() => undefined)
      return bytes.subarray(end + 1)
    },

    async write(shelf, key, payload) {
      const directory = join(options.root, shelf)
      const partial = join(directory, `.${randomUUID()}.partial`)
      const header = Buffer.from(`${JSON.stringify(key)}\n`)
      try {
        await mkdir(directory, { recursive: true })
        await writeFile(partial, Buffer.concat([header, payload]))
        await rename(partial, fileOf(shelf, key))
      } catch {
        await rm(partial, { force: true }).catch(() => undefined)
        return
      }
      if (held !== undefined) held += header.length + payload.length
      if (held === undefined || held > options.bound) {
        trimming ??= trim().finally(() => {
          trimming = undefined
        })
        await trimming
      }
    },
  }
}

/** One kind of fact on a store, as JSON, the most recently used ones also held decoded. */
export interface Shelf<V> {
  get(key: string): Promise<V | undefined>
  put(key: string, value: V): Promise<void>
}

export function createShelf<V>(
  store: DiskStore,
  name: string,
  kind: {
    /** How many facts are held decoded in memory at most. */
    memory: number
    /** The fact a kept document holds, or nothing when it holds none: it reads as absent. */
    decode(document: unknown): V | undefined
  },
): Shelf<V> {
  const decoded = new Map<string, V>()
  return {
    async get(key) {
      const held = decoded.get(key)
      if (held !== undefined) {
        remember(decoded, key, held, kind.memory)
        return held
      }
      const payload = await store.read(name, key)
      if (payload === undefined) return undefined
      let document: unknown
      try {
        document = JSON.parse(Buffer.from(payload).toString('utf8'))
      } catch {
        return undefined
      }
      const value = kind.decode(document)
      if (value !== undefined) remember(decoded, key, value, kind.memory)
      return value
    },
    async put(key, value) {
      remember(decoded, key, value, kind.memory)
      await store.write(name, key, Buffer.from(JSON.stringify(value)))
    },
  }
}
