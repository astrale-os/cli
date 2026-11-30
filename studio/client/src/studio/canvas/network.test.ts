import { describe, expect, test } from 'bun:test'

import type { Scene, SceneLink, SceneNode } from '../scene/types'
import type { Placement } from './layout'

import { edgeClass, nodeClass } from '../../schema-studio/__tests__/fixture'
import {
  domainBundle,
  end,
  HOME,
  homeBundle,
  peerBundle,
  thirdBundle,
  whole,
} from '../lenses/__tests__/several-domains'
import { composeStructure, projectStructure } from '../lenses/structure'
import { arrange, defaultCollapsed, isJunction } from '../scene/arrange'
import { bundledElk } from './__tests__/bundled-elk'
import { AREA_GAP } from './areas'
import { overlaps, type Rect } from './geometry'
import { lineLabelSizes } from './labels'
import { estimateText } from './metrics'
import { apart, isNetwork } from './network'
import { placeArrangement } from './place'

const placed = async (scene: Scene, detail: 'compact' | 'full' = 'compact') => {
  const arrangement = arrange(scene, { collapsed: defaultCollapsed(scene) })
  const placement = await placeArrangement(
    arrangement,
    detail,
    estimateText,
    bundledElk(),
    lineLabelSizes(scene, arrangement, estimateText),
  )
  return { arrangement, placement }
}

const centre = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })
const cards = (placement: Placement) =>
  [...placement.boxes].filter(([id]) => !isJunction(id)).map(([, rect]) => rect)

/** No two cards of the placement stand closer than `gap`. */
function expectApart(placement: Placement, gap: number) {
  const rects = cards(placement)
  for (const [index, a] of rects.entries())
    for (const b of rects.slice(index + 1)) expect(overlaps(a, b, gap - 1)).toBe(false)
}

/** A Scene of nodes and links built by hand: a network of no Domain. */
function network(names: readonly string[], pairs: readonly [string, string][]): Scene {
  const nodes: SceneNode[] = names.map((name) => ({
    id: name,
    kind: 'class',
    shape: 'card',
    label: name,
  }))
  const links: SceneLink[] = pairs.map(([from, to]) => ({
    id: `${from}>${to}`,
    kind: 'relationship',
    label: `${from}_to_${to}`,
    from: { nodes: [from] },
    to: { nodes: [to] },
    directed: true,
  }))
  return { key: names.join(','), nodes, links, groups: [], folded: [], flow: 'none' }
}

describe('a Scene whose links lead nowhere', () => {
  test('is a network; one that leads its links is not', () => {
    const scene = network(['A', 'B'], [['A', 'B']])
    expect(isNetwork(arrange(scene, { collapsed: new Set() }))).toBe(true)
    expect(isNetwork(arrange({ ...scene, flow: 'across' }, { collapsed: new Set() }))).toBe(false)
    expect(isNetwork(arrange({ ...scene, flow: 'either' }, { collapsed: new Set() }))).toBe(false)
    expect(isNetwork(arrange({ ...scene, lines: 'ribbons' }, { collapsed: new Set() }))).toBe(false)
  })

  test('stands what is linked to most in the middle, what hangs off it around', async () => {
    const leaves = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta']
    const scene = network(
      ['Hub', ...leaves],
      leaves.map((leaf) => ['Hub', leaf]),
    )
    const { placement } = await placed(scene)
    expectApart(placement, 48)
    const hub = centre(placement.boxes.get('Hub')!)
    const around = leaves.map((leaf) => centre(placement.boxes.get(leaf)!))
    // the hub is inside the frame its leaves span, on both axes
    expect(hub.x).toBeGreaterThan(Math.min(...around.map((point) => point.x)))
    expect(hub.x).toBeLessThan(Math.max(...around.map((point) => point.x)))
    expect(hub.y).toBeGreaterThan(Math.min(...around.map((point) => point.y)))
    expect(hub.y).toBeLessThan(Math.max(...around.map((point) => point.y)))
  })

  test('keeps what is linked nearer than what is not', async () => {
    // two triangles joined by one line
    const scene = network(
      ['A1', 'A2', 'A3', 'B1', 'B2', 'B3'],
      [
        ['A1', 'A2'],
        ['A2', 'A3'],
        ['A3', 'A1'],
        ['B1', 'B2'],
        ['B2', 'B3'],
        ['B3', 'B1'],
        ['A1', 'B1'],
      ],
    )
    const { placement } = await placed(scene)
    const at = (id: string) => centre(placement.boxes.get(id)!)
    const far = (p: string, q: string) => Math.hypot(at(p).x - at(q).x, at(p).y - at(q).y)
    expect(far('A2', 'A3')).toBeLessThan(far('A2', 'B2'))
    expect(far('B2', 'B3')).toBeLessThan(far('A3', 'B3'))
  })

  test('lays the same Scene out the same way, wider than tall', async () => {
    const scene = network(
      ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      [
        ['A', 'B'],
        ['B', 'C'],
        ['C', 'D'],
        ['D', 'E'],
        ['E', 'F'],
        ['F', 'G'],
        ['G', 'H'],
      ],
    )
    const first = (await placed(scene)).placement
    const second = (await placed(scene)).placement
    expect([...second.boxes]).toEqual([...first.boxes])
    expect([...second.routes]).toEqual([...first.routes])
    expect(first.bounds.width).toBeGreaterThan(first.bounds.height)
  })

  test('routes every line between its two boxes, a loop out of its box and back', async () => {
    const scene = network(
      ['A', 'B', 'C'],
      [
        ['A', 'B'],
        ['B', 'C'],
        ['A', 'A'],
      ],
    )
    const { arrangement, placement } = await placed(scene)
    expect(placement.routes.size).toBe(arrangement.trunks.length)
    for (const trunk of arrangement.trunks) {
      const route = placement.routes.get(trunk.id)!
      const from = placement.boxes.get(trunk.from)!
      const to = placement.boxes.get(trunk.to)!
      const on = (rect: Rect, point: { x: number; y: number }) =>
        point.x >= rect.x - 1 &&
        point.x <= rect.x + rect.width + 1 &&
        point.y >= rect.y - 1 &&
        point.y <= rect.y + rect.height + 1
      expect(on(from, route[0]!)).toBe(true)
      expect(on(to, route.at(-1)!)).toBe(true)
    }
  })

  test('a card read whole stands where its compact one stood', async () => {
    const scene = network(
      ['A', 'B', 'C', 'D', 'E'],
      [
        ['A', 'B'],
        ['A', 'C'],
        ['A', 'D'],
        ['D', 'E'],
      ],
    )
    const compact = (await placed(scene, 'compact')).placement
    const whole = (await placed(scene, 'full')).placement
    expectApart(whole, 48)
    for (const [id, rect] of compact.boxes) {
      const at = whole.boxes.get(id)!
      expect(Math.hypot(centre(at).x - centre(rect).x, centre(at).y - centre(rect).y)).toBeLessThan(
        60,
      )
    }
  })
})

describe('a Schema that reaches other Domains', () => {
  test('stands each Domain in a frame of its own, none within reach of another', async () => {
    const { arrangement, placement } = await placed(projectStructure(homeBundle(), {}))
    expect(isNetwork(arrangement)).toBe(true)
    const frames = [...placement.areas!]
    expect(frames.map(([id]) => id)).toEqual(arrangement.areas!.map((area) => area.id))
    for (const [index, [, a]] of frames.entries())
      for (const [, b] of frames.slice(index + 1)) expect(overlaps(a, b, AREA_GAP - 1)).toBe(false)
    // every box in its own Domain's frame
    for (const area of arrangement.areas!) {
      const frame = placement.areas!.get(area.id)!
      for (const member of area.members) {
        const rect = placement.boxes.get(member)!
        expect(rect.x).toBeGreaterThanOrEqual(frame.x)
        expect(rect.y).toBeGreaterThanOrEqual(frame.y)
        expect(rect.x + rect.width).toBeLessThanOrEqual(frame.x + frame.width)
        expect(rect.y + rect.height).toBeLessThanOrEqual(frame.y + frame.height)
      }
    }
    expectApart(placement, 18)
  })

  test('a Domain only reached is one column or row, beside the Domain that reaches it', async () => {
    // Tickets reach three Classes of a Domain whose Schema is not at hand
    const bundle = domainBundle(HOME, 'home-id', {
      Ticket: nodeClass('Ticket'),
      Queue: nodeClass('Queue'),
      in_queue: edgeClass('in_queue', [end('ticket', HOME, 'Ticket'), end('queue', HOME, 'Queue')]),
      raised_by: edgeClass('raised_by', [
        end('ticket', HOME, 'Ticket'),
        end('by', 'people.example.dev', 'Person'),
      ]),
      owned_by: edgeClass('owned_by', [
        end('queue', HOME, 'Queue'),
        end('team', 'people.example.dev', 'Team'),
      ]),
      watched_by: edgeClass('watched_by', [
        end('ticket', HOME, 'Ticket'),
        end('by', 'people.example.dev', 'Guest'),
      ]),
    })
    const { arrangement, placement } = await placed(projectStructure(bundle, {}))
    const reached = arrangement.areas!.find((area) => area.area.reached)!
    const rects = reached.members.map((member) => placement.boxes.get(member)!)
    expect(rects).toHaveLength(3)
    const column = new Set(rects.map((rect) => rect.x)).size === 1
    const row = new Set(rects.map((rect) => rect.y)).size === 1
    expect(column || row).toBe(true)
    // one gap from the frame of the Domain that reaches it, on one of its sides
    const home = placement.areas!.get(arrangement.areas![0]!.id)!
    const frame = placement.areas!.get(reached.id)!
    const gapX = Math.max(frame.x - (home.x + home.width), home.x - (frame.x + frame.width))
    const gapY = Math.max(frame.y - (home.y + home.height), home.y - (frame.y + frame.height))
    expect(Math.max(gapX, gapY)).toBeGreaterThanOrEqual(AREA_GAP - 1)
    expect(Math.max(gapX, gapY)).toBeLessThanOrEqual(AREA_GAP + 16)
  })

  test('Domains drawn whole stand beside one another too', async () => {
    const scene = composeStructure(homeBundle(), {}, whole(peerBundle(), thirdBundle()))
    const { arrangement, placement } = await placed(scene)
    const frames = [...placement.areas!.values()]
    expect(frames).toHaveLength(arrangement.areas!.length)
    for (const [index, a] of frames.entries())
      for (const b of frames.slice(index + 1)) expect(overlaps(a, b, AREA_GAP - 1)).toBe(false)
    expect(placement.routes.size).toBe(arrangement.trunks.length + arrangement.fans.length)
    // a module stands whole inside its Domain's frame, its Classes inside it
    for (const region of arrangement.regions) {
      const frame = placement.regions.get(region.id)!
      const area = arrangement.areas!.find((candidate) =>
        region.members.every((member) => candidate.members.includes(member)),
      )!
      const within = placement.areas!.get(area.id)!
      expect(frame.x).toBeGreaterThanOrEqual(within.x)
      expect(frame.y).toBeGreaterThanOrEqual(within.y)
      expect(frame.x + frame.width).toBeLessThanOrEqual(within.x + within.width)
      expect(frame.y + frame.height).toBeLessThanOrEqual(within.y + within.height)
      for (const member of region.members) {
        const rect = placement.boxes.get(member)!
        expect(rect.x).toBeGreaterThanOrEqual(frame.x)
        expect(rect.y).toBeGreaterThanOrEqual(frame.y)
        expect(rect.x + rect.width).toBeLessThanOrEqual(frame.x + frame.width)
        expect(rect.y + rect.height).toBeLessThanOrEqual(frame.y + frame.height)
      }
    }
  })
})

describe('moving boxes apart', () => {
  const rect = (x: number, y: number): Rect => ({ x, y, width: 100, height: 40 })

  test('two that overlap part along the way they overlap least, half each', () => {
    const rects = new Map([
      ['a', rect(0, 0)],
      ['b', rect(90, 0)],
    ])
    apart(rects, 20)
    expect(rects.get('a')!.x).toBe(-15)
    expect(rects.get('b')!.x).toBe(105)
    expect(rects.get('a')!.y).toBe(0)
  })

  test('boxes with room between them are left where they stand', () => {
    const rects = new Map([
      ['a', rect(0, 0)],
      ['b', rect(200, 0)],
      ['c', rect(0, 100)],
    ])
    apart(rects, 20)
    expect([...rects.values()]).toEqual([rect(0, 0), rect(200, 0), rect(0, 100)])
  })

  test('a crowd on one spot ends with none over another', () => {
    const rects = new Map(Array.from({ length: 12 }, (_, index) => [`box${index}`, rect(0, 0)]))
    apart(rects, 20)
    const all = [...rects.values()]
    for (const [index, a] of all.entries())
      for (const b of all.slice(index + 1)) expect(overlaps(a, b, 19)).toBe(false)
  })
})
