import { readPrivateStore, updatePrivateStore, type FileLockOptions } from './files'
import { paths } from './paths'

const VERSION = 1
/** An id Admin no longer serves is refused there, then read again: the age only drops unused ones. */
const MAXIMUM_AGE_MS = 30 * 24 * 60 * 60 * 1_000
const MAXIMUM_ENTRIES = 256
/** A cache never makes a command wait: a busy lock is a write lost. */
const LOCK: FileLockOptions = Object.freeze({ timeoutMs: 1_000, pollIntervalMs: 25 })

interface Entry {
  /** The Admin Instance, as `@<id>`. */
  readonly instance: string
  /** Unix time in milliseconds of the Admin read that produced this entry. */
  readonly observedAt: number
}

/**
 * Which Instance of one Admin serves one Kernel. Nothing here is secret, and nothing is authority:
 * it says neither who owns the Instance nor who asked, and its reader looks the Instance up again
 * when Admin refuses the id.
 */
export class AdminInstanceCache {
  constructor(
    private readonly path = paths.adminInstances,
    private readonly lock: FileLockOptions = LOCK,
  ) {}

  async get(admin: string, kernel: string, now = Date.now()): Promise<string | undefined> {
    const entry = (await readPrivateStore<Entry>(this.path, VERSION))[encodeKey(admin, kernel)]
    return validEntry(entry, now) ? entry.instance : undefined
  }

  /** Remember the Instance, or forget it when there is none. */
  async set(
    admin: string,
    kernel: string,
    instance: string | undefined,
    now = Date.now(),
  ): Promise<void> {
    await updatePrivateStore<Entry, void>(
      this.path,
      VERSION,
      async (entries) => {
        const key = encodeKey(admin, kernel)
        delete entries[key]
        if (instance !== undefined) entries[key] = { instance, observedAt: now }
        const keys = Object.keys(entries)
        for (const [index, each] of keys.entries()) {
          if (index < keys.length - MAXIMUM_ENTRIES || !validEntry(entries[each], now)) {
            delete entries[each]
          }
        }
        return { value: undefined, changed: true }
      },
      this.lock,
    )
  }
}

export const ADMIN_INSTANCE_CACHE = new AdminInstanceCache()

function validEntry(entry: Entry | undefined, now: number): entry is Entry {
  return (
    typeof entry?.instance === 'string' &&
    /^@[\w-]{1,128}$/u.test(entry.instance) &&
    Number.isSafeInteger(entry.observedAt) &&
    entry.observedAt <= now &&
    now - entry.observedAt < MAXIMUM_AGE_MS
  )
}

function encodeKey(admin: string, kernel: string): string {
  return JSON.stringify([admin, kernel])
}
