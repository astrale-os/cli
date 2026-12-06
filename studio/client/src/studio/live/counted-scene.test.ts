import { describe, expect, test } from 'bun:test'

import { deskBundle, deskDataset } from '../data/__tests__/desk'
import { datasetModel } from '../data/model'
import { countedScene } from './counted-scene'

const bundle = deskBundle()
const model = datasetModel(deskDataset(), bundle)
/** The desk dataset counted as a holder counts it: Nodes per Class, Edges per relationship. */
const tally = (without?: string) => ({
  origin: model.origin,
  classes: model.classes
    .filter((cls) => cls.name !== without)
    .map((cls) => ({
      target: cls.target,
      origin: cls.origin,
      name: cls.name,
      nodes: cls.nodes.length,
    })),
})
const RELATIONS = new Map([
  ['class.desk_holds_ticket', { edges: 5 }],
  ['class.ticket_carries_label', { edges: 0 }],
])
const NONE = { missing: new Set<string>(), denied: new Set<string>() }

describe('the Schema counted, on the map', () => {
  const scene = countedScene(bundle, tally(), RELATIONS, 'desk', 'The dataset', NONE)
  const node = (id: string) => scene.nodes.find((one) => one.id === id)!
  const link = (id: string) => scene.links.find((one) => one.id === id)!

  test('every Class says how many Nodes it holds, once, and none is drawn Node by Node', () => {
    expect(scene.nodes.map((one) => one.kind).every((kind) => kind !== 'node')).toBe(true)
    // the count is the card head's: no badge says it again
    expect(node('class.Ticket').counts).toEqual([{ label: 'Nodes', value: 5 }])
    expect(node('class.Ticket').badges).toEqual([])
    expect(node('class.Ticket').rows).toBeUndefined()
  })

  test('every relationship says its Edges, and one with none is dashed', () => {
    const holds = link('class.desk_holds_ticket')
    expect(holds.label).toBe('desk_holds_ticket · 5')
    expect(holds.name).toBe('desk_holds_ticket')
    expect(link('class.ticket_carries_label').dashed).toBe(true)
  })

  test('a Class holding no Node stands quiet', () => {
    const emptied = countedScene(bundle, tally('Label'), RELATIONS, 'desk', 'The dataset', NONE)
    const label = emptied.nodes.find((one) => one.id === 'class.Label')!
    expect(label.absent).toBe(true)
    expect(label.badges?.[0]?.label).toBe('no Node')
    expect(label.counts).toEqual([])
  })

  test('a Class or relationship the reader may not read says so, and never that it holds nothing', () => {
    const denied = {
      missing: new Set<string>(),
      denied: new Set(['class.Label', 'class.ticket_carries_label']),
    }
    const read = countedScene(bundle, tally('Label'), new Map(), 'desk', 'The instance', denied)
    const label = read.nodes.find((one) => one.id === 'class.Label')!
    expect(label.absent).toBe(true)
    expect(label.counts).toEqual([])
    expect(label.badges).toEqual([{ label: 'No access', tone: 'muted' }])
    const carries = read.links.find((one) => one.id === 'class.ticket_carries_label')!
    expect(carries.dashed).toBe(true)
    expect(carries.label).not.toContain('·')
  })
})
