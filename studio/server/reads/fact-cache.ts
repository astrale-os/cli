/**
 * Facts read from elsewhere, kept by identity. What an answer means is the fact kind's to declare
 * (`FactKind`: how long one stays fresh, which answers are kept, how many); this module is the
 * mechanics every kind shares:
 *
 * - one read per identity at a time: a reader who arrives while it runs joins it, `fresh` too;
 * - a fresh answer is served as it is; a stale one is served at once while one read in the
 *   background replaces it (stale-while-revalidate); `fresh` waits for a new read;
 * - an answer the kind does not keep reaches the readers of its own read and no one after: the
 *   next reader asks again, and a stale answer it replaced is dropped with it;
 * - at most `bound` identities are kept, the least recently read dropped first.
 */

export interface FactKind<V> {
  /** How long an answer stands before a reader has it read again; `Infinity` never expires. */
  readonly freshMs: number
  /** Whether an answer is kept for later readers. */
  readonly keeps: (answer: V) => boolean
  /** How many identities are kept at most. */
  readonly bound: number
}

export interface FactCache<V> {
  read(key: string, options?: { fresh?: boolean }): Promise<V>
  /** Drop what is held of `key`, or of every key; a read under way then lands nowhere. */
  forget(key?: string): void
}

interface Entry<V> {
  /** The kept answer, and when the read that answered it began. */
  held?: { answer: V; at: number }
  running?: Promise<V>
}

export function createFactCache<V>(
  kind: FactKind<V>,
  load: (key: string) => Promise<V>,
  now: () => number = Date.now,
): FactCache<V> {
  const entries = new Map<string, Entry<V>>()

  /** Mark `key` as the most recently read, and drop the least recent past the bound. */
  const touch = (key: string, entry: Entry<V>) => {
    entries.delete(key)
    entries.set(key, entry)
    for (const [oldest, candidate] of entries) {
      if (entries.size <= kind.bound) break
      if (oldest !== key && candidate.running === undefined) entries.delete(oldest)
    }
  }

  const start = (key: string, entry: Entry<V>): Promise<V> => {
    const at = now()
    const settle = (answer: V | undefined, kept: boolean) => {
      if (entries.get(key) !== entry || entry.running !== running) return
      entry.running = undefined
      if (kept) entry.held = { answer: answer as V, at }
      else {
        entry.held = undefined
        entries.delete(key)
      }
    }
    const running = load(key).then(
      (answer) => {
        settle(answer, kind.keeps(answer))
        return answer
      },
      (error: unknown) => {
        settle(undefined, false)
        throw error
      },
    )
    entry.running = running
    return running
  }

  const isFresh = (held: { at: number }) => now() - held.at < kind.freshMs

  return {
    read(key, options = {}) {
      const entry = entries.get(key) ?? {}
      touch(key, entry)
      if (entry.running) return entry.running
      if (entry.held && !options.fresh) {
        if (isFresh(entry.held)) return Promise.resolve(entry.held.answer)
        // the stale answer is served now; whoever reads next has the new one
        start(key, entry).catch(() => undefined)
        return Promise.resolve(entry.held.answer)
      }
      return start(key, entry)
    },
    forget(key) {
      if (key === undefined) entries.clear()
      else entries.delete(key)
    },
  }
}
