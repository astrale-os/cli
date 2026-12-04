/**
 * What Live shows: the Project's map as one instance has it. Every Domain is in one of three
 * states, read at a glance on its card and its Index row:
 *
 * - installed: the Project's Domain the instance runs, drawn as Build draws it;
 * - not installed: the Project's Domain the instance does not run, faint (`faded`);
 * - not in this Project: a Domain the instance runs that the Project does not hold, its border
 *   dashed (`absent`), apart with the other Domains outside the Project.
 *
 * The cards stay where Build draws them; what only the instance runs is added beside them.
 */

import type { InstanceDomain } from '@shared/contracts/workspace'

import type { Scene, SceneBadge, SceneEntry, SceneNode } from '../scene/types'
import type { DomainFacts } from '../workspace/facts'

import { originOf, valueOf } from '../workspace/facts'
import { domainNodeId, originNodeId, OUTSIDE, OUTSIDE_GROUP, targetOf } from '../workspace/project'
import { domainName } from '../workspace/words'
import { draftOf } from './draft'

export interface InstalledDomain {
  origin: string
  /** its version, where the deployment names one; a deployment of a Draft names none */
  version?: string
  /** the Schema revision it runs, where the instance names it */
  revision?: string
  /** no Publication names what it runs: it was deployed from a Draft, past `version` if any */
  past: boolean
}

const VERSION = /^(\d+\.\d+\.\d+(?:-[\w.]+)?)/

/** The instance's Domains, with no commit, environment, preview name or hash. */
export function installedDomains(domains: readonly InstanceDomain[]): InstalledDomain[] {
  return domains
    .map((domain): InstalledDomain => {
      const version = VERSION.exec(domain.version ?? domain.name)?.[1]
      return {
        origin: domain.origin,
        ...(version ? { version } : {}),
        ...(domain.revision ? { revision: domain.revision } : {}),
        // the registry names what it runs, or only the Draft it was deployed from
        past: domain.version === undefined,
      }
    })
    .sort((left, right) => left.origin.localeCompare(right.origin))
}

/**
 * Whether a Project Domain's Draft differs from what the instance runs: by Schema revision where
 * both are known, else by version.
 */
export function differs(domain: DomainFacts, there: InstalledDomain): boolean {
  const draft = valueOf(domain.local)?.revision
  if (draft && there.revision) return draft !== there.revision
  if (!there.version) return false
  const read = draftOf(domain)
  const version = read.kind === 'same' ? read.published : valueOf(domain.local)?.declared
  return version !== undefined && version !== null && version !== there.version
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
const NOT_IN_PROJECT: SceneBadge = {
  label: 'not in this Project',
  tone: 'muted',
  title: 'The instance runs it; this Project does not hold it.',
}

/** A Domain the instance runs that the map draws no card for. */
function onlyThereNode(there: InstalledDomain): SceneNode {
  return {
    id: originNodeId(there.origin),
    kind: 'other Domain',
    shape: 'card',
    label: domainName(there.origin),
    ...(there.version ? { sublabel: there.version } : {}),
    group: OUTSIDE_GROUP,
    icon: { domain: { origin: there.origin } },
    tone: 'muted',
    unmarked: true,
  }
}

/** A card as Live draws it: its state, and the version the instance runs. */
function liveNode(node: SceneNode, there: InstalledDomain | undefined): SceneNode {
  if (!there) return { ...node, faded: true, badges: [NOT_INSTALLED] }
  const version = there.version ? { sublabel: there.version } : {}
  if (targetOf(node.id)?.kind === 'domain') return { ...node, ...version, badges: [INSTALLED] }
  return { ...node, ...version, absent: true, badges: [NOT_IN_PROJECT] }
}

/** An Index row as its card reads: only what is not installed says a state. */
function liveEntry(entry: SceneEntry, node: SceneNode | undefined): SceneEntry {
  const { state: _state, sublabel: _sublabel, ...row } = entry
  if (!node) return row
  return {
    ...row,
    ...(node.sublabel ? { sublabel: node.sublabel } : {}),
    ...(node.faded ? { quiet: true as const, faded: true as const, state: NOT_INSTALLED } : {}),
    ...(node.absent ? { absent: true as const } : {}),
  }
}

/** The Project's scene as the instance has it; before it answers, the cards alone. */
export function liveScene(scene: Scene, installed: readonly InstalledDomain[] | undefined): Scene {
  const byOrigin = new Map(installed?.map((one) => [one.origin, one]))
  const originOfNode = (node: SceneNode) => node.icon?.domain?.origin
  // the Kernel is the instance itself: it is listed by none and runs on all
  const kernel = (node: SceneNode) => node.id === originNodeId('kernel.astrale.ai')

  const drawn = scene.nodes.map((node): SceneNode => {
    const { badges: _badges, sublabel: _sublabel, counts: _counts, rows: _rows, ...card } = node
    if (installed === undefined || kernel(node)) return card
    const origin = originOfNode(node)
    return liveNode(card, origin === undefined ? undefined : byOrigin.get(origin))
  })
  const held = new Set(scene.nodes.map(originOfNode))
  const added = (installed ?? [])
    .filter((one) => !held.has(one.origin))
    .map((one) => liveNode(onlyThereNode(one), one))
  const nodes = [...drawn, ...added]
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const groups =
    added.length > 0 && !scene.groups.some((group) => group.id === OUTSIDE_GROUP)
      ? [...scene.groups, OUTSIDE]
      : scene.groups
  const faded = (ids: readonly string[] | undefined) => ids?.some((id) => byId.get(id)?.faded)

  return {
    ...scene,
    key: `${scene.key}:live:${nodes.map((node) => `${node.id}${node.sublabel ?? ''}${node.faded ? '-' : node.absent ? '~' : '+'}`).join(',')}`,
    nodes,
    links: scene.links.map(({ tone: _tone, label: _label, ...link }) => ({
      ...link,
      label: '',
      ...(faded(link.from.nodes) || faded(link.to.nodes) ? { dashed: true } : {}),
    })),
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
                  node,
                ),
              ),
            ],
          },
        }
      : {}),
  }
}

/** The map id of an installed Domain: the Project's own card, else the outside one. */
export function nodeOfOrigin(domains: readonly DomainFacts[], origin: string): string {
  const home = domains.find((domain) => originOf(domain) === origin)
  return home ? domainNodeId(home.summary.id) : originNodeId(origin)
}
