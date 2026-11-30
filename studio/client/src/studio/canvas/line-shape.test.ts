import { describe, expect, test } from 'bun:test'

import type { Placement } from './layout'

import { shiftPlacement } from './frame'
import { type Point, polylineCrosses, type Rect } from './geometry'
import { curvedShape, lineShapeOf, RIGHT_ANGLES } from './line-shape'
import { offsetPolyline, roundedPath } from './routes'

/** Out of a box's right side, down the channel, into the left side of another: two bends. */
const S: Point[] = [
  { x: 100, y: 50 },
  { x: 160, y: 50 },
  { x: 160, y: 250 },
  { x: 220, y: 250 },
]

/** The same ends, the route jogging on its way: right, down a little, right, down, right. */
const JOGGED: Point[] = [
  { x: 100, y: 50 },
  { x: 130, y: 50 },
  { x: 130, y: 70 },
  { x: 180, y: 70 },
  { x: 180, y: 250 },
  { x: 220, y: 250 },
]

describe('a line drawn with right angles', () => {
  test('is the route, its corners barely rounded', () => {
    expect(RIGHT_ANGLES.path(S)).toBe(roundedPath(S))
    expect(RIGHT_ANGLES.trace(S)).toEqual(S)
  })
})

describe('a curved line', () => {
  const shape = curvedShape([])

  test('is one sweep from end to end when nothing stands in it, whatever jogs its route makes', () => {
    // it leaves and arrives the way its route does, and keeps each direction half the way across
    expect(shape.path(S)).toBe('M100,50 C160,50 160,250 220,250')
    expect(shape.path(JOGGED)).toBe(shape.path(S))
  })

  test('leaves and lands along its end segments, so its arrowhead is the route’s', () => {
    const traced = shape.trace(S)
    const [first, second] = traced
    const [beforeLast, last] = traced.slice(-2)
    expect(first).toEqual(S[0]!)
    expect(last).toEqual(S[3]!)
    expect(Math.abs(second!.y - first!.y)).toBeLessThan(3)
    expect(Math.abs(last!.y - beforeLast!.y)).toBeLessThan(3)
  })

  test('with one bend, sweeps round it', () => {
    const corner: Point[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ]
    expect(shape.path(corner)).toBe('M0,0 C50,0 100,40 100,80')
  })

  test('a straight line, a point, and a route laid as a curve already are drawn as they are', () => {
    expect(shape.path([S[0]!, S[1]!])).toBe('M100,50 L160,50')
    expect(shape.path([S[0]!])).toBe('M100,50')
    expect(shape.path([])).toBe('')
    expect(shape.trace([S[0]!, S[1]!])).toEqual([S[0]!, S[1]!])
    // a fan's spoke: many points along a curve
    const spoke = Array.from({ length: 12 }, (_, step) => ({ x: step * 10, y: step * step }))
    expect(shape.path(spoke)).toBe(roundedPath(spoke))
  })

  test('a box in the sweep sends the line by its route’s own way round it, without its other jogs', () => {
    // a box across the straight way, which the route passes on the right of
    const box: Rect = { x: 115, y: 125, width: 45, height: 50 }
    expect(polylineCrosses(shape.trace(JOGGED), box)).toBe(true)
    const careful = curvedShape([box])
    expect(polylineCrosses(careful.trace(JOGGED), box)).toBe(false)
    // through the middle of the route's long way down, the little jog forgotten
    expect(careful.path(JOGGED)).toBe('M100,50 C140,50 180,105 180,160 C180,205 195.4,250 220,250')
  })

  test('where no sweep passes, the route is followed bend by bend, each drawn as wide as the boxes allow', () => {
    // a wall along the inside of each bend
    const walls: Rect[] = [
      { x: -100, y: 54, width: 259, height: 300 },
      { x: 161, y: -100, width: 300, height: 346 },
    ]
    expect(curvedShape(walls).path(S)).toBe(roundedPath(S))
    // a box inside the first bend only: that bend gives way, the other stays wide
    const box: Rect = { x: 104, y: 56, width: 50, height: 190 }
    const careful = curvedShape([box])
    expect(polylineCrosses(careful.trace(S), box)).toBe(false)
    expect(careful.path(S)).toMatch(/Q160,250 220,250$/)
  })

  test('a sweep never turns back on itself: such a route keeps its bends', () => {
    // out to the right, round, and back in from the left of a box behind
    const back: Point[] = [
      { x: 100, y: 50 },
      { x: 140, y: 50 },
      { x: 140, y: 150 },
      { x: -60, y: 150 },
      { x: -60, y: 250 },
      { x: -20, y: 250 },
    ]
    const path = shape.path(back)
    // by the middle of the way back, then of nothing less: no single curve doubles back
    expect(path).not.toMatch(/^M100,50 C[^C]*$/)
    expect(path.startsWith('M100,50')).toBe(true)
    expect(path.endsWith('-20,250')).toBe(true)
  })

  test('the boxes a line leaves and enters are its own, and a junction is entered to its middle', () => {
    const from: Rect = { x: 0, y: 20, width: 100, height: 60 }
    const to: Rect = { x: 220, y: 220, width: 100, height: 60 }
    expect(curvedShape([from, to]).path(S)).toBe(shape.path(S))
    const junction: Rect = { x: 212, y: 242, width: 16, height: 16 }
    expect(curvedShape([junction]).path(S)).toBe(shape.path(S))
  })

  test('the members of an open trunk take the way their trunk takes, side by side', () => {
    const box: Rect = { x: 115, y: 125, width: 45, height: 50 }
    const careful = curvedShape([box])
    const member = offsetPolyline(JOGGED, 6)
    // alone, a member 6 to the side might sweep another way; beside its trunk it takes the trunk's
    expect(careful.path(member, JOGGED).split('C')).toHaveLength(
      careful.path(JOGGED).split('C').length,
    )
    expect(careful.trace(member, JOGGED).length).toBe(careful.trace(JOGGED).length)
    // a trunk that keeps its bends keeps its members on theirs
    const walls: Rect[] = [
      { x: -100, y: 60, width: 250, height: 300 },
      { x: 170, y: -100, width: 300, height: 340 },
    ]
    expect(curvedShape(walls).path(S)).not.toContain('C')
    expect(curvedShape(walls).path(offsetPolyline(S, 6), S)).not.toContain('C')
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

  test('keeps its lines when it is moved, and draws them where its boxes now stand', () => {
    const moved = shiftPlacement(placement('curved'), 1000, 0)
    expect(moved.lines).toBe('curved')
    const route = moved.routes.get('t')!
    expect(lineShapeOf(moved).path(route)).toBe('M1100,50 C1160,50 1160,250 1220,250')
  })
})

describe('a line drawn shorter under its arrowhead', () => {
  const shape = curvedShape([])

  test('keeps its shape: the end is drawn back along the way it arrives', () => {
    expect(shape.path(S, undefined, { end: 8 })).toBe('M100,50 C160,50 152,250 212,250')
    expect(shape.path(S, undefined, { start: 8 })).toBe('M108,50 C168,50 160,250 220,250')
  })

  test('whatever the length of its last segment: a short one never turns the curve', () => {
    // the route ends on a stub shorter than the arrowhead
    const stub: Point[] = [
      { x: 100, y: 50 },
      { x: 160, y: 50 },
      { x: 160, y: 250 },
      { x: 165, y: 250 },
    ]
    const whole = shape.trace(stub)
    const shorter = shape.path(stub, undefined, { end: 8 })
    // it still arrives level, 8 short of its end, as the whole line does
    expect(shorter.endsWith('157,250')).toBe(true)
    expect(shape.path(stub)).toMatch(/^M100,50 C/)
    expect(shorter).toMatch(/^M100,50 C/)
    expect(Math.abs(whole.at(-1)!.y - whole.at(-2)!.y)).toBeLessThan(3)
  })

  test('a line that follows its bends is drawn back along its last run', () => {
    const walls: Rect[] = [
      { x: -100, y: 54, width: 259, height: 300 },
      { x: 161, y: -100, width: 300, height: 346 },
    ]
    expect(curvedShape(walls).path(S, undefined, { end: 8 })).toBe(
      'M100,50 L152,50 Q160,50 160,58 L160,242 Q160,250 168,250 L212,250',
    )
    expect(RIGHT_ANGLES.path(S, undefined, { end: 8 })).toBe(
      'M100,50 L152,50 Q160,50 160,58 L160,242 Q160,250 168,250 L212,250',
    )
    expect(RIGHT_ANGLES.path(S, undefined, { start: 8 })).toBe(
      'M108,50 L152,50 Q160,50 160,58 L160,242 Q160,250 168,250 L220,250',
    )
  })
})
