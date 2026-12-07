import type { StudioDataset, StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { datasetModel } from '../data/model'
import { projectConstants } from '../lenses/constants'
import { bundle, classRef, edgeClass, nodeClass } from './__tests__/fixture'
import { constantOfPath } from './constant-ids'
import { constantReferences, constantsOf, constantsOfClass, linksOfConstant } from './constants'

const HOME = 'local.example.dev'
const Team = classRef(HOME, 'Team')
const Bot = classRef(HOME, 'Bot')
const memberOf = classRef(HOME, 'memberOf')
const key = (cls: string, property: string) => `${HOME}:class.${cls}.property.${property}`
const core = (name: string) => ({ origin: HOME, kind: 'core' as const, name })

function desk(): StudioSchemaBundle {
  const value = bundle({
    Bot: nodeClass('Bot', { properties: { name: { type: 'string' } } }),
    Team: nodeClass('Team', {
      properties: { name: { type: 'string' }, seats: { type: 'number' } },
    }),
    memberOf: edgeClass('memberOf', [
      { name: 'member', types: ['Bot'], refs: [Bot], cardinality: { min: 0, max: null } },
      { name: 'team', types: ['Team'], refs: [Team], cardinality: { min: 0, max: null } },
    ]),
  })
  value.ir!.core = {
    nodes: {
      platform: {
        ref: core('platform'),
        class: Team,
        properties: { [key('Team', 'name')]: 'Platform', [key('Team', 'seats')]: 4 },
      },
      'ops-bot': { ref: core('ops-bot'), class: Bot, properties: { [key('Bot', 'name')]: 'Ops' } },
      blank: { ref: core('blank'), class: Team, properties: {} },
    },
    edges: [
      { class: memberOf, source: core('ops-bot'), target: core('platform'), properties: {} },
      { class: memberOf, source: core('ops-bot'), target: { kind: 'domain' }, properties: {} },
    ],
  }
  return value
}

describe('a Domain’s constants', () => {
  test('are read by their Class’s place in the Schema, each by its name, with the Edges it ships', () => {
    const read = constantsOf(desk())
    expect(read.constants.map((each) => [each.id, each.label, each.classTarget])).toEqual([
      ['constant.ops-bot', 'Ops', 'class.Bot'],
      ['constant.platform', 'Platform', 'class.Team'],
      // without a name, its slug
      ['constant.blank', 'blank', 'class.Team'],
    ])
    expect(constantsOfClass(desk(), 'class.Team').map((each) => each.slug)).toEqual([
      'platform',
      'blank',
    ])
    expect(read.links.map((link) => [link.name, link.from, link.to])).toEqual([
      [
        'memberOf',
        { kind: 'constant', id: 'constant.ops-bot' },
        { kind: 'constant', id: 'constant.platform' },
      ],
      ['memberOf', { kind: 'constant', id: 'constant.ops-bot' }, { kind: 'other', label: 'Local' }],
    ])
    const platform = linksOfConstant(desk(), 'constant.platform')
    expect(platform.map(({ outgoing, other }) => [outgoing, other])).toEqual([
      [false, { kind: 'constant', id: 'constant.ops-bot' }],
    ])
  })

  test('a Core Node’s path names one of them when it is the Domain’s own', () => {
    expect(constantOfPath(`${HOME}:core.platform`, HOME)).toEqual({
      origin: HOME,
      slug: 'platform',
      id: 'constant.platform',
    })
    expect(constantOfPath('kernel.astrale.ai:core.root', HOME)).toEqual({
      origin: 'kernel.astrale.ai',
      slug: 'root',
    })
    for (const path of ['', ':core.x', `${HOME}:core.`, `${HOME}:class.Team`])
      expect(constantOfPath(path, HOME)).toBeUndefined()
  })
})

describe('an instance’s Nodes', () => {
  const node = (path: string, className: string, data: Record<string, unknown>) => ({
    path,
    className,
    data,
  })

  test('hold a constant where exactly one of its Class holds every value it ships', () => {
    const nodes = [
      node('n0', 'Team', { [key('Team', 'seats')]: 4, [key('Team', 'name')]: 'Platform', x: 1 }),
      node('n1', 'Team', { [key('Team', 'name')]: 'Support', [key('Team', 'seats')]: 2 }),
      // a value written by its bare name
      node('n2', 'Bot', { name: 'Ops' }),
    ]
    expect(constantReferences(desk(), nodes)).toEqual({
      [`${HOME}:core.platform`]: 'n0',
      [`${HOME}:core.ops-bot`]: 'n2',
    })
  })

  test('hold none where two Nodes match, a value differs, or the constant ships no value', () => {
    const twice = [
      node('n0', 'Team', { [key('Team', 'name')]: 'Platform', [key('Team', 'seats')]: 4 }),
      node('n1', `${HOME}:class.Team`, { name: 'Platform', seats: 4 }),
      node('n2', 'Bot', { name: 'Ops 2' }),
    ]
    expect(constantReferences(desk(), twice)).toEqual({})
    // `blank` ships nothing: the one Team read is not taken for it
    expect(constantReferences(desk(), [node('n3', 'Team', {})])).toEqual({})
  })
})

test('a dataset’s references mark the Nodes it holds as constants', () => {
  const dataset: StudioDataset = {
    status: 'ready',
    path: './tests/datasets/desk.ts',
    id: 'desk',
    origin: HOME,
    revision: 'r1',
    schemaMatch: true,
    references: { [`${HOME}:core.platform`]: 'reference-0', 'kernel.astrale.ai:core.root': 'root' },
    nodes: [
      { path: 'reference-0', className: 'Team', data: { name: 'Platform' } },
      { path: 'root', className: 'Team', data: {} },
      { path: 'other', className: 'Team', data: {} },
    ],
    edges: [],
    variables: {},
  }
  const model = datasetModel(dataset, desk())
  expect(model.nodes.get('reference-0')?.constant).toEqual({
    origin: HOME,
    slug: 'platform',
    id: 'constant.platform',
  })
  expect(model.nodes.get('root')?.constant).toEqual({ origin: 'kernel.astrale.ai', slug: 'root' })
  expect(model.nodes.get('other')?.constant).toBeUndefined()
})

test('the constants lens draws each constant as a pill of data beside its Class', () => {
  const scene = projectConstants(desk())
  expect(scene.nodes.map((node) => [node.id, node.shape, node.column, node.datum])).toEqual([
    ['class.Bot', 'card', 0, undefined],
    ['class.Team', 'card', 0, undefined],
    ['constant.ops-bot', 'pill', 1, true],
    ['constant.platform', 'pill', 2, true],
    ['constant.blank', 'pill', 1, true],
  ])
  expect(scene.nodes.find((node) => node.id === 'class.Team')?.counts).toEqual([
    { label: 'constants', value: 2, glyph: 'constant', tone: 'core' },
  ])
  const links = scene.links.map((link) => [link.id, link.label, link.dashed === true])
  expect(links).toContainEqual(['of:constant.platform', '', true])
  // the Edge to the Domain itself is not drawn: only those between constants
  expect(links.filter(([id]) => String(id).startsWith('constant-link.'))).toEqual([
    ['constant-link.0', 'memberOf', false],
  ])
  expect(scene.index?.entries.map((entry) => [entry.id, entry.group])).toEqual([
    ['constant.ops-bot', 'class.Bot'],
    ['constant.platform', 'class.Team'],
    ['constant.blank', 'class.Team'],
  ])
})
