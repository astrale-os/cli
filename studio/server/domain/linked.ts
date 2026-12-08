/**
 * The folders Domains read outside their roots (`introspect/inputs.ts`: the packages they link, a
 * sibling Domain say), watched for them. One recursive watcher per folder, shared by every Domain
 * that reads it; each is told when a file it reads there changes, and the watcher closes when the
 * last of them lets go.
 */
import chokidar from 'chokidar'
import { watch as watchFs } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'

import { isUnread } from '../introspect/inputs'

interface SharedWatch {
  close(): void
  followers: Set<() => void>
}

const watched = new Map<string, SharedWatch>()

export interface LinkedFollow {
  /** Follows exactly these folders from now on. */
  set(roots: readonly string[]): void
  stop(): void
}

/** Calls `changed` whenever a file read under one of the folders it is `set` to changes. */
export function followLinkedRoots(changed: () => void): LinkedFollow {
  let held = new Set<string>()
  const release = (root: string) => {
    const shared = watched.get(root)
    if (!shared) return
    shared.followers.delete(changed)
    if (shared.followers.size > 0) return
    shared.close()
    watched.delete(root)
  }
  return {
    set(roots) {
      const next = new Set(roots)
      for (const root of held) if (!next.has(root)) release(root)
      for (const root of next) {
        if (held.has(root)) continue
        let shared = watched.get(root)
        if (!shared) {
          shared = open(root)
          watched.set(root, shared)
        }
        shared.followers.add(changed)
      }
      held = next
    },
    stop() {
      for (const root of held) release(root)
      held = new Set()
    },
  }
}

function open(root: string): SharedWatch {
  const followers = new Set<() => void>()
  const tell = (path: string) => {
    if (isUnread(relative(root, path), 'linked')) return
    for (const follower of followers) follower()
  }
  try {
    const watcher = watchFs(root, { recursive: true }, (_event, filename) => {
      if (filename === null) return tell(root)
      const name = String(filename)
      tell(isAbsolute(name) ? name : join(root, name))
    })
    watcher.on('error', (error) =>
      console.error(`  Domain Studio — watching the linked ${root} failed:`, error),
    )
    return { close: () => watcher.close(), followers }
  } catch {
    // where recursive watching is not available
    const watcher = chokidar.watch(root, {
      ignoreInitial: true,
      ignored: (path: string) => isUnread(relative(root, path), 'linked'),
    })
    watcher.on('all', (_event, path) => tell(path))
    return { close: () => void watcher.close(), followers }
  }
}
