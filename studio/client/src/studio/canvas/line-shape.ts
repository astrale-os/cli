/**
 * How a routed line is drawn: with right angles, its corners barely rounded, or curved.
 *
 * The route is the same either way — the layout's, between the same ports, a trunk's members
 * beside one another, a fan to its junction — so everything that reads a route holds for both.
 * Only the drawing differs, and what rides the line (a label, a step) rides the line as drawn
 * (`trace`).
 *
 * A curved line is the simplest curve that leaves its first box and enters its last one the way
 * its route does, and passes through no box:
 *
 * 1. one sweep from end to end, when nothing stands in it;
 * 2. else a sweep through the middle of one of the route's inner segments, then of two: the
 *    route's own way round what stands there, without its other jogs;
 * 3. else the route itself, each bend as wide as its segments allow and drawn tighter until it
 *    clears every box, never tighter than a right angle's corner.
 *
 * The members of an open trunk take the way their trunk takes (`like`), so they stay side by side.
 */

import type { Placement } from './layout'

import { type Point, polylineCrosses, type Rect } from './geometry'
import { cleanPolyline, roundedPath, trimEnd } from './routes'

/** `WorkspaceUiState['edgeStyle']`: the reader's choice, canvas-wide. */
export type LineStyle = 'curved' | 'orthogonal'

/** How much shorter a line is drawn at an end: it stops under its arrowhead. */
export interface Inset {
  start?: number
  end?: number
}

export interface LineShape {
  style: LineStyle
  /**
   * SVG path data of the route as drawn. `like` is the route it runs beside — its trunk's, for a
   * member of an open trunk — whose way it takes. `inset` draws the same line shorter at an end,
   * along the way it leaves or arrives.
   */
  path(points: readonly Point[], like?: readonly Point[], inset?: Inset): string
  /** The drawn line as a polyline: what a label rides and a step stands on. */
  trace(points: readonly Point[], like?: readonly Point[]): Point[]
}

/** A right angle's corner: the tightest a curved bend is ever drawn. */
const CORNER = 8
/** The room a curve keeps from a box it passes. */
const CLEARANCE = 6
/** How much tighter a bend is tried each time it passes through a box. */
const TIGHTEN = 0.7
/** A bend's longer arm, in its shorter ones: past it a curve reads as a hook. */
const BALANCE = 3
/** The straight pieces a curve is traced by. */
const STEPS = 16
/** A route of more points than this was laid as a curve already (a fan's spoke): drawn as it is. */
const LAID_CURVED = 8
/** The most inner segments a sweep is led through before the route is followed bend by bend. */
const WAYPOINTS = 2
/** How far ahead of an end a sweep's other end must lie, for the curve not to turn back. */
const TURN = 4

/** The route as laid out, its corners barely rounded. */
export const RIGHT_ANGLES: LineShape = {
  style: 'orthogonal',
  path: (points, _like, inset) => roundedPath(shortened(points, inset), CORNER),
  trace: (points) => cleanPolyline(points),
}

/** A laid route, shorter at its ends by `inset`. */
function shortened(points: readonly Point[], inset: Inset | undefined): readonly Point[] {
  let route = points
  if (inset?.end) route = trimEnd(route, inset.end)
  if (inset?.start) route = trimEnd([...route].reverse(), inset.start).reverse()
  return route
}

/** One curve of a drawn line: a cubic, or a quadratic when it has one control point. */
interface Curve {
  from: Point
  controls: [Point] | [Point, Point]
  to: Point
}

/** A drawn line: straight runs and curves, end to end. */
type Piece = { line: Point } | Curve

const plus = (point: Point, direction: Point, distance: number): Point => ({
  x: point.x + direction.x * distance,
  y: point.y + direction.y * distance,
})

const unit = (from: Point, to: Point): Point => {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
}

const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

function at(curve: Curve, t: number): Point {
  const { from, controls, to } = curve
  const u = 1 - t
  if (controls.length === 1) {
    const [c] = controls
    return {
      x: u * u * from.x + 2 * u * t * c.x + t * t * to.x,
      y: u * u * from.y + 2 * u * t * c.y + t * t * to.y,
    }
  }
  const [c1, c2] = controls
  return {
    x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
    y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y,
  }
}

/** The curve as a polyline, its two ends included. */
const traced = (curve: Curve): Point[] =>
  Array.from({ length: STEPS + 1 }, (_, step) => at(curve, step / STEPS))

/**
 * A sweep from `from`, leaving along `leaving`, to `to`, arriving along `arriving`: each end keeps
 * its direction for half of what the curve covers that way, and never for a stub. None when the
 * curve would have to turn back on itself: its end lies behind the way it leaves, or it would
 * arrive from beyond it.
 */
function sweep(from: Point, leaving: Point, to: Point, arriving: Point): Curve | undefined {
  const apart = Math.hypot(to.x - from.x, to.y - from.y)
  const ahead = (direction: Point) => (to.x - from.x) * direction.x + (to.y - from.y) * direction.y
  if (ahead(leaving) < TURN || ahead(arriving) < TURN) return undefined
  const hold = (direction: Point) => Math.max(ahead(direction) / 2, apart / 4)
  return {
    from,
    controls: [plus(from, leaving, hold(leaving)), plus(to, arriving, -hold(arriving))],
    to,
  }
}

/** What a curve must not pass through: every box but those its line ends inside. */
interface Around {
  /** boxes its line leaves from or lands on the edge of: passed clear of, with no room kept */
  own: Rect[]
  others: Rect[]
}

const grown = (rect: Rect, by: number): Rect => ({
  x: rect.x - by,
  y: rect.y - by,
  width: rect.width + 2 * by,
  height: rect.height + 2 * by,
})

/** Where a point stands by a rect: `in` it, `on` its edge, or out of it. */
function stands(rect: Rect, point: Point): 'in' | 'on' | 'out' {
  const dx = Math.min(point.x - rect.x, rect.x + rect.width - point.x)
  const dy = Math.min(point.y - rect.y, rect.y + rect.height - point.y)
  const depth = Math.min(dx, dy)
  return depth > 1.5 ? 'in' : depth >= -1.5 ? 'on' : 'out'
}

/**
 * The boxes a line between `start` and `end` passes among. One an end stands in is entered to
 * its middle (a junction) and is no obstacle; one an end stands on the edge of is its own.
 */
function aroundOf(boxes: readonly Rect[], start: Point, end: Point): Around {
  const around: Around = { own: [], others: [] }
  for (const box of boxes) {
    const first = stands(box, start)
    const last = stands(box, end)
    if (first === 'in' || last === 'in') continue
    if (first === 'on' || last === 'on') around.own.push(box)
    else around.others.push(grown(box, CLEARANCE))
  }
  return around
}

const boundsOf = (points: readonly Point[]): Rect => {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

const overlapping = (a: Rect, b: Rect) =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height

/** Whether a polyline passes through a box it must keep out of. */
function blocked(line: readonly Point[], around: Around, skip: readonly Rect[] = []): boolean {
  const reach = boundsOf(line)
  const through = (box: Rect) => overlapping(reach, box) && polylineCrosses(line, box)
  return (
    around.own.some((box) => !skip.includes(box) && through(box)) || around.others.some(through)
  )
}

const piecesTrace = (start: Point, pieces: readonly Piece[]): Point[] =>
  cleanPolyline([
    start,
    ...pieces.flatMap((piece) => ('line' in piece ? [piece.line] : traced(piece))),
  ])

/**
 * The sweeps of a route led through the middles of the inner segments `through` (by index), in
 * order: none is one sweep from end to end.
 */
function sweeps(points: readonly Point[], through: readonly number[]): Curve[] | undefined {
  const last = points.length - 1
  const stops = [
    { point: points[0]!, direction: unit(points[0]!, points[1]!) },
    ...through.map((segment) => ({
      point: middle(points[segment]!, points[segment + 1]!),
      direction: unit(points[segment]!, points[segment + 1]!),
    })),
    { point: points[last]!, direction: unit(points[last - 1]!, points[last]!) },
  ]
  const curves = stops
    .slice(1)
    .map((stop, index) =>
      sweep(stops[index]!.point, stops[index]!.direction, stop.point, stop.direction),
    )
  return curves.every((curve) => curve !== undefined) ? (curves as Curve[]) : undefined
}

/** The ways a route's sweep may be led, simplest first: by none of its inner segments, by one, by two. */
function ways(points: readonly Point[]): number[][] {
  const inner = points
    .slice(1, -2)
    .map((_, index) => index + 1)
    .map((segment) => ({
      segment,
      length: Math.hypot(
        points[segment + 1]!.x - points[segment]!.x,
        points[segment + 1]!.y - points[segment]!.y,
      ),
    }))
    // the longest first: the run a route is most led by
    .sort((a, b) => b.length - a.length || a.segment - b.segment)
  const all: number[][] = [[]]
  for (const one of inner) all.push([one.segment])
  if (WAYPOINTS >= 2)
    for (let first = 0; first < inner.length; first += 1)
      for (let second = first + 1; second < inner.length; second += 1)
        all.push([inner[first]!.segment, inner[second]!.segment].sort((a, b) => a - b))
  return all
}

/** The route bend by bend, each as wide as its segments and the boxes allow. */
function bends(points: readonly Point[], around: Around): Piece[] {
  const last = points.length - 1
  const pieces: Piece[] = []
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
    // the bend at an end leaves or lands on that end's own box
    const ends = around.own.filter(
      (box) =>
        (index === 1 && stands(box, points[0]!) === 'on') ||
        (index === last - 1 && stands(box, points[last]!) === 'on'),
    )
    for (;;) {
      const bend: Curve = {
        from: plus(corner, unit(corner, before), arriving),
        controls: [corner],
        to: plus(corner, unit(corner, after), leaving),
      }
      if (!blocked(traced(bend), around, ends) || (arriving <= least && leaving <= least)) {
        pieces.push({ line: bend.from }, bend)
        break
      }
      arriving = Math.max(least, arriving * TIGHTEN)
      leaving = Math.max(least, leaving * TIGHTEN)
    }
  }
  pieces.push({ line: points[last]! })
  return pieces
}

/** A drawn route: its pieces, and the way its sweep was led — none when it follows its bends. */
interface Drawn {
  start: Point
  pieces: Piece[]
  way?: readonly number[]
  /** the route, when it is drawn as it was laid: a straight line, or a curve already */
  laid?: readonly Point[]
}

const round = (value: number) => Math.round(value * 10) / 10
const spot = (point: Point) => `${round(point.x)},${round(point.y)}`
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) > 0.05

/**
 * The drawn line, shorter at its ends by `inset`: an end is drawn back along the way the line
 * leaves or arrives there, so the line keeps its shape and meets its arrowhead straight on.
 */
function drawnShorter(drawn: Drawn, inset: Inset): Drawn {
  let { start } = drawn
  // a straight run of no length (a bend that takes its whole segment) is no end to draw back
  const pieces: Piece[] = []
  let pen = start
  for (const piece of drawn.pieces) {
    if ('line' in piece && !apart(pen, piece.line)) continue
    pieces.push(piece)
    pen = 'line' in piece ? piece.line : piece.to
  }
  const first = pieces[0]
  if (inset.start && first) {
    const towards = 'line' in first ? first.line : first.controls[0]
    const room = Math.hypot(towards.x - start.x, towards.y - start.y)
    if (room > 0.05) {
      const by = 'line' in first ? Math.min(inset.start, room) : inset.start
      const from = plus(start, unit(start, towards), by)
      if (!('line' in first)) {
        const [lead, ...rest] = first.controls
        pieces[0] = {
          from,
          controls: [plus(lead, unit(start, towards), by), ...rest] as Curve['controls'],
          to: first.to,
        }
      }
      start = from
    }
  }
  const last = pieces.at(-1)
  if (inset.end && last) {
    const end = 'line' in last ? last.line : last.to
    const before =
      'line' in last
        ? (() => {
            const previous = pieces.at(-2)
            return previous ? ('line' in previous ? previous.line : previous.to) : start
          })()
        : last.controls.at(-1)!
    const room = Math.hypot(end.x - before.x, end.y - before.y)
    if (room > 0.05) {
      const back = unit(end, before)
      if ('line' in last)
        pieces[pieces.length - 1] = { line: plus(end, back, Math.min(inset.end, room)) }
      else {
        const controls = [...last.controls]
        controls[controls.length - 1] = plus(controls.at(-1)!, back, inset.end)
        pieces[pieces.length - 1] = {
          from: last.from,
          controls: controls as Curve['controls'],
          to: plus(end, back, inset.end),
        }
      }
    }
  }
  return { ...drawn, start, pieces }
}

function pathOf(drawn: Drawn, inset?: Inset): string {
  if (drawn.laid) return roundedPath(shortened(drawn.laid, inset), CORNER)
  const { start, pieces } = inset?.start || inset?.end ? drawnShorter(drawn, inset) : drawn
  let path = `M${spot(start)}`
  let pen = start
  for (const piece of pieces) {
    if ('line' in piece) {
      if (apart(pen, piece.line)) path += ` L${spot(piece.line)}`
      pen = piece.line
      continue
    }
    if (apart(pen, piece.from)) path += ` L${spot(piece.from)}`
    path += ` ${piece.controls.length === 1 ? 'Q' : 'C'}${piece.controls.map(spot).join(' ')} ${spot(piece.to)}`
    pen = piece.to
  }
  return path
}

/** The curved drawing of routes that pass among `boxes`. */
export function curvedShape(boxes: readonly Rect[]): LineShape {
  // A route is read several times a frame — its line, its hit area, its labels — and drawn once.
  const known = new WeakMap<readonly Point[], Drawn>()
  const draw = (points: readonly Point[], like?: readonly Point[]): Drawn => {
    const held = known.get(points)
    if (held) return held
    const clean = cleanPolyline(points)
    const beside = like !== undefined && like !== points
    const made = shape(clean, beside ? draw(like).way : undefined, beside)
    known.set(points, made)
    return made
  }
  const shape = (clean: Point[], led: readonly number[] | undefined, follows: boolean): Drawn => {
    const start = clean[0] ?? { x: 0, y: 0 }
    if (clean.length < 3 || clean.length > LAID_CURVED)
      return { start, pieces: clean.slice(1).map((line) => ({ line })), laid: clean }
    const around = aroundOf(boxes, start, clean.at(-1)!)
    if (follows) {
      // beside a trunk, its way or its bends, never a way of its own: the trunk's sweep was
      // found clear, and a member a few units beside it stays beside it
      const curves =
        led && led.every((segment) => segment >= 1 && segment <= clean.length - 3)
          ? sweeps(clean, led)
          : undefined
      return curves ? { start, pieces: curves, way: led! } : { start, pieces: bends(clean, around) }
    }
    for (const way of ways(clean)) {
      const curves = sweeps(clean, way)
      if (curves && !blocked(piecesTrace(start, curves), around))
        return { start, pieces: curves, way }
    }
    return { start, pieces: bends(clean, around) }
  }
  return {
    style: 'curved',
    path: (points, like, inset) => (points.length === 0 ? '' : pathOf(draw(points, like), inset)),
    trace(points, like) {
      const drawn = draw(points, like)
      return points.length === 0 ? [] : piecesTrace(drawn.start, drawn.pieces)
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
