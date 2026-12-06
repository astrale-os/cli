/**
 * The Schema's own Structure Scene, counted: every Class saying how many Nodes it holds and every
 * relationship how many Edges. Nothing is drawn Node by Node: the whole reads at any size.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { parseClassRefKey } from '@shared/schema/identity'

import type { Scene, SceneLink, SceneNode } from '../scene/types'

import { countFigure } from '../canvas/metrics'
import { ancestorsOf } from '../data/lineage'
import { classTarget, projectStructure } from '../lenses/structure'

/** What a Class's card holds: its own Nodes, and those of Classes that descend from it and have no card. */
interface HeldByClass {
  nodes: number
  /** the Classes whose Nodes it counts beside its own, by name */
  through: string[]
}

/**
 * The Nodes each drawn Class holds. A Node counts on its own Class's card; where the Schema draws
 * no card for its Class (another Domain's `User`), on the card of the nearest Class it descends
 * from that is drawn (Kernel `Identity`), named there.
 */
function heldBy(
  bundle: StudioSchemaBundle,
  tally: CountedClasses,
  drawn: ReadonlySet<string>,
): Map<string, HeldByClass> {
  const domain = bundle.ir?.domain ?? tally.origin
  const held = new Map<string, HeldByClass>()
  const add = (target: string, nodes: number, through?: string) => {
    let known = held.get(target)
    if (!known) held.set(target, (known = { nodes: 0, through: [] }))
    known.nodes += nodes
    if (through) known.through.push(through)
  }
  for (const cls of tally.classes) {
    if (drawn.has(cls.target)) {
      add(cls.target, cls.nodes)
      continue
    }
    const ancestor = ancestorsOf(bundle, { origin: cls.origin, kind: 'class', name: cls.name })
      .map((key) => parseClassRefKey(key))
      .map((ref) => (ref ? classTarget(ref, domain) : undefined))
      .find((target) => target !== undefined && drawn.has(target))
    if (ancestor) add(ancestor, cls.nodes, cls.name)
  }
  return held
}

/** How many Nodes each Class holds, wherever they are counted. */
export interface CountedClasses {
  readonly origin: string
  readonly classes: readonly {
    readonly target: string
    readonly origin: string
    readonly name: string
    readonly nodes: number
  }[]
}

function measuredNode(
  node: SceneNode,
  held: ReadonlyMap<string, HeldByClass>,
  holder: string,
  { missing, denied }: Unread,
): SceneNode {
  if (node.kind !== 'class' && node.kind !== 'imported class' && node.kind !== 'kernel class')
    return node
  const { nodes, through } = held.get(node.id) ?? { nodes: 0, through: [] }
  const as = through.length > 0 ? `, as ${through.join(', ')}` : ''
  const { rules: _rules, tallies: _tallies, ...rest } = node
  // what the reader may not read is not said to hold nothing
  if (denied.has(node.id))
    return { ...rest, counts: [], badges: [{ label: 'No access', tone: 'muted' }], absent: true }
  if (missing.has(node.id))
    return {
      ...rest,
      badges: [
        {
          label: `not on ${holder.replace(/^The /u, 'the ')}`,
          tone: 'warning',
          title: `${holder} does not declare this Class: what it runs predates it.`,
        },
      ],
      absent: true,
    }
  // The count is said once, in the card's head; a badge only for what it does not say.
  if (nodes === 0)
    return {
      ...rest,
      counts: [],
      badges: [
        { label: 'no Node', tone: 'muted', title: `${holder} holds no Node of this Class.` },
      ],
      absent: true,
    }
  return {
    ...rest,
    counts: [{ label: nodes === 1 ? 'Node' : 'Nodes', value: nodes }],
    badges:
      through.length > 0
        ? [
            {
              label: `as ${through.join(', ')}`,
              tone: 'node',
              title: `${holder} holds ${countFigure(nodes)} of this Class${as}.`,
            },
          ]
        : [],
  }
}

/**
 * What went uncounted, by selection id: the Classes and relationships the holder does not declare
 * (`missing`), and those the reader may not read (`denied`).
 */
export interface Unread {
  readonly missing: ReadonlySet<string>
  readonly denied: ReadonlySet<string>
}

/** How many Edges each relationship holds, by its selection id. */
export type CountedRelations = ReadonlyMap<string, { readonly edges: number }>

function measuredLink(
  link: SceneLink,
  relations: CountedRelations,
  { missing, denied }: Unread,
): SceneLink {
  if (link.kind !== 'relationship') return link
  if (denied.has(link.id)) return { ...link, name: link.name ?? link.label, dashed: true }
  if (missing.has(link.id))
    return { ...link, name: link.name ?? link.label, dashed: true, tone: 'warning' }
  const relation = relations.get(link.id)
  if (!relation) return link
  return {
    ...link,
    name: link.name ?? link.label,
    label: `${link.label} · ${countFigure(relation.edges)}`,
    ...(relation.edges === 0 ? { dashed: true } : {}),
  }
}

/** The Schema's Structure with what each Class and relationship holds, however it was counted. */
export function countedScene(
  bundle: StudioSchemaBundle,
  tally: CountedClasses,
  relations: CountedRelations,
  key: string,
  /** who holds the Nodes, as the cards say it */
  holder: string,
  unread: Unread,
): Scene {
  const structure = projectStructure(bundle, {})
  const held = heldBy(bundle, tally, new Set(structure.nodes.map((node) => node.id)))
  return {
    ...structure,
    key: `measure:${key}:${structure.key}`,
    nodes: structure.nodes.map((node) => measuredNode(node, held, holder, unread)),
    links: structure.links.map((link) => measuredLink(link, relations, unread)),
    folded: [],
  }
}
