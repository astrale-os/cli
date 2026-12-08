/**
 * Debounced watch channels per domain:
 *   Domain definition + selected Schema sources → re-introspect → schema-diff (+ compile-error)
 *   any other source the bundle is read from (`introspect/inputs.ts`), the packages it links
 *   included → unless the inputs still read as every answer since the last announcement read
 *   them, the bundle, anatomy and Datasets are dropped → anatomy-diff; the next read rebuilds them
 *   tests/ and the configuration → datasets
 * The studio is read-only, so this only ever pushes; the client refetches.
 */
import chokidar, { type FSWatcher as ChokidarWatcher } from 'chokidar'
import { watch as watchFs } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

import type { DomainHandle } from './registry'

import { broadcast } from '../api/sse'
import {
  invalidate,
  invalidateDatasets,
  invalidateIfMoved,
  linkedRootsOf,
  onLinkedRoots,
  rebuildAndAnnounce,
} from '../introspect/cache'
import { isUnread } from '../introspect/inputs'
import { followLinkedRoots } from './linked'

interface DomainWatchChannels {
  schema: boolean
  sources: boolean
  datasets: boolean
}

const inside = (path: string, root: string): boolean =>
  root === '.' || path === root || path.startsWith(`${root}/`)

/** Route one changed path to a Domain's channels; none where no reading of it is. */
export function domainWatchChannels(handle: DomainHandle, path: string): DomainWatchChannels {
  const absolute = resolve(path)
  const datasets = absolute === resolve(handle.configFile)
  // the Domain definition may be selected from outside the root
  if (absolute === resolve(handle.domainFile)) return { schema: true, sources: false, datasets }
  const rel = relative(handle.root, absolute).split('\\').join('/')
  if (!rel || rel === '..' || rel.startsWith('../') || isUnread(rel)) {
    return { schema: false, sources: false, datasets: false }
  }
  const schema = inside(rel, handle.schemaDirName)
  return { schema, sources: !schema, datasets: datasets || inside(rel, 'tests') }
}

interface DomainWatchHandlers {
  schema(): void
  sources(): void
  datasets(): void
}

const DEBOUNCE_MS = 150

/** Run `fn` once events on a channel have been quiet for DEBOUNCE_MS; the last call's args win. */
function debounced<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  return (...args) => {
    clearTimeout(timer)
    timer = setTimeout(() => fn(...args), DEBOUNCE_MS)
  }
}

function domainWatchHandlers(handle: DomainHandle): DomainWatchHandlers {
  return {
    datasets: debounced(() => {
      invalidateDatasets(handle.id)
      broadcast({ type: 'datasets', domainId: handle.id })
    }),
    schema: debounced(() => {
      // Origin and View declarations are part of the current schema, so schema
      // edits invalidate both render surfaces.
      invalidate(handle.id, 'all')
      void rebuildAndAnnounce(handle.id, broadcast)
    }),
    sources: debounced(() => {
      if (invalidateIfMoved(handle.id)) broadcast({ type: 'anatomy-diff', domainId: handle.id })
    }),
  }
}

/**
 * Chokidar fallback domains take their watchers ONE AT A TIME.
 *
 * Attaching a domain's watchers walks its authored tree and registers a watch per
 * directory — hundreds, for a domain with a large `ui/` or `client/src`. A dozen
 * domains doing that at once held the event loop so completely that the studio's
 * port, open since before indexing, answered nothing for twenty seconds. Queued,
 * the same work leaves gaps the server can serve in.
 */
let attachQueue: Promise<void> = Promise.resolve()

function ready(watcher: ChokidarWatcher): Promise<void> {
  return new Promise((resolve) => {
    watcher.once('ready', () => resolve())
    watcher.once('error', () => resolve())
  })
}

export function watchDomain(handle: DomainHandle): () => void {
  const handlers = domainWatchHandlers(handle)
  // what the Domain reads outside its root, as its last reading of its inputs found
  const links = followLinkedRoots(handlers.sources)
  links.set(linkedRootsOf(handle.id))
  const unfollow = onLinkedRoots((id, roots) => {
    if (id === handle.id) links.set(roots)
  })
  const stopFiles = watchDomainFiles(handle, handlers)
  return () => {
    unfollow()
    links.stop()
    stopFiles()
  }
}

function watchDomainFiles(handle: DomainHandle, handlers: DomainWatchHandlers): () => void {
  const started = performance.now()

  // Bun/modern Node expose the OS recursive watcher on macOS, Windows and Linux.
  // It subscribes without crawling every authored directory first — the crawl is
  // what made a large Domain stop the HTTP loop for tens of seconds. Keep the
  // Chokidar path below for filesystems/runtimes that reject recursive watching.
  try {
    const watcher = watchFs(handle.root, { recursive: true }, (_event, filename) => {
      if (filename === null) {
        handlers.schema()
        handlers.sources()
        handlers.datasets()
        return
      }
      const name = String(filename)
      const channels = domainWatchChannels(
        handle,
        isAbsolute(name) ? name : join(handle.root, name),
      )
      if (channels.schema) handlers.schema()
      if (channels.sources) handlers.sources()
      if (channels.datasets) handlers.datasets()
    })
    watcher.on('error', (error) =>
      console.error(`  Domain Studio — native watcher failed for ${handle.id}:`, error),
    )
    if (process.env.DOMAIN_STUDIO_TIMINGS === '1') {
      console.log(
        `    timing watcher ${handle.id} native=${Math.round((performance.now() - started) * 10) / 10}ms`,
      )
    }
    return () => watcher.close()
  } catch {
    // Recursive watching is not available on every filesystem/runtime. Its
    // portable fallback retains the existing event semantics.
  }

  let closed = false
  const open: ChokidarWatcher[] = []

  const attach = async (): Promise<void> => {
    if (closed) return
    const fallbackStarted = performance.now()
    const watcher = chokidar.watch([handle.root, handle.domainFile], {
      ignoreInitial: true,
      ignored: (path: string) => {
        const rel = relative(handle.root, path)
        return !rel.startsWith('..') && isUnread(rel)
      },
    })
    open.push(watcher)
    watcher.on('all', (_event, path) => {
      const channels = domainWatchChannels(handle, path)
      if (channels.schema) handlers.schema()
      if (channels.sources) handlers.sources()
      if (channels.datasets) handlers.datasets()
    })
    await ready(watcher)
    if (process.env.DOMAIN_STUDIO_TIMINGS === '1') {
      console.log(
        `    timing watcher ${handle.id} fallback=${Math.round((performance.now() - fallbackStarted) * 10) / 10}ms`,
      )
    }
    if (closed) for (const w of open) void w.close()
  }

  // `attach` on both settlements, then swallow: one domain's failure must neither
  // stall the queue nor surface as an unhandled rejection.
  attachQueue = attachQueue.then(attach, attach).catch(() => undefined)

  return () => {
    closed = true
    for (const w of open) void w.close()
  }
}
