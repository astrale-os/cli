/**
 * The Project map: a pure projector from what the Project level knows to a Scene, so the
 * Project moves, selects and remembers on the Studio's own canvas like every other level.
 *
 * - Each Domain of the Project is one card: its icon and name, the version published, and one
 *   state at most, a dot and a word (`draftBadge`): nothing when its Draft is what is published.
 * - Each dependency is one line, from the dependent to the Domain it depends on. It is quiet
 *   unless a version of the dependency above the one built against breaks the dependent.
 * - A dependency outside the Project (the Kernel, Shell…) is a quieter card: nothing a Schema
 *   depends on is silently absent. The Kernel's lines say no verdict: the registry carries
 *   nothing of it to judge.
 * - The map leads its links across or down, whichever reads it larger whole: a Project of few
 *   Domains stands as a stack, what each depends on below it.
 * - The Index lists the Domains only, the Project's first, those outside it quieter.
 *
 * The cost guard: past `MAP_DOMAIN_BUDGET` Project Domains the rest are counted, not drawn.
 */

import type {
  DependencyCompatibility,
  PublicationRelation,
  RemoteFailure,
} from '@shared/contracts/versions'

import { commandLine, NEEDS_INSTALL_WORDS, needsInstall } from '@shared/contracts/dependencies'
import { isRegistryOrigin } from '@shared/contracts/workspace'

import type {
  Scene,
  SceneBadge,
  SceneEntry,
  SceneFold,
  SceneLink,
  SceneNode,
  SceneTone,
} from '../scene/types'
import type { DomainFacts, Fact } from './facts'

import { draftBadge, draftOf, publishedOf } from '../project/draft'
import { domainIconsOf, domainOfOrigin, keptUnread, originOf, valueOf } from './facts'
import {
  domainName,
  failureWords,
  relationLabel,
  relationNeedsAction,
  relationSentence,
  tally,
  tallyLabel,
} from './words'

/** The most Project Domains the map draws; the rest are counted. */
export const MAP_DOMAIN_BUDGET = 160

/** The selection target of a Project Domain's card. */
export function domainNodeId(domainId: string): string {
  return `domain:${domainId}`
}

/** The selection target of a Domain the Project does not hold, by its origin. */
export function originNodeId(origin: string): string {
  return `origin:${origin}`
}

/** The group of the Domains the Project does not hold. */
export const OUTSIDE_GROUP = 'group:outside'

/** The Index's group of the Project's own Domains. */
export const PROJECT_GROUP = 'group:project'

/** The selection target of one dependency link. */
export function dependencyLinkId(domainId: string, alias: string): string {
  return `dependency:${domainId}:${alias}`
}

/** What a selection target names on the Project map. */
export type WorkspaceTarget =
  | { kind: 'domain'; domainId: string }
  | { kind: 'origin'; origin: string }
  | { kind: 'dependency'; domainId: string; alias: string }

export function targetOf(id: string | undefined): WorkspaceTarget | undefined {
  if (!id) return undefined
  if (id.startsWith('domain:')) return { kind: 'domain', domainId: id.slice('domain:'.length) }
  if (id.startsWith('origin:')) return { kind: 'origin', origin: id.slice('origin:'.length) }
  const link = /^dependency:([^:]+):(.+)$/.exec(id)
  if (link) return { kind: 'dependency', domainId: link[1]!, alias: link[2]! }
  return undefined
}

const STATUS_WORDS: Record<RemoteFailure['status'], string> = {
  'signed-out': 'signed out',
  offline: 'offline',
  'not-found': 'not found',
  refused: 'refused',
  failed: "can't tell",
}

/** A remote failure in two words, as a badge or a link label reads it. */
export function statusWords(failure: Pick<RemoteFailure, 'status'>): string {
  return STATUS_WORDS[failure.status]
}

/** A cause outside every Domain that keeps the registry unread: the session's. */
type SessionStatus = Extract<RemoteFailure['status'], 'signed-out' | 'offline'>

const isSession = (status: string): status is SessionStatus =>
  status === 'signed-out' || status === 'offline'

/**
 * A registry read the session refused, said as the Project panel says it: the cause in two
 * words, with the one thing that ends it as its title.
 */
function sessionBadge(status: SessionStatus): SceneBadge {
  const words = failureWords({ status }, 'the registry')
  return {
    label: statusWords({ status }),
    tone: 'muted',
    title: `${words.headline} ${words.remedy}`,
    dot: true,
  }
}

/** The session cause that refused a Domain's index read, if one did. */
function indexRefusal(domain: DomainFacts): SessionStatus | undefined {
  const status = valueOf(domain.standing)?.index.status
  return status !== undefined && isSession(status) ? status : undefined
}

/**
 * A local version's relation to the registry's Publications as the map's Domain card says it, a
 * state whose sentence is its title: in the warning tone where it asks the author to act before
 * publishing, in the Domain's tone ahead of them, quiet otherwise. A page beside the map wears
 * the same badge (`BadgeView`).
 */
export function relationBadge(
  relation: PublicationRelation,
  facts: { origin: string | null; declared: string | null },
): SceneBadge {
  const state = { label: relationLabel(relation), title: relationSentence(relation, facts) }
  if (relationNeedsAction(relation)) return { ...state, tone: 'warning', dot: true }
  if (relation.kind === 'ahead') return { ...state, tone: 'node', dot: true }
  return { ...state, tone: 'muted', dot: true }
}

/**
 * A Domain's standing as its map card's first badge says it: the session's cause where the
 * registry read was refused, the read still running or failing, else its `relationBadge`; none
 * before the read starts.
 */
export function standingBadge(domain: DomainFacts): SceneBadge | undefined {
  const blocked = dependencyBadge(domain)
  if (blocked) return blocked
  const standing = domain.standing
  const refused = indexRefusal(domain)
  if (refused) return sessionBadge(refused)
  if (standing.status === 'loading')
    return { label: 'reading…', tone: 'muted', title: 'Reading the registry…', dot: true }
  if (standing.status === 'error')
    return { label: "can't tell", tone: 'muted', title: standing.message, dot: true }
  if (standing.status === 'ready') {
    const local = valueOf(domain.local)
    return relationBadge(standing.value.relation, {
      origin: originOf(domain),
      declared: local?.declared ?? null,
    })
  }
  return undefined
}

/**
 * What a Domain's dependencies say while they keep it from being read, a state whose sentence is
 * its title: its standing, in place of everything that follows from an unread Schema (no
 * revision, no judgement, no relation).
 */
export function dependencyBadge(domain: DomainFacts): SceneBadge | undefined {
  const state = domain.summary.dependencies
  if (!state || !keptUnread(domain)) return undefined
  const unread = 'its Schema is read once they are installed.'
  if (state.status === 'install-failed')
    return {
      label: 'install failed',
      tone: 'warning',
      title: `Its dependencies failed to install: ${unread}`,
      dot: true,
    }
  if (needsInstall(state))
    return {
      label: 'install needed',
      tone: 'warning',
      title: `Its dependencies are ${NEEDS_INSTALL_WORDS[state.status]}: ${unread}`,
      dot: true,
    }
  return {
    label: 'no lockfile',
    tone: 'warning',
    title: `Its dependencies are not installed, and no lockfile pins them: ${commandLine(state.command)}`,
    dot: true,
  }
}

/** A Domain's card icon: its own artwork when it declares one (`SceneIcon.domain`). */
function domainIcon(origin: string, icons: ReadonlyMap<string, string>): SceneNode['icon'] {
  const svg = icons.get(origin)
  return { domain: { origin, ...(svg === undefined ? {} : { svg }) } }
}

function domainNode(domain: DomainFacts, icons: ReadonlyMap<string, string>): SceneNode {
  const origin = originOf(domain)
  const draft = draftOf(domain)
  const badge = draftBadge(draft)
  const published = publishedOf(draft)
  return {
    id: domainNodeId(domain.summary.id),
    anchor: `domain.${origin}`,
    anchorDomain: domain.summary.id,
    kind: 'Domain',
    shape: 'card',
    label: domainName(origin),
    ...(published === undefined ? {} : { sublabel: published }),
    icon: domainIcon(origin, icons),
    tone: 'node',
    ...(badge ? { badges: [badge] } : {}),
  }
}

/** A Domain outside the Project: read-only, so it carries no state of its own. */
function otherDomainNode(origin: string, icons: ReadonlyMap<string, string>): SceneNode {
  return {
    id: originNodeId(origin),
    kind: 'other Domain',
    shape: 'card',
    label: domainName(origin),
    group: OUTSIDE_GROUP,
    icon: domainIcon(origin, icons),
    tone: 'muted',
  }
}

/** What a dependency link says of the dependency's versions, in a few words. */
export interface LinkVerdict {
  label?: string
  breaks: boolean
  /** the verdicts are known */
  judged: boolean
  title?: string
}

/** The verdict a dependency's link carries, shared by the map and the Domain page. */
export function linkVerdict(
  compatibility: Fact<unknown>,
  dependency: DependencyCompatibility | undefined,
): LinkVerdict {
  if (compatibility.status === 'loading') return { label: 'judging…', breaks: false, judged: false }
  if (compatibility.status === 'error')
    return { label: "can't tell", breaks: false, judged: false, title: compatibility.message }
  if (compatibility.status !== 'ready' || !dependency) return { breaks: false, judged: false }
  const localBreaks =
    dependency.local?.verdict.status === 'ok' && !dependency.local.verdict.value.compatible
  // no Publication to judge against: only a Project copy can break
  if (dependency.publications === null)
    return localBreaks
      ? { label: 'breaks the Project copy', breaks: true, judged: true }
      : NOTHING_TO_JUDGE
  if (dependency.publications.status !== 'ok')
    return {
      label: localBreaks ? 'breaks the Project copy' : statusWords(dependency.publications),
      breaks: localBreaks,
      judged: localBreaks,
      title: dependency.publications.message,
    }
  const counts = tally(dependency)!
  const label = localBreaks ? `${tallyLabel(counts)} · breaks the Project copy` : tallyLabel(counts)
  return { label, breaks: counts.breaks > 0 || localBreaks, judged: counts.unknown === 0 }
}

const NOTHING_TO_JUDGE: LinkVerdict = { breaks: false, judged: true }

/**
 * The verdict `domain`'s link to its dependency `origin` carries. Nothing is awaited of a
 * dependency the registry carries nothing of: its link says a verdict only once one is read.
 */
export function dependencyVerdict(domain: DomainFacts, origin: string): LinkVerdict {
  const dependency = valueOf(domain.compatibility)?.dependencies.find(
    (candidate) => candidate.origin === origin,
  )
  if (!dependency && !isRegistryOrigin(origin)) return NOTHING_TO_JUDGE
  return linkVerdict(domain.compatibility, dependency)
}

/** A verdict's tone: it breaks, it holds, or it is not known yet. */
export function verdictTone(verdict: LinkVerdict): SceneTone {
  return verdict.breaks ? 'warning' : verdict.judged ? 'success' : 'muted'
}

/** The Project map of `domains`, in the order given. */
export function projectWorkspace(domains: readonly DomainFacts[]): Scene {
  const drawn = domains.slice(0, MAP_DOMAIN_BUDGET)
  const icons = domainIconsOf(domains)
  const nodes: SceneNode[] = drawn.map((domain) => domainNode(domain, icons))
  const links: SceneLink[] = []
  const others = new Set<string>()

  for (const domain of drawn) {
    const local = valueOf(domain.local)
    if (!local) continue
    for (const dependency of local.dependencies) {
      const home = domainOfOrigin(drawn, dependency.origin)
      let to: string
      if (home && home.summary.id !== domain.summary.id) to = domainNodeId(home.summary.id)
      else {
        to = originNodeId(dependency.origin)
        others.add(dependency.origin)
      }
      // a line says something only when the dependency no longer holds
      const { breaks } = dependencyVerdict(domain, dependency.origin)
      links.push({
        id: dependencyLinkId(domain.summary.id, dependency.alias),
        kind: 'dependency',
        label: breaks ? 'breaks' : '',
        name: `${domainName(originOf(domain))} → ${domainName(dependency.origin)}`,
        from: { nodes: [domainNodeId(domain.summary.id)] },
        to: { nodes: [to] },
        directed: true,
        ...(breaks ? { tone: 'warning' } : {}),
      })
    }
  }

  for (const origin of [...others].sort()) nodes.push(otherDomainNode(origin, icons))

  const folded: SceneFold[] = []
  if (domains.length > drawn.length)
    folded.push({
      label: 'Domains',
      count: domains.length - drawn.length,
      reason: `not drawn: the map draws at most ${MAP_DOMAIN_BUDGET}; the Project panel lists every one`,
    })
  const outside = { id: OUTSIDE_GROUP, label: 'Outside this Project' }
  const scene: Omit<Scene, 'key'> = {
    nodes,
    links,
    groups: others.size > 0 ? [outside] : [],
    folded,
    trunkLabel: 'labels',
    linkNames: 'focus',
    flow: 'either',
    index: {
      groups: [
        { id: PROJECT_GROUP, label: 'This Project' },
        { ...outside, quiet: true },
      ],
      entries: nodes.map(indexEntry),
    },
  }
  return { key: `workspace:${digest(JSON.stringify(scene))}`, ...scene }
}

/**
 * A Domain as the Index lists it: its icon, name and version, under the Project's group or, quieter,
 * the outside one.
 */
function indexEntry(node: SceneNode): SceneEntry {
  return {
    id: node.id,
    ...(node.anchor ? { anchor: node.anchor } : {}),
    ...(node.anchorDomain ? { anchorDomain: node.anchorDomain } : {}),
    label: node.label,
    ...(node.sublabel ? { sublabel: node.sublabel } : {}),
    ...(node.badges?.[0] ? { state: node.badges[0] } : {}),
    group: node.group ?? PROJECT_GROUP,
    ...(node.icon ? { icon: node.icon } : {}),
  }
}

/** A short, stable digest of a string (FNV-1a), for the Scene's key. */
function digest(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}
