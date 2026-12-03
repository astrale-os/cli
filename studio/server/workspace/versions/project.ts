/**
 * The Project read: every workspace Domain's local facts, where it stands against its
 * Publications, and its dependencies, as one document answered at once from what is held. A fact
 * not held yet reads `reading` while it is read; an answer that changes what the document says is
 * announced (`context.announce`), and the page asks again.
 *
 * Reads run in rounds, one at a time, each in two steps:
 * 1. the local facts wanted: each Domain's sources, and one `git status` per repository;
 * 2. the remote facts of every Domain whose local facts are known: the registry is asked for every
 *    origin the Project names at once, so they go as one question (per 32 origins), and where each
 *    Domain stands and its dependencies follow from the answers.
 *
 * A round is wanted when a Domain is first read, when its sources change (`changed`), when a
 * refresh asks, and, at a read, when a held answer has outlived its freshness: local facts after
 * `LOCAL_FRESH_MS` (an edit in another window, a commit), an index after `INDEX_FRESH_MS`. A held
 * answer is shown, `stale`, until the one replacing it lands. A round that a served document
 * showed under way is announced when it ends, even when nothing changed, so no page is left
 * showing a read that is over.
 */
import type {
  DependencyStanding,
  DomainDependencies,
  DomainLocal,
  DomainSince,
  DomainStanding,
  ProjectRead,
  Reading,
  RegistryIndex,
  Remote,
} from '../../../shared/contracts/versions'
import type { DomainHandle } from '../../domain/registry'
import type { VersionsContext } from './context'
import type { RegistryReader } from './registry/reader'

import { isRegistryOrigin } from '../../../shared/contracts/workspace'
import { createFactCache } from '../../reads/fact-cache'
import { changedUnder, detectGit, gitCommitsSince, readGitTree, type GitTree } from '../git'
import { readLocal } from './local'
import { INDEX_FRESH_MS } from './registry/reader'
import { carriersOf, relationOf } from './relation'

/**
 * How long local facts, and the status of the repository holding them, stand before a read has
 * them read again.
 */
export const LOCAL_FRESH_MS = 5_000

export interface ProjectReader {
  /** What is held now of every workspace Domain; whatever is missing or stale is read meanwhile. */
  read(): ProjectRead
  /**
   * Reads the Domains named again (every one when none), and the registry past its kept answers
   * for them when `fresh`; answers once they are read.
   */
  refresh(options?: { domainIds?: readonly string[]; fresh?: boolean }): Promise<ProjectRead>
  /** The sources of a Domain (every one when none) changed: it is read again. */
  changed(domainId?: string): void
}

/** A fact's answer, or why the Studio could not read it, and whether a read of it is under way. */
interface Held<T> {
  answer?: { value: T } | { error: string }
  reading: boolean
}

interface DomainEntry {
  local: Held<DomainLocal>
  standing: Held<DomainStanding>
  dependencies: Held<DomainDependencies>
  /** When its local facts were last read, and its remote facts. */
  localAt?: number
  remoteAt?: number
}

type Since = { commits: number } | 'elsewhere' | null

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createProjectReader(
  context: VersionsContext,
  registry: RegistryReader,
): ProjectReader {
  const entries = new Map<string, DomainEntry>()
  /** Each repository's working tree, by its top folder, as the last round read it. */
  const trees = new Map<string, GitTree | null>()
  // The commits since a Publication's commit, for one HEAD: they do not change.
  const since = createFactCache<Since>(
    { freshMs: Number.POSITIVE_INFINITY, keeps: (answer) => answer !== null, bound: 512 },
    (key) => {
      const [root, , commit] = key.split('\0') as [string, string, string]
      return gitCommitsSince(root, commit, context.run)
    },
  )
  const wantLocal = new Set<string>()
  const wantFresh = new Set<string>()

  const entryOf = (domainId: string): DomainEntry => {
    let entry = entries.get(domainId)
    if (!entry) {
      entry = {
        local: { reading: false },
        standing: { reading: false },
        dependencies: { reading: false },
      }
      entries.set(domainId, entry)
    }
    return entry
  }
  const topOf = (handle: DomainHandle) => detectGit(handle.root).gitRoot
  const treeOf = (handle: DomainHandle): GitTree | null => {
    const top = topOf(handle)
    return top === undefined ? null : (trees.get(top) ?? null)
  }

  /** Reads one fact into `held`; true when what it says changed. */
  async function settle<T>(held: Held<T>, read: () => Promise<T>): Promise<boolean> {
    held.reading = true
    let answer: { value: T } | { error: string }
    try {
      answer = { value: await read() }
    } catch (error) {
      answer = { error: message(error) }
    }
    held.reading = false
    const changed = JSON.stringify(answer) !== JSON.stringify(held.answer)
    held.answer = answer
    return changed
  }

  // ─── Remote facts, from the answers of one question ─────────────────────────

  async function sinceOf(handle: DomainHandle, commit: string | undefined) {
    const tree = treeOf(handle)
    if (tree === null) return undefined
    const counted =
      commit === undefined || tree.head === null
        ? null
        : await since.read([handle.root, tree.head, commit].join('\0'))
    const standing: DomainSince = { changed: changedUnder(tree, handle.root) }
    if (counted === 'elsewhere') standing.elsewhere = true
    else if (counted !== null) standing.commits = counted.commits
    return standing
  }

  async function standingOf(
    handle: DomainHandle,
    local: DomainLocal,
    index: Remote<RegistryIndex>,
  ): Promise<DomainStanding> {
    const latest = index.status === 'ok' ? index.value.publications[0] : undefined
    const since = await sinceOf(handle, latest?.commit)
    return {
      local,
      index,
      ...(since === undefined ? {} : { since }),
      ...(latest === undefined ? {} : { latest }),
      relation: relationOf(local, index),
      carriedBy: index.status === 'ok' ? carriersOf(index.value, local.revision) : [],
    }
  }

  function dependenciesOf(
    local: DomainLocal,
    indexOf: (origin: string) => Promise<Remote<RegistryIndex>>,
    locals: readonly DomainLocal[],
  ): Promise<DomainDependencies> | DomainDependencies {
    if (local.revision === null) {
      return {
        domainId: local.domainId,
        origin: local.origin,
        revision: null,
        error: local.revisionError ?? 'The local Schema revision is unknown.',
        dependencies: [],
      }
    }
    const revision = local.revision
    return Promise.all(
      local.dependencies.map(async ({ alias, origin, revision: builtAgainst }) => {
        const index = isRegistryOrigin(origin) ? await indexOf(origin) : null
        const copy = locals.find((other) => other.origin === origin)
        const standing: DependencyStanding = {
          alias,
          origin,
          builtAgainst,
          local:
            copy === undefined
              ? null
              : {
                  domainId: copy.domainId,
                  revision: copy.revision,
                  atBuiltAgainst: copy.revision === null ? null : copy.revision === builtAgainst,
                  ...(copy.revisionError === undefined
                    ? {}
                    : { revisionError: copy.revisionError }),
                },
          index,
          carriedBy: index?.status === 'ok' ? carriersOf(index.value, builtAgainst) : [],
        }
        return standing
      }),
    ).then((dependencies) => ({
      domainId: local.domainId,
      origin: local.origin,
      revision,
      dependencies,
    }))
  }

  /** The origins a Domain's remote facts are read from. */
  const originsOf = (local: DomainLocal) => [
    ...(local.origin === null ? [] : [local.origin]),
    ...local.dependencies.map((entry) => entry.origin).filter(isRegistryOrigin),
  ]

  // ─── Rounds ─────────────────────────────────────────────────────────────────

  /** Whether a document was served while the round under way ran. */
  let watched = false

  async function runRound(): Promise<void> {
    watched = false
    const handles = context.domains()
    const start = context.now()
    const past = (entry: DomainEntry) =>
      entry.remoteAt !== undefined && start - entry.remoteAt >= INDEX_FRESH_MS

    // what this round reads anew: sources wanted or never read, and the registry past what it
    // keeps for the Domains a refresh named or whose answers outlived their freshness
    const locals = handles.filter((handle) => {
      const held = entryOf(handle.id).local
      return wantLocal.has(handle.id) || (held.answer === undefined && !held.reading)
    })
    const fresh = new Set(
      handles.filter((handle) => wantFresh.has(handle.id) || past(entryOf(handle.id))),
    )
    wantFresh.clear()
    // a remote fact follows from the sources and the registry: either read anew, it is too
    const renewed = new Set([...locals, ...fresh])
    for (const handle of locals) {
      wantLocal.delete(handle.id)
      const entry = entryOf(handle.id)
      entry.local.reading = true
      entry.localAt = start
    }
    for (const handle of renewed) {
      const entry = entryOf(handle.id)
      entry.standing.reading = true
      entry.dependencies.reading = true
    }

    // 1. local facts: one status per repository, then each Domain's sources
    const tops = new Set(locals.flatMap((handle) => topOf(handle) ?? []))
    await Promise.all(
      // a git that broke says no more than one that is absent
      [...tops].map(async (top) =>
        trees.set(top, await readGitTree(top, context.run).catch(() => null)),
      ),
    )
    // each Domain's sources are announced as they land: a slow Schema holds back no other
    await Promise.all(
      locals.map(async (handle) => {
        const read = () => readLocal(context, handle, treeOf(handle))
        if (await settle(entryOf(handle.id).local, read)) context.announce()
      }),
    )

    // 2. remote facts of every Domain whose local facts are known, from one question
    const now = context.now()
    const known = handles.flatMap((handle) => {
      const entry = entryOf(handle.id)
      const answer = entry.local.answer
      if (answer && 'value' in answer) return [{ handle, local: answer.value }]
      // sources that cannot be read leave nothing to read remotely
      entry.standing.reading = false
      entry.dependencies.reading = false
      return []
    })
    const freshOrigins = new Set(
      known.flatMap(({ handle, local }) => (fresh.has(handle) ? originsOf(local) : [])),
    )
    // every origin asked in this one turn: the reader gathers them into one question
    const asked = new Map<string, Promise<Remote<RegistryIndex>>>()
    for (const origin of new Set(known.flatMap(({ local }) => originsOf(local))))
      asked.set(origin, registry.index(origin, { fresh: freshOrigins.has(origin) }))
    const indexOf = (origin: string) => asked.get(origin) ?? registry.index(origin)
    const all = known.map(({ local }) => local)
    const remote = await Promise.all(
      known.flatMap(({ handle, local }) => {
        const entry = entryOf(handle.id)
        entry.remoteAt = now
        return [
          settle(entry.standing, async () =>
            standingOf(
              handle,
              local,
              local.origin === null
                ? {
                    status: 'failed',
                    message: `The Schema's origin is unknown: ${local.revisionError ?? 'it could not be read.'}`,
                    readAt: new Date(now).toISOString(),
                  }
                : await indexOf(local.origin),
            ),
          ),
          settle(entry.dependencies, async () => dependenciesOf(local, indexOf, all)),
        ]
      }),
    )
    if (remote.includes(true) || watched) context.announce()
  }

  let running: Promise<void> | undefined
  let queued: Promise<void> | undefined
  /** A round that begins after this call: the one under way, if any, may predate what is wanted. */
  function schedule(): Promise<void> {
    if (running === undefined) {
      running = runRound().finally(() => {
        running = undefined
      })
      return running
    }
    queued ??= running.then(() => {
      queued = undefined
      return schedule()
    })
    return queued
  }

  // ─── The document ───────────────────────────────────────────────────────────

  function readingOf<T>(held: Held<T>): Reading<T> {
    const answer = held.answer
    if (answer === undefined) return { state: 'reading' }
    if ('error' in answer)
      return held.reading ? { state: 'reading' } : { state: 'unreadable', message: answer.error }
    return { state: held.reading ? 'stale' : 'known', value: answer.value }
  }

  function document(handles: readonly DomainHandle[]): ProjectRead {
    return {
      domains: handles.map((handle) => {
        const entry = entryOf(handle.id)
        const local = readingOf(entry.local)
        // where a Domain stands follows from its sources: unread, there is nothing to say
        const unread = local.state === 'unreadable' ? local : undefined
        return {
          domainId: handle.id,
          local,
          standing: unread ?? readingOf(entry.standing),
          dependencies: unread ?? readingOf(entry.dependencies),
        }
      }),
    }
  }

  /** Marks what a read finds missing or outlived; whether a round is then wanted. */
  function outlived(handles: readonly DomainHandle[]): boolean {
    const now = context.now()
    let wanted = false
    for (const handle of handles) {
      const entry = entryOf(handle.id)
      if (entry.local.reading || entry.standing.reading) continue
      if (entry.local.answer === undefined) wanted = true
      else if (entry.localAt !== undefined && now - entry.localAt >= LOCAL_FRESH_MS) {
        wantLocal.add(handle.id)
        wanted = true
      } else if (entry.remoteAt !== undefined && now - entry.remoteAt >= INDEX_FRESH_MS)
        wanted = true
    }
    return wanted
  }

  return {
    read() {
      const handles = context.domains()
      const listed = new Set(handles.map((handle) => handle.id))
      for (const domainId of entries.keys()) if (!listed.has(domainId)) entries.delete(domainId)
      if (outlived(handles)) void schedule()
      if (running !== undefined) watched = true
      return document(handles)
    },

    async refresh(options = {}) {
      const named = options.domainIds ?? context.domains().map((handle) => handle.id)
      for (const domainId of named) {
        wantLocal.add(domainId)
        if (options.fresh === true) wantFresh.add(domainId)
      }
      await schedule()
      return document(context.domains())
    },

    changed(domainId) {
      for (const handle of context.domains())
        if (domainId === undefined || handle.id === domainId) wantLocal.add(handle.id)
      void schedule()
    },
  }
}
