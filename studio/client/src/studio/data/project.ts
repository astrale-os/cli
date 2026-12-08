/**
 * A graph of data as a map: a pure projection of its model into a Scene the Studio's canvas
 * draws. Each Class is a region in its Schema-level hue, each Node a card in it, each Edge a
 * link. What would crowd the map is gathered, and every gathering says what it holds:
 *
 * - A collapsed region is one box: its Nodes stay in the Scene (the box counts them), and the
 *   Edges inside it are counted on it.
 * - An open region draws at most `REGION_BOUND` Nodes, plus the ones in focus; the rest stand
 *   behind one card that counts them, and the Scene's folds say so.
 * - Edges whose ends are not both drawn as their own cards travel as one link per relationship
 *   and pair of ends, counted (`deployment_of ×1500`); the canvas bundles the links between two
 *   boxes into one trunk.
 */

import type {
  Scene,
  SceneBadge,
  SceneFold,
  SceneGroup,
  SceneLink,
  SceneNode,
  SceneRow,
} from '../scene/types'

import { originShort } from '../project/words'
import { COLLAPSE_ABOVE } from '../scene/arrange'
import { type DataModel, type DataNode, classLabel, nodeId, outsideId } from './model'

/** How many Nodes an open region draws as their own cards before the rest stand behind one. */
const REGION_BOUND = 40
/** How many property rows a card reads when near; the rest are counted. */
const ROWS_SHOWN = 6

interface DataSceneInput {
  /** the regions drawn as one box */
  readonly collapsed: ReadonlySet<string>
  /** Node paths drawn as their own cards whatever the bound: the selection and what it reaches */
  readonly focus?: readonly string[]
}

export interface DataScene {
  readonly scene: Scene
  /** each link's Edges, by their place in the graph */
  readonly edgesOf: ReadonlyMap<string, readonly number[]>
  /** the Nodes each stand-in card holds, by its id */
  readonly held: ReadonlyMap<string, readonly string[]>
}

/** The stand-in card of an open region above the bound. */
const standInId = (target: string) => `more.${target}`
export const isStandIn = (id: string) => id.startsWith('more.')
export const regionOfStandIn = (id: string) => id.slice('more.'.length)
/** An aggregated link's id: one relationship between two ends that are not both cards. */
export const isGathered = (id: string) => id.startsWith('edges.')

/** The regions a graph opens with collapsed: all of them once it is too large to read whole. */
export function regionsAtRest(model: DataModel): Set<string> {
  if (model.order.length <= COLLAPSE_ABOVE || model.classes.length < 2) return new Set()
  return new Set(model.classes.map((cls) => cls.target))
}

const fingerprints = new WeakMap<DataModel, string>()

/** What the graph holds, hashed: equal fingerprints, equal Nodes, Classes and Edges. */
function fingerprintOf(model: DataModel): string {
  const known = fingerprints.get(model)
  if (known) return known
  let hash = 0x811c9dc5
  const mix = (text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index)
      hash = Math.imul(hash, 0x01000193)
    }
  }
  for (const node of model.order)
    mix(`${node.path}\u0000${node.classTarget}\u0000${node.label}\u0001`)
  for (const edge of model.edges) mix(`${edge.from}\u0000${edge.name}\u0000${edge.to}\u0001`)
  const found = `${(hash >>> 0).toString(36)}:${model.order.length}:${model.edges.length}`
  fingerprints.set(model, found)
  return found
}

/** A Node a Domain ships with its Schema: one of its constants, installed with it. */
function constantBadge(constant: NonNullable<DataNode['constant']>): SceneBadge {
  const own = constant.id !== undefined
  return {
    label: own ? 'comes with the Domain' : `comes with ${originShort(constant.origin)}`,
    tone: 'core',
    title: own
      ? 'A constant: the Domain ships this Node with its Schema.'
      : `A constant of ${constant.origin}: its Domain ships this Node with its Schema.`,
  }
}

export function projectData(model: DataModel, input: DataSceneInput): DataScene {
  const focus = new Set(input.focus ?? [])

  // Which Nodes are their own cards: every Node of a collapsed region (the box stands for them
  // all), and in an open region the first `REGION_BOUND` and every one in focus.
  const own = new Set<string>()
  const behind = new Map<string, string>()
  const held = new Map<string, string[]>()
  for (const cls of model.classes) {
    if (input.collapsed.has(cls.target) || cls.nodes.length <= REGION_BOUND + 1) {
      for (const path of cls.nodes) own.add(path)
      continue
    }
    let drawn = 0
    for (const path of cls.nodes) {
      if (drawn < REGION_BOUND || focus.has(path)) {
        own.add(path)
        drawn += 1
        continue
      }
      const standIn = standInId(cls.target)
      behind.set(path, standIn)
      const holding = held.get(standIn)
      if (holding) holding.push(path)
      else held.set(standIn, [path])
    }
  }

  const cardOf = (path: string): string => {
    if (model.outside.has(path)) return outsideId(path)
    return behind.get(path) ?? nodeId(path)
  }
  /** The box a path ends up in once the canvas collapses regions: for gathering Edges. */
  const boxKeyOf = (path: string): string => {
    const cls = model.classOf.get(path)
    if (cls && input.collapsed.has(cls.target)) return cls.target
    return cardOf(path)
  }

  const nodes: SceneNode[] = []
  const groups: SceneGroup[] = []
  const folded: SceneFold[] = []

  for (const cls of model.classes) {
    groups.push({
      id: cls.target,
      label: classLabel(cls),
      ...(cls.hue === undefined ? {} : { hue: cls.hue }),
    })
    for (const path of cls.nodes) {
      const node = model.nodes.get(path)!
      const rows: SceneRow[] = node.properties
        .filter((line) => line.depth === 0)
        .slice(0, ROWS_SHOWN)
        .map((line) => ({
          id: `${node.id}.property.${line.key}`,
          label: line.label,
          ...(line.file ? { icon: { glyph: 'file' as const, title: 'File' } } : {}),
          ...(line.value === '' ? {} : { detail: line.value }),
        }))
      const top = node.properties.filter((line) => line.depth === 0).length
      if (top > ROWS_SHOWN)
        rows.push({ id: `${node.id}.property.@more`, label: `${top - ROWS_SHOWN} more properties` })
      if (!own.has(path)) continue
      nodes.push({
        id: node.id,
        kind: 'node',
        shape: 'card',
        // without a name, a Node is called by its Class: an instance's Node ids say nothing to a reader
        label: node.label === path ? cls.name : node.label,
        group: cls.target,
        icon: cls.icon ? { svg: cls.icon } : { glyph: 'class' },
        tone: cls.local ? 'node' : 'core',
        ...(node.constant ? { badges: [constantBadge(node.constant)] } : {}),
        ...(rows.length > 0 ? { rows } : {}),
      })
    }
    const standIn = standInId(cls.target)
    const hidden = held.get(standIn)
    if (hidden) {
      nodes.push({
        id: standIn,
        kind: 'more',
        shape: 'card',
        label: `${hidden.length} more ${cls.name} Nodes`,
        group: cls.target,
        icon: { glyph: 'class' },
        tone: 'muted',
        counts: [{ label: 'nodes', value: hidden.length }],
      })
      folded.push({
        label: `${cls.name} Nodes`,
        count: hidden.length,
        reason: `drawn as one card past ${REGION_BOUND} — select it or the region to list them in the panel`,
      })
    }
  }

  // Regions drawn as one box each say what they gather.
  const gatheredRegions = model.classes.filter((cls) => input.collapsed.has(cls.target))
  if (gatheredRegions.length > 0) {
    const count = gatheredRegions.reduce((sum, cls) => sum + cls.nodes.length, 0)
    folded.push({
      label: 'Nodes in collapsed regions',
      count,
      reason:
        gatheredRegions.length === 1
          ? `gathered in the collapsed region ${classLabel(gatheredRegions[0]!)} — open it to draw them, ${REGION_BOUND} at a time`
          : `gathered in ${gatheredRegions.length} collapsed regions — open one to draw its Nodes, ${REGION_BOUND} at a time`,
    })
  }

  for (const end of model.outside.values())
    nodes.push({
      id: end.id,
      kind: 'endpoint',
      shape: 'card',
      label: end.label,
      ...(end.kind === 'external' ? { sublabel: end.path } : {}),
      icon: { glyph: end.kind === 'domain' ? 'module' : 'class' },
      tone: 'muted',
    })

  // Edges: their own link between two cards and inside a collapsed region (where the box counts
  // it); otherwise gathered per relationship and pair of boxes.
  const links: SceneLink[] = []
  const edgesOf = new Map<string, number[]>()
  const gathered = new Map<
    string,
    { name: string; group?: string; from: Set<string>; to: Set<string>; edges: number[] }
  >()
  const loops = new Map<string, number>()
  for (const edge of model.edges) {
    const fromCard = cardOf(edge.from)
    const toCard = cardOf(edge.to)
    const fromBox = boxKeyOf(edge.from)
    const toBox = boxKeyOf(edge.to)
    const region = model.classOf.get(edge.from)?.target
    // Its own link between two cards of open regions, or inside one collapsed region.
    const single =
      !isStandIn(fromCard) &&
      !isStandIn(toCard) &&
      ((fromBox === fromCard && toBox === toCard) || fromBox === toBox)
    if (fromCard === toCard && isStandIn(fromCard)) {
      loops.set(fromCard, (loops.get(fromCard) ?? 0) + 1)
      continue
    }
    if (single) {
      links.push({
        id: edge.id,
        kind: 'edge',
        label: edge.name,
        ...(region ? { group: region } : {}),
        from: { nodes: [fromCard] },
        to: { nodes: [toCard] },
        directed: true,
        tone: 'edge',
      })
      edgesOf.set(edge.id, [edge.index])
      continue
    }
    const key = `${edge.name}|${fromBox}|${toBox}`
    let gathering = gathered.get(key)
    if (!gathering) {
      gathering = {
        name: edge.name,
        ...(region ? { group: region } : {}),
        from: new Set(),
        to: new Set(),
        edges: [],
      }
      gathered.set(key, gathering)
    }
    gathering.from.add(fromCard)
    gathering.to.add(toCard)
    gathering.edges.push(edge.index)
  }
  for (const [key, gathering] of gathered) {
    const [first] = gathering.edges
    const id = gathering.edges.length === 1 ? model.edgeAt.get(first!)!.id : `edges.${key}`
    links.push({
      id,
      kind: 'edge',
      label:
        gathering.edges.length === 1
          ? gathering.name
          : `${gathering.name} ×${gathering.edges.length}`,
      ...(gathering.group ? { group: gathering.group } : {}),
      from: { nodes: [...gathering.from] },
      to: { nodes: [...gathering.to] },
      directed: true,
      tone: 'edge',
    })
    edgesOf.set(id, gathering.edges)
  }
  for (const node of nodes) {
    const inside = loops.get(node.id)
    if (inside) node.counts = [...(node.counts ?? []), { label: 'edges among them', value: inside }]
  }

  const regionsKey = [...input.collapsed]
    .filter((id) => model.classByTarget.has(id))
    .sort()
    .join(',')
  const key = [
    'data',
    model.origin,
    model.graph.id,
    fingerprintOf(model),
    regionsKey,
    [...focus].sort().join(','),
  ].join('|')
  return {
    scene: { key, nodes, links, groups, folded, trunkLabel: 'labels' },
    edgesOf,
    held,
  }
}
