/** How the page says what a Domain's dependencies are, and what differs: in a word or two. */
import type { DependencyState, PackageDifference } from '@shared/contracts/dependencies'

import type { DependencyView } from '@/lib/installs'

import { counted } from '../project/words'

/** What is wrong with a Domain's dependencies, in a few words; the page names the Domain. */
export function dependencyHeadline(state: DependencyState): string {
  switch (state.status) {
    case 'ok':
      return 'Dependencies installed'
    case 'missing':
      return 'Dependencies not installed'
    case 'stale':
      return 'Dependencies out of date'
    case 'install-failed':
      return 'Install failed'
    case 'no-lockfile':
      return 'Dependencies not installed'
  }
}

/** The packages that differ, and how many below them. */
export function differencesOf(state: DependencyState): {
  packages: readonly PackageDifference[]
  below: number
} {
  if (state.status === 'stale' || state.status === 'install-failed')
    return { packages: state.differences, below: state.transitive }
  return { packages: [], below: 0 }
}

/** The packages that differ below the direct ones: `+3 indirect`, or `3 packages differ`. */
export function belowSentence(count: number, shown: boolean): string {
  if (shown) return `+${count} indirect`
  return counted(count, 'package differs', 'packages differ')
}

type Unready = Exclude<DependencyView, { kind: 'ready' }>

/** A view's state as the slim bar and the Domain page say it, in a word or two. */
export function viewState(view: Unready): string {
  switch (view.kind) {
    case 'installing':
      return 'installing…'
    case 'install':
      return view.state.status === 'stale' ? 'out of date' : 'not installed'
    case 'failed':
      return 'install failed'
    case 'unpinned':
      return view.failure ? 'install failed' : 'not installed'
  }
}

/**
 * The tone a view's state is said in: a warning when something went wrong or differs from what
 * the lockfile pins; quiet while it installs, and for a Domain nothing was installed for yet, as
 * a new one is.
 */
export function stateTone(view: Unready): 'warning' | 'muted' {
  if (view.kind === 'installing') return 'muted'
  if (view.kind === 'unpinned') return view.failure ? 'warning' : 'muted'
  return 'warning'
}

/** One cause the Project's line says: the Domains it concerns, and its state. */
interface LineCause {
  kind: Unready['kind']
  /** the one Domain's folder, else how many */
  who: string
  state: string
  tone: 'warning' | 'muted'
}

const LINE_ORDER: readonly Unready['kind'][] = ['install', 'failed', 'unpinned', 'installing']

/**
 * What the Project's line says, one cause per kind of view, in this order: to install, failed,
 * without a lockfile, installing. A cause of one Domain names its folder (`folders`, by id), never
 * its id; of several, counts them.
 */
export function lineCauses(
  views: ReadonlyMap<string, DependencyView>,
  folders: ReadonlyMap<string, string>,
): LineCause[] {
  const byKind = new Map<Unready['kind'], Array<{ id: string; view: Unready }>>()
  for (const [id, view] of views) {
    if (view.kind === 'ready') continue
    byKind.set(view.kind, [...(byKind.get(view.kind) ?? []), { id, view }])
  }
  return LINE_ORDER.flatMap((kind) => {
    const group = byKind.get(kind) ?? []
    const [only] = group
    if (!only) return []
    const who =
      group.length === 1 ? (folders.get(only.id) ?? '1 Domain') : `${group.length} Domains`
    const states = new Set(group.map(({ view }) => viewState(view)))
    // Domains to install, some missing and some out of date, share one state
    const state = states.size === 1 ? viewState(only.view) : 'to install'
    const tone = group.some(({ view }) => stateTone(view) === 'warning') ? 'warning' : 'muted'
    return [{ kind, who, state, tone }]
  })
}

/** A Domain's folder as the Project's line names it: its last segment. */
export function folderName(path: string): string {
  return path.split(/[/\\]/u).filter(Boolean).at(-1) ?? path
}
