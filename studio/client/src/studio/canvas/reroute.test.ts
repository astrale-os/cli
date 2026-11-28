import { describe, expect, test } from 'bun:test'

import type { Rect } from './geometry'

import { segmentCrosses } from './geometry'
import { routeLines } from './reroute'

const box = (x: number, y: number, width = 160, height = 40): Rect => ({ x, y, width, height })

/** Whether a route passes through `rect`, any stretch of it. */
const through = (route: readonly { x: number; y: number }[], rect: Rect) =>
  route.some((point, index) => index > 0 && segmentCrosses(route[index - 1]!, point, rect))

describe('a routed line', () => {
  test('runs between the sides its two ends face each other with', () => {
    const boxes = new Map([
      ['a', box(0, 0)],
      ['b', box(400, 0)],
    ])
    const route = routeLines([{ id: 'line', from: 'a', to: 'b' }], boxes).get('line')!
    expect(route[0]).toEqual({ x: 160, y: 20 })
    expect(route.at(-1)).toEqual({ x: 400, y: 20 })
  })

  test('passes round a box that stands between its two ends, where no turn clears it', () => {
    // three cards in a column: the line from the first to the last would cross the middle one
    const boxes = new Map([
      ['top', box(0, 0)],
      ['middle', box(0, 100)],
      ['bottom', box(0, 200)],
    ])
    const route = routeLines([{ id: 'line', from: 'top', to: 'bottom' }], boxes).get('line')!
    expect(through(route, boxes.get('middle')!)).toBe(false)
    // both ends leave by the same side: the line runs beside the column
    expect(route[0]!.x).toBe(route.at(-1)!.x)
    expect(Math.max(...route.map((point) => point.x))).toBeGreaterThan(160)
    // the same lines between the same boxes always route the same way
    expect(routeLines([{ id: 'line', from: 'top', to: 'bottom' }], boxes).get('line')).toEqual(
      route,
    )
  })

  test('keeps to the sides that face each other where nothing stands between', () => {
    const boxes = new Map([
      ['top', box(0, 0)],
      ['bottom', box(0, 200)],
      ['aside', box(400, 100)],
    ])
    const route = routeLines([{ id: 'line', from: 'top', to: 'bottom' }], boxes).get('line')!
    expect(route[0]).toEqual({ x: 80, y: 40 })
    expect(route.at(-1)).toEqual({ x: 80, y: 200 })
  })
})
