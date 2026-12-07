/**
 * Where every box goes when a Scene's links lead nowhere (`flow: 'none'`): a Schema's
 * relationships are a network, not a flow, and it is laid out by what is linked to what.
 *
 * - What is linked stands close, and what is linked to most stands in the middle: each box is
 *   placed where its distances to the others come nearest to what their links ask (stress
 *   majorization, by the injected engine). A line asks for the room its name takes.
 * - No two boxes come closer than `GAP`. A box grows in place: the map laid out on compact cards
 *   keeps every card where it stood when they are read whole.
 * - A module is laid out on its own and stands among the others as one frame; so is a Domain's
 *   area. A module of things side by side (`SceneGroup.grid`) stands its boxes in rows, in order. An area after the first stands beside those already standing, on the side where its
 *   lines are shortest, level with what reaches it. A Domain the others only reach is one tidy
 *   column or row of the Classes reached, in the order of what reaches them.
 * - A junction between areas is the way into the area that holds most of what it accepts: it
 *   stands just outside that frame, facing where its lines come from.
 * - A network has no up: it is laid out both ways round, and the one a landscape pane reads
 *   larger is kept.
 * - Every line is then routed between its boxes as they stand (`routeLines`), a junction's fans
 *   as spokes where the way is clear.
 *
 * Pure but for the engine, and deterministic: the same Scene always lays out the same way.
 */

import type { ElkNode } from 'elkjs/lib/elk-api.js'

import type { Area, Arrangement } from '../scene/arrange'
import type { BoxModel, Detail } from './metrics'

import { AREA_GAP, AREA_PAD, AREA_TOP, areaOfBoxes, EMPTY_AREA } from './areas'
import { nearestRoom, overlaps, type Point, type Rect, segmentCrosses, union } from './geometry'
import {
  boundsOf,
  type LabelSize,
  type LayoutEngine,
  type Placement,
  REGION_PAD,
  REGION_TOP,
  routeEnds,
  spokeOf,
} from './layout'
import { routeLines } from './reroute'

/** The least room between two boxes. */
const GAP = 48
/** The room a line keeps between its two boxes' middles, before its name's. */
const REACH = 150
/** The longest name a line keeps whole room for; a longer one runs along its line. */
const NAME_ROOM = 180
/** How far a junction stands from a box it fans to. */
const FAN_REACH = 110
/** The pane the whole reads largest in: wider than tall. */
const VIEW_ASPECT = 1.6
/** How much wider than the engine lays it a network is drawn: cards are wide, panes are wider. */
const STRETCH = 1.3
/** The gap between the Classes of a Domain only reached. */
const COLUMN_GAP = 18
/** The most boxes a grid module stands in one row. */
const GRID_ROW = 4
/** The least room kept around a junction between areas. */
const JUNCTION_ROOM = 28
/** The most boxes one frame is laid out with; past it the Scene keeps its layered layout. */
export const NETWORK_LIMIT = 240

interface Item {
  id: string
  width: number
  height: number
}

/** Two items a line holds together: how far apart their middles stand, and its name's room. */
interface Pull {
  a: string
  b: string
  reach: number
  name: number
}

/** Where the items of one frame are first put, by their middles, before any is moved apart. */
type Seed = (
  scope: string,
  items: readonly Item[],
  pulls: readonly Pull[],
) => Promise<Map<string, Point>>

const centre = (rect: Rect): Point => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })

/** The pulls between different items, one per pair: the longest any of its lines asks. */
function onePerPair(pulls: readonly Pull[]): Pull[] {
  const pairs = new Map<string, Pull>()
  for (const pull of pulls) {
    if (pull.a === pull.b) continue
    const key = pull.a < pull.b ? `${pull.a}|${pull.b}` : `${pull.b}|${pull.a}`
    const known = pairs.get(key)
    if (!known || pull.reach + pull.name > known.reach + known.name) pairs.set(key, pull)
  }
  return [...pairs.values()]
}

/**
 * Moves rects apart until no two come closer than `gap`: each overlapping pair parts along the
 * way it overlaps least, half each. Rects that still overlap after many rounds — a crowd with
 * no room — are stood one under another, so none ever covers another.
 */
export function apart(rects: Map<string, Rect>, gap: number): void {
  const ids = [...rects.keys()].sort()
  for (let round = 0; round < 240; round += 1) {
    let moved = false
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = rects.get(ids[i]!)!
        const b = rects.get(ids[j]!)!
        const across = Math.min(a.x + a.width + gap - b.x, b.x + b.width + gap - a.x)
        const down = Math.min(a.y + a.height + gap - b.y, b.y + b.height + gap - a.y)
        if (across <= 0.01 || down <= 0.01) continue
        moved = true
        if (across < down) {
          const by = (centre(a).x <= centre(b).x ? -1 : 1) * (across / 2)
          a.x += by
          b.x -= by
        } else {
          const by = (centre(a).y <= centre(b).y ? -1 : 1) * (down / 2)
          a.y += by
          b.y -= by
        }
      }
    }
    if (!moved) return
  }
  const stood: Rect[] = []
  for (const id of [...ids].sort((p, q) => rects.get(p)!.y - rects.get(q)!.y || (p < q ? -1 : 1))) {
    const rect = rects.get(id)!
    for (;;) {
      const under = stood.find((other) => overlaps(rect, other, gap - 0.01))
      if (!under) break
      rect.y = under.y + under.height + gap
    }
    stood.push(rect)
  }
}

/** The rects of `items` with their middles at `middles`, moved apart. */
function standing(items: readonly Item[], middles: ReadonlyMap<string, Point>): Map<string, Rect> {
  const rects = new Map<string, Rect>()
  for (const item of items) {
    const at = middles.get(item.id) ?? { x: 0, y: 0 }
    rects.set(item.id, {
      x: at.x - item.width / 2,
      y: at.y - item.height / 2,
      width: item.width,
      height: item.height,
    })
  }
  apart(rects, GAP)
  return rects
}

/** How small a whole reads in a landscape pane: the smaller, the larger it is read. */
const reads = (rects: Iterable<Rect>) => {
  const frame = union([...rects])
  return frame ? Math.max(frame.width / VIEW_ASPECT, frame.height) : 0
}

/**
 * The ways one frame is tried: how much of each name's room a line keeps, and how far it reaches.
 * A network has many good shapes and a few tangled ones; of these, the least tangled is kept.
 */
const TRIES: readonly { name: number; reach: number }[] = [
  { name: 1, reach: 1 },
  { name: 0, reach: 1.5 },
  { name: 0.4, reach: 1.25 },
]

const crosses = (a: Point, b: Point, c: Point, d: Point) => {
  const side = (p: Point, q: Point, r: Point) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
}

/**
 * How tangled a frame stands, the lower the better: its lines drawn straight from middle to
 * middle, each crossing of two counted, each box a line passes through, then their whole length
 * and how small the frame reads.
 */
function tangle(rects: ReadonlyMap<string, Rect>, pulls: readonly Pull[]): number {
  const lines = pulls.flatMap((pull) => {
    const a = rects.get(pull.a)
    const b = rects.get(pull.b)
    return a && b ? [{ pull, from: centre(a), to: centre(b) }] : []
  })
  let crossings = 0
  let through = 0
  let length = 0
  for (const [index, line] of lines.entries()) {
    length += Math.hypot(line.to.x - line.from.x, line.to.y - line.from.y)
    for (const other of lines.slice(index + 1)) {
      const shared =
        line.pull.a === other.pull.a ||
        line.pull.a === other.pull.b ||
        line.pull.b === other.pull.a ||
        line.pull.b === other.pull.b
      if (!shared && crosses(line.from, line.to, other.from, other.to)) crossings += 1
    }
    for (const [id, rect] of rects)
      if (id !== line.pull.a && id !== line.pull.b && segmentCrosses(line.from, line.to, rect))
        through += 1
  }
  return crossings * 1200 + through * 700 + length + reads(rects.values()) * 0.6
}

/**
 * The engine's seed: each item where its pulls' lengths are best kept, `turned` a quarter or
 * not — a network has no up. Each way of asking is tried, and the least tangled standing kept.
 */
function engineSeed(engine: LayoutEngine, turned: boolean): Seed {
  return async (_scope, items, pulls) => {
    if (items.length === 1) return new Map([[items[0]!.id, { x: 0, y: 0 }]])
    const pairs = onePerPair(pulls)
    if (items.length === 2) {
      // two boxes stand level, or one under the other: never askew
      const [first, second] = items as [Item, Item]
      const name = pairs[0]?.name ?? 0
      return new Map([
        [first.id, { x: 0, y: 0 }],
        [
          second.id,
          turned
            ? { x: 0, y: (first.height + second.height) / 2 + GAP + 24 }
            : { x: (first.width + second.width) / 2 + Math.max(GAP, name + 32), y: 0 },
        ],
      ])
    }
    let best: { middles: Map<string, Point>; tangle: number } | undefined
    // three boxes or fewer stand one way whatever is asked
    for (const attempt of items.length > 3 ? TRIES : TRIES.slice(0, 1)) {
      const graph: ElkNode = {
        id: 'root',
        layoutOptions: {
          'elk.algorithm': 'stress',
          'elk.stress.desiredEdgeLength': String(REACH + 60),
          'elk.stress.iterationLimit': '900',
          'elk.stress.epsilon': '0.0001',
        },
        children: items.map((item) => ({ id: item.id, width: item.width, height: item.height })),
        edges: pairs.map((pull, index) => ({
          id: `pull:${index}`,
          sources: [pull.a],
          targets: [pull.b],
          layoutOptions: {
            'elk.stress.desiredEdgeLength': String(
              Math.round(pull.reach * attempt.reach + pull.name * attempt.name),
            ),
          },
        })),
      }
      const laid = await engine.layout(graph)
      const middles = new Map<string, Point>()
      for (const child of laid.children ?? []) {
        const x = (child.x ?? 0) + (child.width ?? 0) / 2
        const y = (child.y ?? 0) + (child.height ?? 0) / 2
        middles.set(child.id, turned ? { x: y * STRETCH, y: x } : { x: x * STRETCH, y })
      }
      const score = tangle(standing(items, middles), pairs)
      if (!best || score < best.tangle - 0.5) best = { middles, tangle: score }
    }
    return best!.middles
  }
}

/**
 * A module's boxes in rows, in order: as many to a row as stand side by side at a glance, each
 * column as wide as its widest box, each row as tall as its tallest.
 */
function gridOf(items: readonly Item[]): Map<string, Rect> {
  const across = Math.min(items.length, Math.max(GRID_ROW, Math.ceil(Math.sqrt(items.length))))
  const widths: number[] = []
  const heights: number[] = []
  items.forEach((item, index) => {
    const [column, row] = [index % across, Math.floor(index / across)]
    widths[column] = Math.max(widths[column] ?? 0, item.width)
    heights[row] = Math.max(heights[row] ?? 0, item.height)
  })
  const offset = (sizes: readonly number[], at: number, gap: number) =>
    sizes.slice(0, at).reduce((sum, size) => sum + size + gap, 0)
  return new Map(
    items.map((item, index) => [
      item.id,
      {
        x: offset(widths, index % across, COLUMN_GAP),
        y: offset(heights, Math.floor(index / across), COLUMN_GAP),
        width: item.width,
        height: item.height,
      },
    ]),
  )
}

/** One frame's items, laid out: the seed, then apart. */
async function frameOf(
  seed: Seed,
  scope: string,
  items: readonly Item[],
  pulls: readonly Pull[],
): Promise<Map<string, Rect>> {
  if (items.length === 0) return new Map()
  return standing(items, await seed(scope, items, pulls))
}

/** What one laying-out leaves for the next, at another detail, to start from. */
interface Laid {
  placement: Placement
  /** every frame's items and what pulled them from outside, by their middles, per scope */
  middles: Map<string, Map<string, Point>>
}

async function layOut(
  arrangement: Arrangement,
  models: ReadonlyMap<string, BoxModel>,
  detail: Detail,
  labels: ReadonlyMap<string, LabelSize>,
  seed: Seed,
): Promise<Laid> {
  const lines = routeEnds(arrangement)
  const trunks = new Set(arrangement.trunks.map((trunk) => trunk.id))
  const pullOf = (id: string, a: string, b: string): Pull =>
    trunks.has(id)
      ? { a, b, reach: REACH, name: Math.min(NAME_ROOM, labels.get(id)?.width ?? 40) }
      : { a, b, reach: FAN_REACH, name: 0 }
  // A loop's name stands beside its box: the box keeps that room on its right.
  const loopRoom = new Map<string, number>()
  for (const [id, from, to] of lines)
    if (from === to)
      loopRoom.set(from, Math.max(loopRoom.get(from) ?? 0, 30 + (labels.get(id)?.width ?? 0)))
  const sized = (id: string): Item => ({
    id,
    width: models.get(id)!.width + (loopRoom.get(id) ?? 0),
    height: models.get(id)!.height,
  })
  const middles = new Map<string, Map<string, Point>>()
  const remember = (scope: string, rects: ReadonlyMap<string, Rect>) =>
    middles.set(scope, new Map([...rects].map(([id, rect]) => [id, centre(rect)])))

  const regionOf = new Map<string, string>()
  for (const region of arrangement.regions)
    for (const member of region.members) regionOf.set(member, region.id)
  const itemOf = (box: string) => regionOf.get(box) ?? box

  // Each module, on its own.
  const inside = new Map<string, Map<string, Rect>>()
  const regionSize = new Map<string, { width: number; height: number }>()
  for (const region of arrangement.regions) {
    const members = new Set(region.members)
    const rects = region.group.grid
      ? gridOf(region.members.map(sized))
      : await frameOf(
          seed,
          region.id,
          region.members.map(sized),
          lines.flatMap(([id, a, b]) =>
            members.has(a) && members.has(b) ? [pullOf(id, a, b)] : [],
          ),
        )
    remember(region.id, rects)
    const frame = union([...rects.values()])!
    for (const rect of rects.values()) {
      rect.x += REGION_PAD - frame.x
      rect.y += REGION_TOP - frame.y
    }
    inside.set(region.id, rects)
    regionSize.set(region.id, {
      width: frame.width + REGION_PAD * 2,
      height: frame.height + REGION_TOP + REGION_PAD,
    })
  }
  const itemSized = (item: string): Item =>
    regionSize.has(item) ? { id: item, ...regionSize.get(item)! } : sized(item)

  const boxes = new Map<string, Rect>()
  const regions = new Map<string, Rect>()
  /** Stands a frame's items where it is put: its boxes, its modules and their boxes. */
  const stand = (rects: ReadonlyMap<string, Rect>, by: Point) => {
    for (const [item, rect] of rects) {
      const at = { ...rect, x: rect.x + by.x, y: rect.y + by.y }
      const members = inside.get(item)
      if (!members) {
        // the card itself: the room a loop's name keeps is beside it
        boxes.set(item, { ...at, width: models.get(item)!.width })
        continue
      }
      regions.set(item, at)
      for (const [member, memberRect] of members)
        boxes.set(member, {
          ...memberRect,
          x: memberRect.x + at.x,
          y: memberRect.y + at.y,
          width: models.get(member)!.width,
        })
    }
  }

  const areas = arrangement.areas ?? []
  if (areas.length === 0) {
    const all = new Set(arrangement.boxes.map((box) => box.id))
    const items = [...new Set(arrangement.boxes.map((box) => itemOf(box.id)))]
    const rects = await frameOf(
      seed,
      'scene',
      items.map(itemSized),
      lines.flatMap(([id, a, b]) =>
        all.has(a) && all.has(b) ? [pullOf(id, itemOf(a), itemOf(b))] : [],
      ),
    )
    remember('scene', rects)
    stand(rects, { x: 0, y: 0 })
    return finish(arrangement, models, detail, boxes, regions, undefined, middles)
  }

  const areaOf = areaOfBoxes(arrangement)
  const areaRects = new Map<string, Rect>()

  /** An area laid out as a network of its own. */
  const network = async (area: Area) => {
    const members = new Set(area.members)
    const items = [...new Set(area.members.map(itemOf))]
    const rects = await frameOf(
      seed,
      area.id,
      items.map(itemSized),
      lines.flatMap(([id, a, b]) =>
        members.has(a) && members.has(b) ? [pullOf(id, itemOf(a), itemOf(b))] : [],
      ),
    )
    remember(area.id, rects)
    return rects
  }

  /** The middles of the boxes standing that reach each item of `area`, through a junction too. */
  const reachedFrom = (area: Area): Map<string, Point[]> => {
    const members = new Set(area.members)
    const standing = (id: string): Point[] => {
      const rect = boxes.get(id)
      if (rect) return [centre(rect)]
      // a junction between areas, not standing yet: what else it joins
      if (areaOf.has(id)) return []
      return lines.flatMap(([, a, b]) => {
        const other = a === id ? b : b === id ? a : undefined
        const at = other && !members.has(other) ? boxes.get(other) : undefined
        return at ? [centre(at)] : []
      })
    }
    const from = new Map<string, Point[]>()
    for (const [, a, b] of lines)
      for (const [mine, other] of [
        [a, b],
        [b, a],
      ] as const) {
        if (!members.has(mine) || members.has(other)) continue
        const item = itemOf(mine)
        from.set(item, [...(from.get(item) ?? []), ...standing(other)])
      }
    return from
  }

  const mean = (values: readonly number[]) =>
    values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)

  /**
   * A Domain only reached: its Classes in one column or row, each level with the boxes that reach
   * it, in their order.
   */
  const column = (area: Area, upright: boolean, from: ReadonlyMap<string, Point[]>) => {
    const items = [...new Set(area.members.map(itemOf))].map(itemSized)
    const level = new Map(
      items.map((item) => {
        const reaching = from.get(item.id) ?? []
        return [
          item.id,
          reaching.length > 0
            ? mean(reaching.map((point) => (upright ? point.y : point.x)))
            : Number.POSITIVE_INFINITY,
        ]
      }),
    )
    items.sort((p, q) => level.get(p.id)! - level.get(q.id)! || (p.id < q.id ? -1 : 1))
    const rects = new Map<string, Rect>()
    let at = 0
    for (const item of items) {
      rects.set(item.id, {
        x: upright ? 0 : at,
        y: upright ? at : 0,
        width: item.width,
        height: item.height,
      })
      at += (upright ? item.height : item.width) + COLUMN_GAP
    }
    return rects
  }

  type Side = 'right' | 'bottom' | 'left' | 'top'
  const SIDES: readonly Side[] = ['right', 'bottom', 'left', 'top']

  /**
   * Stands `area` beside the areas already standing: on each side in turn, level with what
   * reaches it and clear of every frame, and where its lines are shortest of the four.
   */
  const beside = async (area: Area) => {
    const from = reachedFrom(area)
    const reaching = [...from.values()].flat()
    const whole = union([...areaRects.values()])!
    const towards =
      reaching.length > 0
        ? { x: mean(reaching.map((point) => point.x)), y: mean(reaching.map((point) => point.y)) }
        : centre(whole)
    const networked =
      area.area.reached || area.members.length === 0 ? undefined : await network(area)
    /** `origin`: the frame as laid out, which its items stand by. */
    let best: { rects: Map<string, Rect>; frame: Rect; origin: Rect; cost: number } | undefined
    for (const side of SIDES) {
      const upright = side === 'left' || side === 'right'
      const rects =
        area.members.length === 0
          ? new Map<string, Rect>()
          : (networked ?? column(area, upright, from))
      const frame = areaFrame(union([...rects.values()]))
      // level with what reaches it, then along the side to the nearest room
      const start = {
        x:
          side === 'right'
            ? whole.x + whole.width + AREA_GAP
            : side === 'left'
              ? whole.x - AREA_GAP - frame.width
              : towards.x - frame.width / 2,
        y:
          side === 'bottom'
            ? whole.y + whole.height + AREA_GAP
            : side === 'top'
              ? whole.y - AREA_GAP - frame.height
              : towards.y - frame.height / 2,
      }
      let placed: Rect | undefined
      for (let step = 0; step < 400 && !placed; step += 1) {
        // nearest first: a step one way, then the other, further each time
        const slide = (step % 2 === 0 ? 1 : -1) * Math.ceil(step / 2) * 16
        const at = {
          ...frame,
          x: start.x + (upright ? 0 : slide),
          y: start.y + (upright ? slide : 0),
        }
        if (![...areaRects.values()].some((other) => overlaps(at, other, AREA_GAP))) placed = at
      }
      if (!placed) continue
      const by = { x: placed.x - frame.x, y: placed.y - frame.y }
      let cost = 0
      for (const [item, points] of from) {
        const rect = rects.get(item)
        if (!rect) continue
        const at = { x: rect.x + rect.width / 2 + by.x, y: rect.y + rect.height / 2 + by.y }
        for (const point of points) cost += Math.hypot(point.x - at.x, point.y - at.y)
      }
      // the whole kept landscape: what it would read as counts a little too
      cost += reads([...areaRects.values(), placed]) * 0.25
      if (!best || cost < best.cost - 0.5)
        best = {
          rects: new Map([...rects].map(([id, rect]) => [id, { ...rect }])),
          frame: placed,
          origin: frame,
          cost,
        }
    }
    if (!best) {
      const rects = networked ?? column(area, true, from)
      const frame = areaFrame(union([...rects.values()]))
      best = {
        rects,
        frame: { ...frame, x: whole.x, y: whole.y + whole.height + AREA_GAP },
        origin: frame,
        cost: 0,
      }
    }
    areaRects.set(area.id, best.frame)
    stand(best.rects, { x: best.frame.x - best.origin.x, y: best.frame.y - best.origin.y })
  }

  for (const [index, area] of areas.entries()) {
    if (index > 0) {
      await beside(area)
      continue
    }
    const rects = area.members.length === 0 ? new Map<string, Rect>() : await network(area)
    areaRects.set(area.id, areaFrame(union([...rects.values()])))
    stand(rects, { x: 0, y: 0 })
  }

  // A junction between areas is the way into the area that holds most of what it accepts: it
  // stands just outside that frame, on the side its lines come from, level with what it accepts.
  const taken: Rect[] = [...areaRects.values()]
  for (const box of arrangement.boxes) {
    if (boxes.has(box.id)) continue
    const model = models.get(box.id)!
    const accepted = box.kind === 'junction' ? box.accepts.filter((id) => boxes.has(id)) : []
    const others = lines.flatMap(([, a, b]) => {
      const other = a === box.id ? b : b === box.id ? a : undefined
      return other && boxes.has(other) && !accepted.includes(other) ? [boxes.get(other)!] : []
    })
    const mean = (rects: readonly Rect[]): Point => ({
      x: rects.reduce((sum, rect) => sum + centre(rect).x, 0) / rects.length,
      y: rects.reduce((sum, rect) => sum + centre(rect).y, 0) / rects.length,
    })
    const held = new Map<string, number>()
    for (const id of accepted) {
      const area = areaOf.get(id)
      if (area) held.set(area, (held.get(area) ?? 0) + 1)
    }
    const into = [...held].sort((p, q) => q[1] - p[1] || (p[0] < q[0] ? -1 : 1))[0]?.[0]
    const frame = into ? areaRects.get(into) : undefined
    let at: Point = { x: 0, y: 0 }
    if (frame && others.length > 0) {
      const from = mean(others)
      const level = mean(
        accepted.filter((id) => areaOf.get(id) === into).map((id) => boxes.get(id)!),
      )
      const way = { x: from.x - centre(frame).x, y: from.y - centre(frame).y }
      // out of the frame's side that faces where its lines come from
      at =
        Math.abs(way.x) * frame.height >= Math.abs(way.y) * frame.width
          ? {
              x:
                way.x >= 0
                  ? frame.x + frame.width + JUNCTION_ROOM * 1.5
                  : frame.x - JUNCTION_ROOM * 1.5,
              y: level.y,
            }
          : {
              x: level.x,
              y:
                way.y >= 0
                  ? frame.y + frame.height + JUNCTION_ROOM * 1.5
                  : frame.y - JUNCTION_ROOM * 1.5,
            }
    } else {
      const joined = lines.flatMap(([, a, b]) =>
        a === box.id ? (boxes.get(b) ?? []) : b === box.id ? (boxes.get(a) ?? []) : [],
      )
      if (joined.length > 0) at = mean(joined)
    }
    const rect = {
      x: at.x - model.width / 2,
      y: at.y - model.height / 2,
      width: model.width,
      height: model.height,
    }
    const room = nearestRoom(rect, taken, JUNCTION_ROOM)
    const placed = { ...rect, x: rect.x + room.x, y: rect.y + room.y }
    boxes.set(box.id, placed)
    taken.push(placed)
  }
  return finish(arrangement, models, detail, boxes, regions, areaRects, middles)
}

/** An area's frame round its boxes and modules; an empty area's own. */
function areaFrame(inner: Rect | undefined): Rect {
  if (!inner) return { x: 0, y: 0, ...EMPTY_AREA }
  return {
    x: inner.x - AREA_PAD,
    y: inner.y - AREA_TOP,
    width: inner.width + AREA_PAD * 2,
    height: inner.height + AREA_TOP + AREA_PAD,
  }
}

/** A loop: out of its box's right side and back in. */
function loopRoute(rect: Rect): Point[] {
  const x = rect.x + rect.width
  const y = rect.y + Math.min(rect.height / 2, 20)
  return [
    { x, y: y - 8 },
    { x: x + 24, y: y - 8 },
    { x: x + 24, y: y + 8 },
    { x, y: y + 8 },
  ]
}

/** The lines routed between the boxes as they stand, and the placement whole. */
function finish(
  arrangement: Arrangement,
  models: ReadonlyMap<string, BoxModel>,
  detail: Detail,
  boxes: Map<string, Rect>,
  regions: Map<string, Rect>,
  areas: Map<string, Rect> | undefined,
  middles: Map<string, Map<string, Point>>,
): Laid {
  for (const rect of [...boxes.values(), ...regions.values(), ...(areas?.values() ?? [])]) {
    rect.x = Math.round(rect.x)
    rect.y = Math.round(rect.y)
  }
  const routes = new Map<string, Point[]>()
  const fans = new Map(arrangement.fans.map((fan) => [fan.id, fan]))
  const again: { id: string; from: string; to: string }[] = []
  for (const [id, from, to] of routeEnds(arrangement)) {
    const fromRect = boxes.get(from)
    if (!fromRect || !boxes.has(to)) continue
    if (from === to) {
      routes.set(id, loopRoute(fromRect))
      continue
    }
    const fan = fans.get(id)
    const spoke = fan ? spokeOf(fan.junction, fan.box, boxes) : undefined
    if (fan && spoke) routes.set(id, fan.inward ? spoke.reverse() : spoke)
    else again.push({ id, from, to })
  }
  for (const [id, route] of routeLines(again, boxes)) routes.set(id, route)
  return {
    placement: {
      key: arrangement.key,
      detail,
      boxes,
      models,
      regions,
      routes,
      ...(areas ? { areas } : {}),
      bounds: boundsOf(
        [...boxes.values(), ...regions.values(), ...(areas?.values() ?? [])],
        routes.values(),
      ),
    },
    middles,
  }
}

/** Whether a Scene is laid out as a network: its links lead nowhere, and it is not past the limit. */
export function isNetwork(arrangement: Arrangement): boolean {
  return (
    arrangement.flow === 'none' &&
    arrangement.lines === 'routes' &&
    arrangement.boxes.length <= NETWORK_LIMIT
  )
}

/**
 * The network laid out. `compact` is every box's model at the compact detail: the map is laid
 * out on it, and at another detail each box grows where it stood, the others making room.
 */
export async function networkPlacement(
  arrangement: Arrangement,
  models: ReadonlyMap<string, BoxModel>,
  compact: ReadonlyMap<string, BoxModel>,
  detail: Detail,
  engine: LayoutEngine,
  labels: ReadonlyMap<string, LabelSize> = new Map(),
): Promise<Placement> {
  // Of the two ways round, the one a landscape pane reads larger.
  const [upright, turned] = await Promise.all(
    [false, true].map((turn) =>
      layOut(arrangement, compact, 'compact', labels, engineSeed(engine, turn)),
    ),
  )
  const first =
    reads([turned!.placement.bounds]) < reads([upright!.placement.bounds]) - 0.5
      ? turned!
      : upright!
  if (detail === 'compact') return first.placement
  // At a closer detail every frame starts from where the compact map put it.
  const again: Seed = async (scope, items) => {
    const known = first.middles.get(scope)
    return new Map(items.map((item) => [item.id, known?.get(item.id) ?? { x: 0, y: 0 }]))
  }
  return (await layOut(arrangement, models, detail, labels, again)).placement
}
