/**
 * What Live shows: the Project's map as one instance has it. Every Domain is in one of these
 * states, read at a glance on its card and its Index row:
 *
 * - installed: the Project's Domain the instance runs, drawn as Build draws it;
 * - not installed: the Project's Domain the instance does not run, faint (`faded`); where the
 *   instance's listing may leave Domains out (`partial`), only not listed: it may still run there;
 * - not in this Project: a Domain the instance runs that the Project does not hold, its border
 *   dashed (`absent`), apart with the other Domains outside the Project.
 *
 * Its lines are what the instance runs: what each Domain's installed Schema depends on, never the
 * Project's code. A Domain whose installed Schema was not read keeps the lines its code draws, and
 * they are dashed: what it depends on there is not known.
 *
 * The cards stay where Build draws them; what only the instance runs is added beside them.
 */

import {
  KERNEL_ORIGIN,
  type InstanceDomain,
  type InstanceMapDomain,
} from '@shared/contracts/project'

import type { Scene, SceneBadge, SceneEntry, SceneLink, SceneNode } from '../scene/types'
import type { DomainFacts } from './facts'

import { draftOf } from './draft'
import { originOf, originUnread, valueOf } from './facts'
import {
  dependencyLinkId,
  domainNodeId,
  originNodeId,
  OUTSIDE,
  OUTSIDE_GROUP,
  targetOf,
} from './map'
import { domainName } from './words'

export interface InstalledDomain {
  origin: string
  /**
   * the registry version its listing names it by, where a Publication names what it runs; none
   * for a deployment of a Draft, a local install, or a release the caller cannot read
   */
  version?: string
  /** the Schema revision it runs, where the instance names it */
  revision?: string
}

/**
 * The instance's Domains, with no commit, environment, preview name or hash: those its listing
 * names, and those it gave the Schema of (`map`) though its listing leaves them out.
 */
export function installedDomains(
  domains: readonly InstanceDomain[],
  map: readonly InstanceMapDomain[] = [],
): InstalledDomain[] {
  const listed = domains.map((domain): InstalledDomain => {
    // the version alone, without the environment of a build published elsewhere (`1.5.0 ·
    // staging`); never read from the deployment's name, whose head is the release a preview was
    // built after (`1.4.2 + 7 commits · a1b2c3d · staging`), not what it runs
    const version = domain.version?.split(' · ')[0]
    return {
      origin: domain.origin,
      ...(version ? { version } : {}),
      ...(domain.revision ? { revision: domain.revision } : {}),
    }
  })
  const named = new Set(listed.map((one) => one.origin))
  // the instance runs what it gives the Schema of; no version of it is known
  const given = map
    .filter((one) => !named.has(one.origin))
    .map((one): InstalledDomain => ({ origin: one.origin }))
  return [...listed, ...given].sort((left, right) => left.origin.localeCompare(right.origin))
}

/**
 * Whether a Project Domain's Draft differs from what the instance runs: by Schema revision where
 * both are known, else by version; undefined when neither says.
 */
export function driftOf(domain: DomainFacts, there: InstalledDomain): boolean | undefined {
  const draft = valueOf(domain.local)?.revision
  if (draft && there.revision) return draft !== there.revision
  if (!there.version) return undefined
  const read = draftOf(domain)
  const version = read.kind === 'same' ? read.published : valueOf(domain.local)?.declared
  return version === undefined || version === null ? undefined : version !== there.version
}

/** Whether a Project Domain's Draft is known to differ from what the instance runs. */
export const differs = (domain: DomainFacts, there: InstalledDomain): boolean =>
  driftOf(domain, there) === true

/**
 * The origins of the Project's Domains the instance runs behind their code, which an install
 * brings level: those it does not run, and those whose Draft differs from what it runs. Undefined
 * when that is not known of each: its origin unread, left out of a listing that may leave Domains
 * out (`partial`), or a Draft not known to differ or not.
 */
export function behindOf(
  domains: readonly DomainFacts[],
  installed: readonly InstalledDomain[],
  partial: boolean,
): string[] | undefined {
  const behind: string[] = []
  for (const domain of domains) {
    if (originUnread(domain)) return undefined
    const origin = originOf(domain)
    const there = installed.find((one) => one.origin === origin)
    const drift = there === undefined ? (partial ? undefined : true) : driftOf(domain, there)
    if (drift === undefined) return undefined
    if (drift) behind.push(origin)
  }
  return behind.sort()
}

/** Whether any Draft of the Project differs from what is installed, for the dot on Live. */
export function drifts(
  domains: readonly DomainFacts[],
  installed: readonly InstalledDomain[],
): boolean {
  return domains.some((domain) => {
    const there = installed.find((one) => one.origin === originOf(domain))
    return there !== undefined && differs(domain, there)
  })
}

const INSTALLED: SceneBadge = { label: 'installed', tone: 'success', dot: true }
const NOT_INSTALLED: SceneBadge = {
  label: 'not installed',
  tone: 'muted',
  title: 'The instance does not run it.',
}
/** Where the instance's listing may leave Domains out: not named, it may still run there. */
export const NOT_LISTED: SceneBadge = {
  label: 'not listed',
  tone: 'muted',
  outline: true,
  title: 'The instance’s list doesn’t name it: it may still run there.',
}
/** A Project Domain whose origin Studio cannot read: where it runs is unknown. */
export const ORIGIN_UNKNOWN: SceneBadge = {
  label: 'unknown',
  tone: 'muted',
  outline: true,
  title: 'Studio can’t read the origin this Domain declares, so it can’t find it on the instance.',
}
const NOT_IN_PROJECT: SceneBadge = {
  label: 'not in this Project',
  tone: 'muted',
  title: 'The instance runs it; this Project does not hold it.',
}

/** What the instance has of the Project beside what it runs (`liveScene`). */
interface LiveThere {
  /** its listing may leave Domains out: one it does not name is not listed, never not installed */
  partial?: boolean
  /** what each Domain it gave the Schema of depends on, and its icon; undefined until it answers */
  map?: readonly InstanceMapDomain[]
  /** the cards of the Project's Domains whose origin Studio cannot read (`originUnread`) */
  unread?: ReadonlySet<string>
}

/** A Domain the instance runs, or one an installed Domain depends on, that no card draws. */
function onlyThereNode(origin: string, there: InstalledDomain | undefined): SceneNode {
  return {
    id: originNodeId(origin),
    kind: 'other Domain',
    shape: 'card',
    label: domainName(origin),
    ...(there?.version ? { sublabel: there.version } : {}),
    group: OUTSIDE_GROUP,
    icon: { domain: { origin } },
    tone: 'muted',
    unmarked: true,
  }
}

/**
 * A card as Live draws it: its state, and the version the instance runs. One the instance does not
 * name is not installed only where its listing is whole and nothing installed depends on it.
 */
function liveNode(
  node: SceneNode,
  there: InstalledDomain | undefined,
  unlisted: boolean,
): SceneNode {
  if (!there) return { ...node, faded: true, badges: [unlisted ? NOT_LISTED : NOT_INSTALLED] }
  const version = there.version ? { sublabel: there.version } : {}
  if (targetOf(node.id)?.kind === 'domain') return { ...node, ...version, badges: [INSTALLED] }
  return { ...node, ...version, absent: true, badges: [NOT_IN_PROJECT] }
}

/** A card wearing the icon its installed Schema draws, or its release's logo, where it has one. */
function withIcon(node: SceneNode, svg: string | undefined): SceneNode {
  const domain = node.icon?.domain
  if (svg === undefined || domain === undefined) return node
  return { ...node, icon: { ...node.icon, domain: { ...domain, svg } } }
}

/**
 * Cards of the same name told apart: each says its origin under its name, with its version when
 * the instance names one.
 */
function apart(nodes: readonly SceneNode[]): SceneNode[] {
  const named = new Map<string, number>()
  for (const node of nodes) named.set(node.label, (named.get(node.label) ?? 0) + 1)
  return nodes.map((node) => {
    const origin = node.icon?.domain?.origin
    if (origin === undefined || (named.get(node.label) ?? 0) < 2) return node
    return { ...node, sublabel: node.sublabel ? `${origin} · ${node.sublabel}` : origin }
  })
}

/** An Index row as its card reads: only what is not installed says a state. */
function liveEntry(entry: SceneEntry, node: SceneNode | undefined): SceneEntry {
  const { state: _state, sublabel: _sublabel, ...row } = entry
  if (!node) return row
  return {
    ...row,
    ...(node.sublabel ? { sublabel: node.sublabel } : {}),
    ...(node.icon ? { icon: node.icon } : {}),
    ...(node.faded
      ? { quiet: true as const, faded: true as const, state: node.badges?.[0] ?? NOT_INSTALLED }
      : {}),
    ...(node.absent ? { absent: true as const } : {}),
  }
}

/** The id of a line from a Domain outside the Project to one its installed Schema depends on. */
const outsideLinkId = (origin: string, alias: string) => `installed:${origin}:${alias}`

/**
 * The Project's scene as the instance has it; before it answers, the cards alone, their lines
 * dashed: what the Project's code says they depend on is not what the instance runs.
 */
export function liveScene(
  scene: Scene,
  installed: readonly InstalledDomain[] | undefined,
  there: LiveThere = {},
): Scene {
  const byOrigin = new Map(installed?.map((one) => [one.origin, one]))
  const read = new Map(there.map?.map((one) => [one.origin, one]))
  // what an installed Domain depends on there is there, though no listing names it
  const depended = new Set(
    (there.map ?? []).flatMap((one) =>
      (one.dependencies ?? []).map((dependency) => dependency.origin),
    ),
  )
  const unlisted = (origin: string | undefined) =>
    there.partial === true || (origin !== undefined && depended.has(origin))
  const originOfNode = (node: SceneNode) => node.icon?.domain?.origin
  // the Kernel is the instance itself: listed by none, it runs on all
  const kernel = (node: SceneNode) => node.id === originNodeId(KERNEL_ORIGIN)

  const drawn = scene.nodes.map((node): SceneNode => {
    const { badges: _badges, sublabel: _sublabel, counts: _counts, rows: _rows, ...card } = node
    if (installed === undefined || kernel(node)) return card
    if (there.unread?.has(node.id)) return { ...card, faded: true, badges: [ORIGIN_UNKNOWN] }
    const origin = originOfNode(node)
    return liveNode(card, origin === undefined ? undefined : byOrigin.get(origin), unlisted(origin))
  })
  const held = new Set(scene.nodes.map(originOfNode))
  // what the instance runs that no card draws, then what what it runs depends on there
  const unheld = [
    ...new Set([
      ...(installed ?? []).map((one) => one.origin),
      ...(installed === undefined ? [] : depended),
    ]),
  ].filter((origin) => !held.has(origin))
  const added = unheld.map((origin) => {
    const card = onlyThereNode(origin, byOrigin.get(origin))
    return origin === KERNEL_ORIGIN ? card : liveNode(card, byOrigin.get(origin), unlisted(origin))
  })
  const nodes = apart(
    [...drawn, ...added].map((node) => {
      const origin = originOfNode(node)
      return withIcon(node, origin === undefined ? undefined : read.get(origin)?.icon)
    }),
  )
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const groups =
    added.length > 0 && !scene.groups.some((group) => group.id === OUTSIDE_GROUP)
      ? [...scene.groups, OUTSIDE]
      : scene.groups
  const links = liveLinks(scene, nodes, there.map)

  return {
    ...scene,
    key: `${scene.key}:live:${nodes.map((node) => `${node.id}${node.sublabel ?? ''}${node.faded ? '-' : node.absent ? '~' : '+'}`).join(',')}:${links.map((link) => `${link.id}${link.dashed ? '-' : ''}`).join(',')}`,
    nodes,
    links,
    groups,
    folded: [],
    ...(scene.index
      ? {
          index: {
            ...scene.index,
            entries: [
              ...scene.index.entries.map((entry) => liveEntry(entry, byId.get(entry.id))),
              ...added.map((node) =>
                liveEntry(
                  {
                    id: node.id,
                    label: node.label,
                    group: OUTSIDE_GROUP,
                    ...(node.icon ? { icon: node.icon } : {}),
                  },
                  byId.get(node.id),
                ),
              ),
            ],
          },
        }
      : {}),
  }
}

/**
 * The map's lines in Live: from each Domain whose installed Schema was read, what that Schema
 * depends on, drawn whole; from any other, the lines the Project's code draws, dashed, for what it
 * depends on there is not known. A line says no verdict: what runs there holds.
 */
function liveLinks(
  scene: Scene,
  nodes: readonly SceneNode[],
  map: readonly InstanceMapDomain[] | undefined,
): SceneLink[] {
  const read = new Map(map?.map((one) => [one.origin, one]))
  const nodeOf = new Map<string, SceneNode>()
  for (const node of nodes) {
    const origin = node.icon?.domain?.origin
    // a Project Domain's card stands for its origin before a card outside the Project
    if (origin !== undefined && (!nodeOf.has(origin) || targetOf(node.id)?.kind === 'domain'))
      nodeOf.set(origin, node)
  }
  const dependsThere = (node: SceneNode) => {
    const origin = node.icon?.domain?.origin
    return origin === undefined ? undefined : read.get(origin)?.dependencies
  }
  const built = new Map(nodes.map((node) => [node.id, node]))
  const kept = scene.links.flatMap(({ tone: _tone, label: _label, ...link }): SceneLink[] => {
    const from = built.get(link.from.nodes?.[0] ?? '')
    if (from !== undefined && dependsThere(from) !== undefined) return []
    return [{ ...link, label: '', dashed: true }]
  })
  const drawn = nodes.flatMap((node): SceneLink[] => {
    const dependencies = dependsThere(node)
    const origin = node.icon?.domain?.origin
    if (dependencies === undefined || origin === undefined) return []
    const target = targetOf(node.id)
    return dependencies.flatMap((dependency): SceneLink[] => {
      const to = nodeOf.get(dependency.origin)
      if (to === undefined || to.id === node.id) return []
      return [
        {
          id:
            target?.kind === 'domain'
              ? dependencyLinkId(target.domainId, dependency.alias)
              : outsideLinkId(origin, dependency.alias),
          kind: 'dependency',
          label: '',
          name: `${domainName(origin)} → ${domainName(dependency.origin)}`,
          from: { nodes: [node.id] },
          to: { nodes: [to.id] },
          directed: true,
        },
      ]
    })
  })
  return [...kept, ...drawn]
}

/** The map id of an installed Domain: the Project's own card, else the outside one. */
export function nodeOfOrigin(domains: readonly DomainFacts[], origin: string): string {
  const home = domains.find((domain) => originOf(domain) === origin)
  return home ? domainNodeId(home.summary.id) : originNodeId(origin)
}
