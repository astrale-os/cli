/**
 * The Project map: a pure projector from what the Project level knows to a Scene, so the
 * Project moves, selects and remembers on the Studio's own canvas like every other level.
 *
 * - Each Domain of the Project is one card: its icon and name, its declared version, and its
 *   states, each a dot and a word whose sentence is read on hover: where it stands against its
 *   last Publication, the bump its changes require once judged, and its build state.
 * - Each dependency is one line, from the dependent to the Domain it depends on, that says what
 *   it means by its tone and dash: the verdict on the dependency's Publications above the one
 *   the dependent is built against — a version the dependent is past never warns. Its words (the
 *   versions built against, the verdict) are read once it is lit or under the pointer.
 * - A dependency outside the Project (the Kernel, Shell…) is a quieter card: nothing a Schema
 *   depends on is silently absent. The Kernel's lines say no verdict: the registry carries
 *   nothing of it to judge.
 * - The map leads its links across or down, whichever reads it larger whole: a Project of few
 *   Domains stands as a stack, what each depends on below it.
 * - The Index lists the Domains only, the Project's first, those outside it quieter.
 * - Every fact still being read, not asked for, or unreadable says so on the card or the link.
 *
 * The cost guard: past `MAP_DOMAIN_BUDGET` Project Domains the rest are counted, not drawn.
 */

import type {
  DependencyCompatibility,
  DependencyStanding,
  DomainLocal,
  PublicationRelation,
  RemoteFailure,
} from '@shared/contracts/versions'

import { commandLine, NEEDS_INSTALL_WORDS, needsInstall } from '@shared/contracts/dependencies'
import { isRegistryOrigin } from '@shared/contracts/workspace'

import type {
  Scene,
  SceneBadge,
  SceneCount,
  SceneEntry,
  SceneFold,
  SceneLink,
  SceneNode,
  SceneRow,
  SceneTone,
} from '../scene/types'
import type { DomainFacts, Fact } from './facts'

import { listed } from '../scene/types'
import { domainIconsOf, domainOfOrigin, keptUnread, originOf, valueOf } from './facts'
import {
  bumpWords,
  counted,
  domainName,
  failureWords,
  nextVersion,
  relationLabel,
  relationNeedsAction,
  relationSentence,
  requiredBump,
  tally,
  tallyLabel,
  unjudgedWithoutEnvironment,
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
 * What a card says of its changes. A judgement the session refuses — its index read already
 * refused, or its own read — is said once, as the session's cause: never as a judgement still
 * running, nor as a change that cannot be judged. A Project that declares no Environment has
 * nothing to publish: its unjudged changes are no badge.
 */
function changesBadges(domain: DomainFacts): SceneBadge[] {
  if (dependencyBadge(domain)) return []
  const changes = domain.changes
  const refused = indexRefusal(domain)
  if (changes.status === 'loading')
    return refused
      ? []
      : [{ label: 'judging…', tone: 'muted', title: 'Judging its changes…', dot: true }]
  if (changes.status === 'error') return [unjudgedBadge(changes.message)]
  if (changes.status !== 'ready') return []
  const report = changes.value
  if (report.status !== 'ok' && isSession(report.status))
    return refused ? [] : [sessionBadge(report.status)]
  // nothing to publish, so nothing to judge: the card's "publishes to" row says it
  if (unjudgedWithoutEnvironment(valueOf(domain.local), report)) return []
  if (report.status !== 'ok') return [unjudgedBadge(report.message)]
  const bump = requiredBump(report.value)
  if (bump === undefined || report.value.changes.length === 0) return []
  const required = `The changes since ${report.value.baseline ?? 'the last Publication'} require ${bumpWords(bump)}.`
  const next = nextVersion(report.value)
  // a version that does not reach the bump says which one would: the bump is in its title
  if (next !== undefined)
    return [
      {
        label: `needs ${next}`,
        tone: 'warning',
        title: `${required} ${report.value.declared} does not reach it: declare ${next}.`,
        dot: true,
      },
    ]
  return [{ label: `${bump} bump`, tone: 'muted', title: required, dot: true }]
}

/** Changes the registry or the platform could not judge, with their reason as the title. */
function unjudgedBadge(reason: string): SceneBadge {
  return {
    label: 'unjudged',
    tone: 'warning',
    title: `Its changes can't be judged: ${reason}`,
    dot: true,
  }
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

function buildBadges(domain: DomainFacts, local: DomainLocal | undefined): SceneBadge[] {
  if (dependencyBadge(domain)) return []
  const badges: SceneBadge[] = []
  if (local && local.revision === null)
    badges.push({
      label: 'not admitted',
      tone: 'warning',
      title: `Its Schema is not admitted: ${local.revisionError ?? 'the installed SDK does not admit the current Schema.'}`,
      dot: true,
    })
  if (domain.local.status === 'error')
    badges.push({
      label: 'unreadable',
      tone: 'warning',
      title: `Its sources are unreadable: ${domain.local.message}`,
      dot: true,
    })
  return badges
}

/** A card's rows, read near: what it publishes, and where. Revisions and commits stay on its page. */
function domainRows(domain: DomainFacts, local: DomainLocal | undefined): SceneRow[] {
  const id = domainNodeId(domain.summary.id)
  const rows: SceneRow[] = []
  const standing = valueOf(domain.standing)
  if (standing?.latest)
    rows.push({
      id: `${id}:latest`,
      label: 'latest',
      detail: `${standing.latest.version}${standing.latest.yanked ? ' (yanked)' : ''}`,
    })
  if (local) {
    const names = local.environments.environments.map((entry) => entry.name)
    rows.push({
      id: `${id}:environments`,
      label: 'publishes to',
      detail: !local.environments.declared
        ? 'no Environment'
        : names.length > 0
          ? listed(names)
          : 'unreadable',
    })
  }
  return rows
}

/** A Domain's card icon: its own artwork when it declares one (`SceneIcon.domain`). */
function domainIcon(origin: string, icons: ReadonlyMap<string, string>): SceneNode['icon'] {
  const svg = icons.get(origin)
  return { domain: { origin, ...(svg === undefined ? {} : { svg }) } }
}

function domainNode(domain: DomainFacts, icons: ReadonlyMap<string, string>): SceneNode {
  const local = valueOf(domain.local)
  const origin = originOf(domain)
  const report = valueOf(domain.changes)
  const counts: SceneCount[] = []
  if (report?.status === 'ok') counts.push({ label: 'changes', value: report.value.changes.length })
  const standing = standingBadge(domain)
  const badges = [
    ...(standing ? [standing] : []),
    ...changesBadges(domain),
    ...buildBadges(domain, local),
  ]
  return {
    id: domainNodeId(domain.summary.id),
    anchor: `domain.${origin}`,
    anchorDomain: domain.summary.id,
    kind: 'Domain',
    shape: 'card',
    label: domainName(origin),
    sublabel: local
      ? (local.declared ?? 'no version')
      : domain.local.status === 'loading'
        ? '…'
        : undefined,
    icon: domainIcon(origin, icons),
    tone: 'node',
    ...(counts.length > 0 ? { counts } : {}),
    ...(badges.length > 0 ? { badges } : {}),
    rows: domainRows(domain, local),
    keywords: [origin, ...(local?.packageName ? [local.packageName] : [])],
  }
}

/** What any dependent's dependencies answer says of a Domain outside the Project. */
function otherDomainNode(
  origin: string,
  standings: readonly DependencyStanding[],
  icons: ReadonlyMap<string, string>,
): SceneNode {
  const index =
    standings.find((standing) => standing.index?.status === 'ok')?.index ?? standings[0]?.index
  const badges: SceneBadge[] = []
  if (index?.status === 'ok') {
    const publications = index.value.publications
    badges.push({
      label: counted(publications.length, 'Publication'),
      tone: 'muted',
      title: `The registry lists ${counted(publications.length, 'Publication')} of ${origin}.`,
      dot: true,
    })
  } else if (index && isSession(index.status)) {
    badges.push(sessionBadge(index.status))
  } else if (index) {
    badges.push({ label: statusWords(index), tone: 'muted', title: index.message, dot: true })
  }
  return {
    id: originNodeId(origin),
    kind: 'other Domain',
    shape: 'card',
    label: domainName(origin),
    group: OUTSIDE_GROUP,
    icon: domainIcon(origin, icons),
    tone: 'muted',
    ...(badges.length > 0 ? { badges } : {}),
    keywords: [origin],
  }
}

/**
 * The revision a dependent is built against, as its link says it: the versions that carry it
 * (`0.3.0`, `0.8.7/0.8.8 +1`), `Project copy` when it is the Project Domain's own and
 * unpublished, `unpublished` when the registry carries it nowhere. The revision itself is read on
 * the dependency's page, never on the map.
 */
function builtAgainstWords(standing: DependencyStanding | undefined): string | undefined {
  if (!standing) return undefined
  if (standing.local?.atBuiltAgainst === true && standing.carriedBy.length === 0)
    return 'Project copy'
  if (standing.index?.status !== 'ok') return undefined
  if (standing.carriedBy.length === 0) return 'unpublished'
  const [first, second] = standing.carriedBy
  const more = standing.carriedBy.length - 2
  return `${second ? `${first}/${second}` : first}${more > 0 ? ` +${more}` : ''}`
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
  const others = new Map<string, DependencyStanding[]>()

  for (const domain of drawn) {
    const local = valueOf(domain.local)
    if (!local) continue
    const standings = valueOf(domain.dependencies)?.dependencies ?? []
    for (const dependency of local.dependencies) {
      const standing = standings.find((candidate) => candidate.alias === dependency.alias)
      const home = domainOfOrigin(drawn, dependency.origin)
      let to: string
      if (home && home.summary.id !== domain.summary.id) to = domainNodeId(home.summary.id)
      else {
        to = originNodeId(dependency.origin)
        const seen = others.get(dependency.origin) ?? []
        if (standing) seen.push(standing)
        others.set(dependency.origin, seen)
      }
      const verdict = dependencyVerdict(domain, dependency.origin)
      links.push({
        id: dependencyLinkId(domain.summary.id, dependency.alias),
        kind: 'dependency',
        label: [builtAgainstWords(standing), verdict.label].filter(Boolean).join(' · '),
        name: `${domainName(originOf(domain))} → ${domainName(dependency.origin)}`,
        from: { nodes: [domainNodeId(domain.summary.id)] },
        to: { nodes: [to] },
        directed: true,
        ...(verdict.label === undefined ? {} : { tone: verdictTone(verdict) }),
        ...(verdict.judged ? {} : { dashed: true }),
      })
    }
  }

  for (const [origin, standings] of [...others].sort(([left], [right]) =>
    left.localeCompare(right),
  ))
    nodes.push(otherDomainNode(origin, standings, icons))

  const folded: SceneFold[] = []
  if (domains.length > drawn.length)
    folded.push({
      label: 'Domains',
      count: domains.length - drawn.length,
      reason: `not drawn: the map draws at most ${MAP_DOMAIN_BUDGET}; the Project panel lists every one`,
    })
  const unjudged = drawn.filter((domain) => domain.changes.status === 'idle').length
  if (unjudged > 0)
    folded.push({
      label: 'Not judged',
      count: unjudged,
      reason: 'select a Domain to judge its changes and compatibility',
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
 * the outside one. One kind for both, so the Index offers no filter: its two groups are enough.
 */
function indexEntry(node: SceneNode): SceneEntry {
  return {
    id: node.id,
    ...(node.anchor ? { anchor: node.anchor } : {}),
    ...(node.anchorDomain ? { anchorDomain: node.anchorDomain } : {}),
    kind: 'Domain',
    label: node.label,
    ...(node.sublabel ? { sublabel: node.sublabel } : {}),
    group: node.group ?? PROJECT_GROUP,
    ...(node.icon ? { icon: node.icon } : {}),
    ...(node.keywords ? { keywords: node.keywords } : {}),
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
