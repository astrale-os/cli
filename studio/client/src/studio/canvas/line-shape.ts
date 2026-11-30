/**
 * How a routed line is drawn: with right angles, its corners barely rounded, or curved, each
 * bend as wide as the route and the boxes beside it allow.
 *
 * The route is the same either way — the layout's, between the same ports, round the same boxes,
 * a trunk's members beside one another, a fan to its junction — so everything that reads a route
 * holds for both. Only the drawing differs, and what rides the line (a label, a step) rides the
 * line as drawn (`trace`).
 *
 * A curved bend is a quadratic curve that leaves its two segments along them. It takes the whole
 * of a route's first and last segment, and half of a segment it shares with the next bend: a
 * route of two bends is one S from port to port, through the middle of its crossing segment. A
 * bend that would pass through a box is drawn tighter until it clears it, never tighter than a
 * right angle's corner.
 */

import type { Placement } from './layout'

import { type Point, polylineCrosses, type Rect } from './geometry'
import { cleanPolyline, roundedPath } from './routes'

/** `WorkspaceUiState['edgeStyle']`: the reader's choice, canvas-wide. */
export type LineStyle = 'curved' | 'orthogonal'

export interface LineShape {
  style: LineStyle
  /** SVG path data of the route as drawn. */
  path(points: readonly Point[]): string
  /** The drawn line as a polyline: what a label rides and a step stands on. */
  trace(points: readonly Point[]): Point[]
}

/** A right angle's corner: the tightest a curved bend is ever drawn. */
const CORNER = 8
/** The room a curved bend keeps from a box it passes. */
const CLEARANCE = 4
/** How much tighter a bend is tried each time it passes through a box. */
const TIGHTEN = 0.7
/** A bend's longer arm, in its shorter ones: past it a curve reads as a hook. */
const BALANCE = 3
/** The straight pieces a bend is traced by. */
const STEPS = 12

/** The route as laid out, its corners barely rounded. */
export const RIGHT_ANGLES: LineShape = {
  style: 'orthogonal',
  path: (points) => roundedPath(points, CORNER),
  trace: (points) => cleanPolyline(points),
}

/** One bend of a route: where the line leaves its segment, the corner it turns by, where it lands. */
interface Bend {
  enter: Point
  corner: Point
  leave: Point
}

const along = (from: Point, to: Point, distance: number): Point => {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  return {
    x: from.x + ((to.x - from.x) / length) * distance,
    y: from.y + ((to.y - from.y) / length) * distance,
  }
}

/** The bend as a polyline, its two ends included. */
function traced({ enter, corner, leave }: Bend): Point[] {
  return Array.from({ length: STEPS + 1 }, (_, step) => {
    const t = step / STEPS
    const a = (1 - t) * (1 - t)
    const b = 2 * t * (1 - t)
    const c = t * t
    return {
      x: a * enter.x + b * corner.x + c * leave.x,
      y: a * enter.y + b * corner.y + c * leave.y,
    }
  })
}

const holds = (rect: Rect, point: Point) =>
  point.x >= rect.x &&
  point.x <= rect.x + rect.width &&
  point.y >= rect.y &&
  point.y <= rect.y + rect.height

const grown = (rect: Rect, by: number): Rect => ({
  x: rect.x - by,
  y: rect.y - by,
  width: rect.width + 2 * by,
  height: rect.height + 2 * by,
})

/** The bends of a clean route, each as wide as its segments and the boxes allow. */
function bendsOf(points: readonly Point[], boxes: readonly Rect[]): Bend[] {
  const last = points.length - 1
  const start = points[0]!
  const end = points[last]!
  const bends: Bend[] = []
  for (let index = 1; index < last; index += 1) {
    const before = points[index - 1]!
    const corner = points[index]!
    const after = points[index + 1]!
    const incoming = Math.hypot(corner.x - before.x, corner.y - before.y)
    const outgoing = Math.hypot(after.x - corner.x, after.y - corner.y)
    const least = Math.min(CORNER, incoming / 2, outgoing / 2)
    let arriving = index === 1 ? incoming : incoming / 2
    let leaving = index === last - 1 ? outgoing : outgoing / 2
    arriving = Math.min(arriving, leaving * BALANCE)
    leaving = Math.min(leaving, arriving * BALANCE)
    // A box an end stands on or in is that end's own: its bend leaves it or lands in it. Any
    // other bend keeps clear of it as of every box, without the room kept from a stranger.
    const near = boxes.flatMap((box) => {
      const own = holds(box, start) || holds(box, end)
      if ((index === 1 && holds(box, start)) || (index === last - 1 && holds(box, end))) return []
      return [own ? box : grown(box, CLEARANCE)]
    })
    for (;;) {
      const bend = {
        enter: along(corner, before, arriving),
        corner,
        leave: along(corner, after, leaving),
      }
      const reach = boundsOf(bend)
      const line = traced(bend)
      const blocked = near.some((box) => overlapping(reach, box) && polylineCrosses(line, box))
      if (!blocked || (arriving <= least && leaving <= least)) {
        bends.push(bend)
        break
      }
      arriving = Math.max(least, arriving * TIGHTEN)
      leaving = Math.max(least, leaving * TIGHTEN)
    }
  }
  return bends
}

function boundsOf({ enter, corner, leave }: Bend): Rect {
  const x = Math.min(enter.x, corner.x, leave.x)
  const y = Math.min(enter.y, corner.y, leave.y)
  return {
    x,
    y,
    width: Math.max(enter.x, corner.x, leave.x) - x,
    height: Math.max(enter.y, corner.y, leave.y) - y,
  }
}

const overlapping = (a: Rect, b: Rect) =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height

const round = (value: number) => Math.round(value * 10) / 10
const at = (point: Point) => `${round(point.x)},${round(point.y)}`
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) > 0.05

/** The curved drawing of routes that pass among `boxes`. */
export function curvedShape(boxes: readonly Rect[]): LineShape {
  // A route is read several times a frame — its line, its hit area, its labels — and bent once.
  const bent = new WeakMap<readonly Point[], { clean: Point[]; bends: Bend[] }>()
  const bend = (points: readonly Point[]) => {
    const known = bent.get(points)
    if (known) return known
    const clean = cleanPolyline(points)
    const made = { clean, bends: clean.length > 2 ? bendsOf(clean, boxes) : [] }
    bent.set(points, made)
    return made
  }
  return {
    style: 'curved',
    path(points) {
      const { clean, bends } = bend(points)
      if (clean.length === 0) return ''
      let path = `M${at(clean[0]!)}`
      let pen = clean[0]!
      for (const { enter, corner, leave } of bends) {
        if (apart(pen, enter)) path += ` L${at(enter)}`
        path += ` Q${at(corner)} ${at(leave)}`
        pen = leave
      }
      const end = clean.at(-1)!
      if (clean.length > 1 && apart(pen, end)) path += ` L${at(end)}`
      return path
    },
    trace(points) {
      const { clean, bends } = bend(points)
      if (bends.length === 0) return clean
      return cleanPolyline([clean[0]!, ...bends.flatMap(traced), clean.at(-1)!])
    },
  }
}

const shapes = new WeakMap<Placement, LineShape>()

/** How the routes of `placement` are drawn (`Placement.lines`): with right angles unless it says curved. */
export function lineShapeOf(placement: Placement): LineShape {
  if (placement.lines !== 'curved') return RIGHT_ANGLES
  const known = shapes.get(placement)
  if (known) return known
  const shape = curvedShape([...placement.boxes.values()])
  shapes.set(placement, shape)
  return shape
}
