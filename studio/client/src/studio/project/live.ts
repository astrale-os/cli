/**
 * What Live shows: the Project's map with only what is installed on one instance. The cards stay
 * where Build draws them; a Domain the instance does not run is a ghost of its card.
 */

import type { InstanceDomain } from '@shared/contracts/workspace'

import type { Scene, SceneBadge, SceneNode } from '../scene/types'
import type { DomainFacts } from '../workspace/facts'

import { originOf, valueOf } from '../workspace/facts'
import { domainNodeId, originNodeId } from '../workspace/project'
import { counted } from '../workspace/words'
import { draftOf } from './draft'
import { dataOf } from './fixtures'

export interface InstalledDomain {
  origin: string
  /** its version, where the deployment names one; a deployment of a Draft names none */
  version?: string
  /** it was deployed from a Draft past that version */
  past: boolean
  /** how many Nodes it holds */
  data: number
}

const VERSION = /^(\d+\.\d+\.\d+(?:-[\w.]+)?)/

/** The instance's Domains, with no commit, preview name or hash. */
export function installedDomains(
  instance: string,
  domains: readonly InstanceDomain[],
  viewer?: string,
): InstalledDomain[] {
  return domains
    .map((domain): InstalledDomain => {
      const version = domain.version ?? VERSION.exec(domain.name)?.[1]
      return {
        origin: domain.origin,
        ...(version ? { version } : {}),
        past: / \+ \d+ commit/.test(domain.name) || version === undefined,
        data: dataOf(instance, domain.origin, viewer),
      }
    })
    .sort((left, right) => left.origin.localeCompare(right.origin))
}

/**
 * Whether the Draft differs from what is installed, for the dot on Live. An approximation by
 * version numbers, until the installed Schema can be read and compared.
 */
export function drifts(
  domains: readonly DomainFacts[],
  installed: readonly InstalledDomain[],
): boolean {
  return domains.some((domain) => {
    const there = installed.find((one) => one.origin === originOf(domain))
    if (!there?.version) return false
    const draft = draftOf(domain)
    const version = draft.kind === 'same' ? draft.published : valueOf(domain.local)?.declared
    return version !== undefined && version !== null && version !== there.version
  })
}

const INSTALLED: SceneBadge = { label: 'installed', tone: 'success', dot: true }
const NOT_INSTALLED: SceneBadge = { label: 'not installed', tone: 'muted' }

const compactCount = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

/** `12`, `1.2K`: a count where there is no room for more. */
export const compact = (count: number): string => compactCount.format(count)

/** The Index says how much is there by its count, where every card says it is installed. */
function indexState(node: SceneNode, there: InstalledDomain | undefined): { state?: SceneBadge } {
  if (there)
    return {
      state: {
        label: compact(there.data),
        tone: 'success',
        title: `Installed, with ${counted(there.data, 'Node')}`,
        dot: true,
      },
    }
  return node.badges?.[0] ? { state: node.badges[0] } : {}
}

/** The Project's scene as the instance has it; before it answers, the cards alone. */
export function liveScene(scene: Scene, installed: readonly InstalledDomain[] | undefined): Scene {
  const byNode = new Map<string, InstalledDomain>()
  const originOfNode = (node: SceneNode) => node.icon?.domain?.origin
  for (const node of scene.nodes) {
    const there = installed?.find((one) => one.origin === originOfNode(node))
    if (there) byNode.set(node.id, there)
  }
  // the Kernel is the instance itself: it is listed by none and runs on all
  const kernel = (node: SceneNode) => node.id === originNodeId('kernel.astrale.ai')

  const nodes = scene.nodes.map((node): SceneNode => {
    const { badges: _badges, sublabel: _sublabel, counts: _counts, rows: _rows, ...card } = node
    if (installed === undefined || kernel(node)) return card
    const there = byNode.get(node.id)
    if (!there) return { ...card, absent: true, tone: 'muted', badges: [NOT_INSTALLED] }
    return {
      ...card,
      ...(there.version ? { sublabel: there.version } : {}),
      counts: [{ label: 'nodes', value: there.data }],
      badges: [INSTALLED],
    }
  })
  const byId = new Map(nodes.map((node) => [node.id, node]))
  return {
    ...scene,
    key: `${scene.key}:live:${nodes.map((node) => `${node.sublabel ?? ''}${node.absent ? '-' : '+'}${node.counts?.[0]?.value ?? ''}`).join(',')}`,
    nodes,
    links: scene.links.map(({ tone: _tone, label: _label, ...link }) => ({
      ...link,
      label: '',
      ...(installed && link.from.nodes?.some((id) => byId.get(id)?.absent) ? { dashed: true } : {}),
    })),
    folded: [],
    ...(scene.index
      ? {
          index: {
            ...scene.index,
            entries: scene.index.entries.map((entry) => {
              const { state: _state, sublabel: _sublabel, ...row } = entry
              const node = byId.get(entry.id)
              return {
                ...row,
                ...(node?.sublabel ? { sublabel: node.sublabel } : {}),
                ...(node?.absent ? { quiet: true as const } : {}),
                ...(node ? indexState(node, byNode.get(entry.id)) : {}),
              }
            }),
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
