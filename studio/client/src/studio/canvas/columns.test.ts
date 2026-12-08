import { describe, expect, test } from 'bun:test'

import type { Scene, SceneLink, SceneNode } from '../scene/types'

import { arrange, defaultCollapsed } from '../scene/arrange'
import { bundledElk } from './__tests__/bundled-elk'
import { overlaps } from './geometry'
import { lineLabelSizes } from './labels'
import { estimateText, REGION_TOP } from './metrics'
import { placeArrangement } from './place'

/**
 * A Scene of columns, as Behavior draws one: three functions, and the Classes they change, two of
 * this Domain and two of another, framed as that Domain's. Each function reaches one Class, so
 * left alone each Class would stand across from its function and the other Domain's two be parted
 * by one of this Domain's.
 */
function columns(): Scene {
  const card = (id: string, column: number, group?: string): SceneNode => ({
    id,
    kind: 'class',
    shape: 'card',
    label: id,
    column,
    ...(group ? { group } : {}),
  })
  const FRAME = 'domain.other.example.dev.classes'
  const nodes = [
    card('first', 0),
    card('second', 0),
    card('third', 0),
    card('Away', 1, FRAME),
    card('Home', 1),
    card('Abroad', 1, FRAME),
    card('Here', 1),
  ]
  const link = (from: string, to: string): SceneLink => ({
    id: `${from}>${to}`,
    kind: 'change',
    label: 'changes',
    from: { nodes: [from] },
    to: { nodes: [to] },
    directed: true,
  })
  return {
    key: 'columns',
    nodes,
    links: [
      link('first', 'Away'),
      link('second', 'Home'),
      link('third', 'Abroad'),
      link('third', 'Here'),
    ],
    groups: [
      {
        id: FRAME,
        label: 'Other',
        domain: { origin: 'other.example.dev' },
        framed: true,
        caption: 'Domain',
      },
    ],
    folded: [],
    flow: 'across',
    lines: 'ribbons',
    bands: [
      { column: 0, label: 'Functions' },
      { column: 1, label: 'Graph' },
    ],
  }
}

describe('a column that holds another Domain’s frame', () => {
  test('keeps the frame whole, its header clear, nothing of this Domain inside it', async () => {
    const scene = columns()
    const arrangement = arrange(scene, { collapsed: defaultCollapsed(scene) })
    const placement = await placeArrangement(
      arrangement,
      'compact',
      estimateText,
      bundledElk(),
      lineLabelSizes(scene, arrangement, estimateText),
    )
    const frame = placement.regions.get('domain.other.example.dev.classes')!
    expect(frame).toBeDefined()
    const box = (id: string) => placement.boxes.get(`node.${id}`) ?? placement.boxes.get(id)!
    for (const id of ['Away', 'Abroad']) {
      const rect = box(id)
      expect(rect.y).toBeGreaterThanOrEqual(frame.y + REGION_TOP)
      expect(rect.y + rect.height).toBeLessThanOrEqual(frame.y + frame.height)
    }
    for (const id of ['Home', 'Here']) expect(overlaps(box(id), frame, 0)).toBe(false)
  })
})
