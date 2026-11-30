import { describe, expect, test } from 'bun:test'

import type { Placement } from './layout'

import { shiftPlacement } from './frame'
import { type Point, polylineCrosses, type Rect } from './geometry'
import { curvedShape, lineShapeOf, RIGHT_ANGLES } from './line-shape'
import { roundedPath } from './routes'

/** Out of a box's right side, down the channel, into the left side of another: two bends. */
const S: Point[] = [
  { x: 100, y: 50 },
  { x: 160, y: 50 },
  { x: 160, y: 250 },
  { x: 220, y: 250 },
]

const within = (points: readonly Point[], rect: Rect) =>
  points.every(
    (point) =>
      point.x >= rect.x - 0.01 &&
      point.x <= rect.x + rect.width + 0.01 &&
      point.y >= rect.y - 0.01 &&
      point.y <= rect.y + rect.height + 0.01,
  )

describe('a line drawn with right angles', () => {
  test('is the route, its corners barely rounded', () => {
    expect(RIGHT_ANGLES.path(S)).toBe(roundedPath(S))
    expect(RIGHT_ANGLES.trace(S)).toEqual(S)
  })
})

describe('a curved line', () => {
  const shape = curvedShape([])

  test('with two bends, is one S from port to port through the middle of its crossing segment', () => {
    // each bend takes the whole of its end segment and half of the segment the two share
    expect(shape.path(S)).toBe('M100,50 Q160,50 160,150 Q160,250 220,250')
  })

  test('leaves and lands along its end segments, so its arrowhead is the route’s', () => {
    const traced = shape.trace(S)
    const [first, second] = traced
    const [beforeLast, last] = traced.slice(-2)
    expect(first).toEqual(S[0]!)
    expect(last).toEqual(S[3]!)
    // nearly level at both ends: the line starts and ends as the route does
    expect(Math.abs(second!.y - first!.y)).toBeLessThan(2)
    expect(Math.abs(last!.y - beforeLast!.y)).toBeLessThan(2)
  })

  test('stays within the room its route spans, and passes where its labels are placed', () => {
    const traced = shape.trace(S)
    expect(within(traced, { x: 100, y: 50, width: 120, height: 200 })).toBe(true)
    // the middle of the crossing segment is on the line
    expect(traced.some((point) => Math.hypot(point.x - 160, point.y - 150) < 0.01)).toBe(true)
  })

  test('a segment between two bends is shared by them, half each: a longer route stays one line', () => {
    const route: Point[] = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 20 },
      { x: 260, y: 20 },
    ]
    // a bend's longer arm is at most three times its shorter one
    expect(shape.path(route)).toBe(
      'M0,0 Q40,0 40,50 Q40,100 120,100 Q200,100 200,60 Q200,20 260,20',
    )
  })

  test('a straight line and a single point are drawn as they are', () => {
    expect(shape.path([S[0]!, S[1]!])).toBe('M100,50 L160,50')
    expect(shape.path([S[0]!])).toBe('M100,50')
    expect(shape.path([])).toBe('')
    expect(shape.trace([S[0]!, S[1]!])).toEqual([S[0]!, S[1]!])
  })

  test('a bend that would pass through a box is drawn tighter, until it clears it', () => {
    // a box in the inside of the first bend, 12 from the route on both sides
    const box: Rect = { x: 108, y: 62, width: 40, height: 40 }
    expect(polylineCrosses(shape.trace(S), box)).toBe(true)
    const careful = curvedShape([box])
    expect(polylineCrosses(careful.trace(S), box)).toBe(false)
    // only the bend beside the box gives way: the other is as wide as before
    expect(careful.path(S)).toMatch(/Q160,250 220,250$/)
    expect(careful.path(S)).not.toBe(shape.path(S))
  })

  test('with no room to curve, a bend is a right angle’s corner, never less', () => {
    // a wall along the inside of each bend
    const walls: Rect[] = [
      { x: -100, y: 51, width: 259, height: 300 },
      { x: 161, y: -100, width: 300, height: 349 },
    ]
    expect(curvedShape(walls).path(S)).toBe(roundedPath(S))
  })

  test('the boxes a line leaves and enters are its own: it curves from their very edge', () => {
    const from: Rect = { x: 0, y: 20, width: 100, height: 60 }
    const to: Rect = { x: 220, y: 220, width: 100, height: 60 }
    expect(curvedShape([from, to]).path(S)).toBe(shape.path(S))
    // a junction is entered to its centre
    const junction: Rect = { x: 212, y: 242, width: 16, height: 16 }
    expect(curvedShape([junction]).path(S)).toBe(shape.path(S))
  })
})

describe('a placement', () => {
  const placement = (lines?: 'curved'): Placement => ({
    key: 'k',
    detail: 'compact',
    boxes: new Map([['a', { x: 0, y: 20, width: 100, height: 60 }]]),
    models: new Map(),
    regions: new Map(),
    routes: new Map([['t', S]]),
    bounds: { x: 0, y: 0, width: 320, height: 300 },
    ...(lines ? { lines } : {}),
  })

  test('draws right angles unless it says curved', () => {
    expect(lineShapeOf(placement()).style).toBe('orthogonal')
    expect(lineShapeOf(placement('curved')).style).toBe('curved')
  })

  test('keeps its lines when it is moved, and bends them where its boxes now stand', () => {
    const moved = shiftPlacement(placement('curved'), 1000, 0)
    expect(moved.lines).toBe('curved')
    const route = moved.routes.get('t')!
    expect(lineShapeOf(moved).path(route)).toBe('M1100,50 Q1160,50 1160,150 Q1160,250 1220,250')
  })
})
