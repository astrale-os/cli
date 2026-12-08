/**
 * The Index: the current Scene as a list. It has no model of its own — the same nodes and
 * links, grouped as the canvas groups them, in the Scene's order — so whatever a lens
 * draws, the Index lists, and a selection means the same thing in both. A Scene that lists
 * other things than it draws (`Scene.index`: the Rules lens's Policies and constraints) is
 * listed by those entries and their groups instead. A Scene of several Domains (`Scene.areas`)
 * lists each Domain under a row of its own, in the Scene's order, its groups and items inside.
 */

import type {
  RuleOp,
  Scene,
  SceneBadge,
  SceneEmblem,
  SceneGroup,
  SceneIcon,
  SceneTone,
} from '../scene/types'

import { repeatsGroup } from '../scene/arrange'
import { linkName } from '../scene/types'

/** A Domain's row, on a Scene of several: what the Domain's area holds is listed under it. */
export interface IndexAreaRow {
  type: 'area'
  id: string
  label: string
  version?: string
  /** the icon the Domain's Schema declares, as SVG markup */
  icon?: string
  /** the open Domain's */
  home: boolean
  /** the Domain's hue on the canvas (`SceneArea.hue`) */
  hue: number
  origin: string
  /** the Domain a comment on the row is filed under */
  domainId: string
  /** items listed under it */
  count: number
  collapsed: boolean
}

export interface IndexGroupRow {
  type: 'group'
  id: string
  label: string
  hue?: number
  /** items listed under it */
  count: number
  collapsed: boolean
  /** the Domain's area it is listed under, on a Scene of several */
  area?: string
  /** listed quieter (`SceneGroup.quiet`) */
  quiet?: true
  /** the group it is listed under, as the canvas draws it inside (`SceneGroup.within`) */
  within?: string
}

export interface IndexItemRow {
  type: 'item'
  /** the scene id — a selection target */
  id: string
  anchor?: string
  /** The Domain a comment on the row is filed under, when not the canvas's (`SceneNode`). */
  anchorDomain?: string
  group?: string
  /** a word that links the name to its group's, read before it, quieter (`SceneEntry.lead`) */
  lead?: string
  label: string
  sublabel?: string
  /** read after the name only while the row is pointed at, focused or selected */
  detail?: string
  /** its whole name, on hover, when the row reads a part of it */
  title?: string
  tone?: SceneTone
  icon?: SceneIcon
  /** worn at its end: what it is besides what its icon says (`SceneNode.emblem`) */
  emblem?: SceneEmblem
  /** right after its name (`SceneNode.nameMark`) */
  nameMark?: SceneEmblem
  /** read at its end: the operations a Policy decides, each by its own mark */
  ops?: RuleOp[]
  /** its `ops` are those a scope holds (`SceneEntry.opsHeld`) */
  opsHeld?: true
  /** read at its end: the one state it is in (`SceneEntry.state`) */
  state?: SceneBadge
  /** the Domain's area it is listed under, on a Scene of several */
  area?: string
  /** listed under a quiet group (`SceneGroup.quiet`) */
  quiet?: true
  /** listed under a group inside another (`SceneGroup.within`) */
  nested?: true
  /** listed faint (`SceneEntry.faded`) */
  faded?: true
  /** its icon ringed by a dashed line (`SceneEntry.absent`) */
  absent?: true
}

export type IndexRow = IndexAreaRow | IndexGroupRow | IndexItemRow

/**
 * What the Index lists: the Scene's own entries when it gives them, else every node, and
 * every link that is a thing of its own.
 */
function listedItems(scene: Scene): IndexItemRow[] {
  if (scene.index)
    return scene.index.entries.map((entry) => ({
      type: 'item',
      id: entry.id,
      ...(entry.anchor ? { anchor: entry.anchor } : {}),
      ...(entry.anchorDomain ? { anchorDomain: entry.anchorDomain } : {}),
      ...(entry.group ? { group: entry.group } : {}),
      ...(entry.lead ? { lead: entry.lead } : {}),
      label: entry.label,
      ...(entry.sublabel ? { sublabel: entry.sublabel } : {}),
      ...(entry.detail ? { detail: entry.detail } : {}),
      ...(entry.title ? { title: entry.title } : {}),
      ...(entry.tone ? { tone: entry.tone } : {}),
      ...(entry.icon ? { icon: entry.icon } : {}),
      ...(entry.emblem ? { emblem: entry.emblem } : {}),
      ...(entry.nameMark ? { nameMark: entry.nameMark } : {}),
      ...(entry.ops?.length ? { ops: entry.ops } : {}),
      ...(entry.opsHeld ? { opsHeld: entry.opsHeld } : {}),
      ...(entry.state ? { state: entry.state } : {}),
      ...(entry.quiet ? { quiet: entry.quiet } : {}),
      ...(entry.faded ? { faded: entry.faded } : {}),
      ...(entry.absent ? { absent: entry.absent } : {}),
    }))
  const nodes: IndexItemRow[] = scene.nodes.map((node) => ({
    type: 'item',
    id: node.id,
    ...(node.anchor ? { anchor: node.anchor } : {}),
    ...(node.anchorDomain ? { anchorDomain: node.anchorDomain } : {}),
    ...(node.group ? { group: node.group } : {}),
    ...(node.area ? { area: node.area } : {}),
    label: node.label,
    ...(node.sublabel ? { sublabel: node.sublabel } : {}),
    ...(node.tone ? { tone: node.tone } : {}),
    ...(node.icon ? { icon: node.icon } : {}),
    ...(node.emblem ? { emblem: node.emblem } : {}),
    ...(node.nameMark ? { nameMark: node.nameMark } : {}),
  }))
  // A link that only draws something another item owns (`opens`) is not listed twice.
  const links: IndexItemRow[] = scene.links
    .filter((link) => link.opens === undefined)
    .map((link) => ({
      type: 'item',
      id: link.id,
      ...(link.anchor ? { anchor: link.anchor } : {}),
      ...(link.anchorDomain ? { anchorDomain: link.anchorDomain } : {}),
      ...(link.group ? { group: link.group } : {}),
      ...(link.area ? { area: link.area } : {}),
      label: linkName(link),
      ...(link.name !== undefined && link.label ? { sublabel: link.label } : {}),
      ...(link.tone ? { tone: link.tone } : {}),
      icon: { glyph: 'relationship' },
    }))
  return [...nodes, ...links]
}

/**
 * The rows the Index shows: each group's header, then its items, nodes before links. A group
 * that holds nothing is left out.
 */
export function indexRows(scene: Scene, collapsed: ReadonlySet<string>): IndexRow[] {
  const items = listedItems(scene)
  const groups = scene.index?.groups ?? scene.groups
  const areas = scene.index ? undefined : scene.areas
  if (!areas?.length) return grouped(items, groups, collapsed)
  const rows: IndexRow[] = []
  for (const area of areas) {
    const inside = items.filter((item) => item.area === area.id)
    if (inside.length === 0) continue
    const shut = collapsed.has(area.id)
    rows.push({
      type: 'area',
      id: area.id,
      label: area.label,
      ...(area.version !== undefined ? { version: area.version } : {}),
      ...(area.icon !== undefined ? { icon: area.icon } : {}),
      home: area.home === true,
      hue: area.hue,
      origin: area.origin,
      domainId: area.domainId,
      count: inside.length,
      collapsed: shut,
    })
    if (shut) continue
    const own = groups.filter((group) => group.area === area.id)
    for (const row of grouped(inside, own, collapsed))
      rows.push(row.type === 'group' ? { ...row, area: area.id } : row)
  }
  const known = new Set(areas.map((area) => area.id))
  rows.push(...items.filter((item) => !item.area || !known.has(item.area)))
  return rows
}

/**
 * Each group's header, then its items; the items no group holds after them. A group drawn inside
 * another (`SceneGroup.within`) is listed under it, after its own items, as the canvas draws it:
 * its items only while it is open.
 */
function grouped(
  items: readonly IndexItemRow[],
  groups: Scene['groups'],
  collapsed: ReadonlySet<string>,
): (IndexGroupRow | IndexItemRow)[] {
  const known = new Set(groups.map((group) => group.id))
  const inside = (group: SceneGroup) =>
    group.within !== undefined && known.has(group.within) ? group.within : undefined
  // under its heading, an item does not say the heading's name again
  const membersOf = (group: SceneGroup) =>
    items
      .filter((item) => item.group === group.id)
      .map(({ sublabel, ...item }) =>
        sublabel === undefined || repeatsGroup(group.label, sublabel)
          ? item
          : { ...item, sublabel },
      )
  const listed = (group: SceneGroup, members: IndexItemRow[]) =>
    group.quiet ? members.map((row) => ({ ...row, quiet: true as const })) : members
  const header = (group: SceneGroup, count: number): IndexGroupRow => ({
    type: 'group',
    id: group.id,
    label: group.label,
    ...(group.hue !== undefined ? { hue: group.hue } : {}),
    count,
    collapsed: collapsed.has(group.id),
    ...(group.quiet ? { quiet: true as const } : {}),
    ...(inside(group) ? { within: inside(group) } : {}),
  })

  const rows: (IndexGroupRow | IndexItemRow)[] = []
  for (const group of groups) {
    if (inside(group)) continue
    const members = membersOf(group)
    const nested = groups
      .filter((one) => inside(one) === group.id)
      .map((one) => ({ group: one, members: membersOf(one) }))
      .filter((one) => one.members.length > 0)
    const count = nested.reduce((sum, one) => sum + one.members.length, members.length)
    if (count === 0) continue
    const head = header(group, count)
    rows.push(head)
    if (head.collapsed) continue
    rows.push(...listed(group, members))
    for (const one of nested) {
      const sub = header(one.group, one.members.length)
      rows.push(sub)
      if (!sub.collapsed)
        rows.push(
          ...listed(one.group, one.members).map((row) => ({ ...row, nested: true as const })),
        )
    }
  }
  rows.push(...items.filter((item) => !item.group || !known.has(item.group)))
  return rows
}
