/**
 * Bringing a workspace's Domains online, and pointing the Studio at another folder while it runs.
 *
 * Indexing boots each Domain behind an open port, as many at a time as the engine reads (see
 * `indexDomains`). Opening another folder is the same server reading other Domains: the watcher and
 * any indexing under way stop, the Domains the new folder does not hold leave the registry, the
 * root moves, and the new folder's Domains are indexed behind the answer. A Domain both folders
 * hold stays as it is.
 *
 * It is refused while something that works in the current folder is under way (an agent turn, a
 * Publish), and for a folder that holds no Domain: nothing changes then. A Studio started with no
 * Project open opens its first one the same way.
 */
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import type { ProjectOpen } from '../../shared/contracts/folder'
import type { DomainHandle } from '../domain/registry'

import { commandLine, needsInstall, NEEDS_INSTALL_WORDS } from '../../shared/contracts/dependencies'
import {
  type IndexProgress,
  reportableFolder,
  STUDIO_FOLDER_MAX_LENGTH,
  type StudioWork,
} from '../../shared/contracts/launch'
import { errorMessage } from '../../shared/error-message'
import { startTask } from '../agent/run/coordinator'
import { activeRunCount, anyRunActive } from '../agent/run/live-state'
import { broadcast } from '../api/sse'
import { bootDomain } from '../domain/boot'
import { allDomains, arrangeDomains, unregisterDomain } from '../domain/registry'
import { engineSize } from '../engine/capacity'
import { invalidate, rebuildAndAnnounce } from '../introspect/cache'
import { closingRefusal } from '../launch/closing'
import { rememberFolder } from './folders'
import { IndexPace } from './index-pace'
import { installer } from './install'
import { startKeeping, stopKeeping, type HeldBy, type StartedTurn } from './repositories/keeper'
import { keepsUpToDate } from './repositories/preference'
import { initWorkspaceRoot, projectRoot, stoppers, workspaceRoot } from './root'
import { retargetStudioRuntime } from './runtime'
import { resolveTarget } from './scan'
import { publishing } from './versions/service'
import { watchWorkspace, type WorkspaceWatch } from './watch'

type Boot = typeof bootDomain

/** The indexing under way: asked to stop, it finishes the Domains it is booting and takes no more. */
let indexing: { stop: () => void; done: Promise<unknown>; pace: IndexPace } | undefined

/** How far the indexing under way is, at this moment; null when none is. */
export function indexProgress(): IndexProgress | null {
  return indexing?.pace.at(performance.now()) ?? null
}
let watch: WorkspaceWatch | undefined
let opening = false

/**
 * Bring `domains` online behind an open port, announcing each as it lands, then the Project.
 * Answers how many failed. Stopped early, it has booted only what it had started. `reported` hears
 * how far it is (`IndexProgress`) as each Domain lands or fails, and when the estimate it gave
 * lapses; every page hears it too (`index`), then `null` once the last Domain has landed.
 */
export function indexDomains(
  domains: readonly DomainHandle[],
  boot: Boot = bootDomain,
  reported: (progress: IndexProgress) => void = () => {},
): Promise<{ failed: number }> {
  const queue = [...domains]
  const width = Math.min(engineSize(), queue.length)
  const pace = new IndexPace(domains.length, width)
  let stopped = false
  let failed = 0
  let lapse: ReturnType<typeof setTimeout> | undefined
  // the indexing under way from here, before any Domain can land (a boot that throws at once)
  const mine: NonNullable<typeof indexing> = {
    stop: () => {
      stopped = true
    },
    done: Promise.resolve(),
    pace,
  }
  indexing = mine
  const report = (progress: IndexProgress) => {
    reported(progress)
    if (indexing === mine) broadcast({ type: 'index', index: progress })
  }
  const progress = () => {
    const now = performance.now()
    const landed = pace.landed(now)
    report(landed)
    // an estimate given is taken back when the next Domain is late, unless it lands first
    clearTimeout(lapse)
    if (landed.remainingMs !== undefined)
      lapse = setTimeout(
        () => report(pace.at(performance.now())),
        Math.max(0, pace.holdsUntil() - now),
      )
    return `${String(landed.done).padStart(String(domains.length).length)}/${domains.length}`
  }
  const worker = async (): Promise<void> => {
    for (let h = stopped ? undefined : queue.shift(); h; h = stopped ? undefined : queue.shift()) {
      try {
        const { origin, dependencies, stop } = await boot(h, {
          background: true,
        })
        stoppers.set(h.id, stop)
        const note = needsInstall(dependencies)
          ? ` [dependencies ${NEEDS_INSTALL_WORDS[dependencies.status]}: ${commandLine(dependencies.command)}]`
          : ''
        console.log(`    ${progress()}  ${origin}${note}`)
        broadcast({ type: 'schema-diff', domainId: h.id })
      } catch (error) {
        failed++
        console.error(`    ${progress()}  ✗ ${h.id}: ${errorMessage(error)}`)
      }
    }
  }
  const run = Promise.all(
    // as many at a time as the engine analyses, not more: a Domain booted past that only waits
    // for a worker, and a reader's Domain would wait behind it
    Array.from({ length: width }, () => worker()),
  ).then(() => {
    if (!stopped) broadcast({ type: 'project-domains' })
    return { failed }
  })
  mine.done = run
  void run.finally(() => {
    clearTimeout(lapse)
    if (indexing !== mine) return
    indexing = undefined
    broadcast({ type: 'index', index: null })
  })
  return run
}

/**
 * Keep the registry in sync with `root` — pick up domains added/removed at runtime — and its
 * repositories current (`repositories/keeper.ts`). Started only once the initial set is live: it
 * boots what `stoppers` does not hold yet, and would otherwise re-boot every domain still being
 * indexed.
 */
export function watchRoot(root: string): void {
  if (!existsSync(root) || !statSync(root).isDirectory()) return
  watch = watchWorkspace(root, stoppers)
  startKeeping({
    root,
    domains: allDomains,
    keepUpToDate: () => keepsUpToDate(root),
    holdsOff: heldBy,
    reread: rereadMoved,
    notify: broadcast,
    startTurn,
  })
}

/** The code is not moved under an agent turn, a Publish, an opening or an install. */
function heldBy(): HeldBy | undefined {
  return (
    workUnderWay()[0]?.kind ??
    (installer.runs().some((run) => run.status === 'running') ? 'install' : undefined)
  )
}

/** The Studio's own agent turn (Resolve with agent), followed to its end and its last message. */
async function startTurn(task: {
  title: string
  message: string
}): Promise<StartedTurn | { error: string }> {
  let ended!: (end: { finalText: string }) => void
  const end = new Promise<{ finalText: string }>((resolve) => (ended = resolve))
  const started = await startTask(broadcast, {
    ...task,
    onEnded: (run) =>
      ended({
        finalText: run.events.findLast((event) => event.kind === 'message')?.text ?? '',
      }),
  })
  return 'error' in started ? started : { chatId: started.chatId, ended: end }
}

/**
 * A fast-forward moved the files of `domainIds`: each is read again and announced, as an edit
 * would be, and the folder is scanned for Domains it added or removed.
 */
function rereadMoved(domainIds: readonly string[]): void {
  watch?.rescan()
  for (const id of domainIds) {
    invalidate(id, 'all')
    void rebuildAndAnnounce(id, broadcast).catch((error: unknown) =>
      console.error(`  Domain Studio — reading ${id} failed:`, error),
    )
  }
}

/**
 * End the indexing, the watching and the keeping of the folder being read: once it answers,
 * nothing of that folder registers or boots a Domain, and nothing moves its code.
 */
export async function quiesce(): Promise<void> {
  indexing?.stop()
  const watched = watch
  watch = undefined
  await Promise.all([indexing?.done, watched?.stop(), stopKeeping()])
}

/** The folder a reader named: `~` is their home; a path to `astrale.config.ts` names its Domain. */
function targetOf(path: string): string | undefined {
  const typed = path.trim()
  if (typed === '') return undefined
  const expanded =
    typed === '~' ? homedir() : typed.startsWith('~/') ? join(homedir(), typed.slice(2)) : typed
  return isAbsolute(expanded) ? resolve(expanded) : undefined
}

const refused = (error: string): ProjectOpen => ({ ok: false, error })

/**
 * What is under way in the open folder that opening another, or stopping the Studio, would cut
 * short: what `GET /api/launch` answers as `work`.
 */
export function workUnderWay(): StudioWork[] {
  const work: StudioWork[] = []
  const turns = activeRunCount()
  if (turns > 0) work.push({ kind: 'agent-turn', count: turns })
  const domains = publishing()
  if (domains.length > 0) work.push({ kind: 'publish', domains })
  if (opening) work.push({ kind: 'opening' })
  return work
}

/** Why another folder is not opened, by what is under way. */
const BUSY: Record<StudioWork['kind'], string> = {
  'agent-turn':
    'An agent turn is running here: wait for it to end, or stop it, then open the folder.',
  publish: 'A Publish is running here: wait for it to end, then open the folder.',
  opening: 'Another folder is being opened.',
}

/** Point the Studio at another folder. Nothing changes unless it answers `ok`. */
export async function openWorkspace(path: string, boot: Boot = bootDomain): Promise<ProjectOpen> {
  const target = targetOf(path)
  if (target === undefined) return refused('Give the folder’s full path, from / or ~.')
  const single = target.endsWith('astrale.config.ts')
  const root = single ? dirname(target) : target
  // the app is told each folder opened (`workspace`): one it could not be told is not opened
  if (!reportableFolder(root))
    return refused(
      `The Studio opens a folder whose path has at most ${STUDIO_FOLDER_MAX_LENGTH} characters, and no control character.`,
    )
  if (!existsSync(target)) return refused(`Nothing is at ${target}.`)
  if (!single && !statSync(target).isDirectory()) return refused(`${target} is not a folder.`)
  const current = projectRoot()
  if (current !== null && root === resolve(current))
    return refused('This folder is the one already open.')
  const [busy] = workUnderWay()
  if (busy) return refused(BUSY[busy.kind])
  const closing = closingRefusal()
  if (closing !== undefined) return refused(closing)

  // Registers what it finds; a folder that holds no Domain registers nothing and stops nothing.
  const prior = new Map(allDomains().map((domain) => [domain.id, domain]))
  const found = resolveTarget(target)
  if (found.length === 0) return refused(`No Astrale Domain is in ${root}.`)

  opening = true
  try {
    await quiesce()
    // a turn may have started while the folder's own work was ending
    if (anyRunActive()) {
      watchRoot(workspaceRoot())
      return refused('An agent turn started here meanwhile: stop it, then open the folder.')
    }

    const held = new Map(found.map((domain) => [domain.id, domain]))
    for (const domain of allDomains()) {
      const kept = held.get(domain.id)
      // a Domain both folders hold, read from the same files, stays as it is
      if (kept !== undefined && prior.get(domain.id) === kept) continue
      stoppers.get(domain.id)?.()
      stoppers.delete(domain.id)
      invalidate(domain.id, 'all')
      if (kept === undefined) unregisterDomain(domain.id)
    }
    // a Domain kept from the folder left is listed where this folder's scan finds it
    arrangeDomains(found.map((domain) => domain.id))
    // the folder left is a recent one too, whatever was kept of it before
    if (current !== null) rememberFolder(resolve(current))
    initWorkspaceRoot(root)
    rememberFolder(root)
    retargetStudioRuntime(target)
    console.log(`\n  Domain Studio — opened ${root}: ${found.length} domain(s)`)
    // every page starts again from the new folder; its Domains answer from the registry at once,
    // each one's Schema follows as it is indexed
    broadcast({ type: 'folder', root })
    broadcast({ type: 'project-domains' })
    void indexDomains(
      found.filter((domain) => !stoppers.has(domain.id)),
      boot,
    ).then(() => {
      // a later opening has taken over: its own watcher follows its own indexing
      if (resolve(workspaceRoot()) === root && watch === undefined) watchRoot(root)
    })
    return { ok: true, root, domains: found.length }
  } finally {
    opening = false
  }
}
