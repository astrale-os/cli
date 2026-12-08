import type { StudioDataset, StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import type { Scene } from '../scene/types'

import { bundledElk } from '../canvas/__tests__/bundled-elk'
import { atRest, nameDrawn, namedOnFocus } from '../canvas/emphasis'
import { lineLabelSizes } from '../canvas/labels'
import { boxModels } from '../canvas/layout'
import { CARD, countFigure, estimateText, FAR_ZOOM } from '../canvas/metrics'
import { placeArrangement } from '../canvas/place'
import { datasetModel } from '../data/model'
import { indexRows } from '../index-rail/model'
import { CONSTANTS_PAGE, pageOfConstant, withConstants } from '../lenses/constants'
import { projectStructure } from '../lenses/structure'
import { arrange, arrangementKey, defaultCollapsed, shutUnlessOpened } from '../scene/arrange'
import { openedBy } from '../scene/focus'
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

describe('a Domain’s constants on its Structure', () => {
  const MODULE = 'module.~constants'
  const TEAMS = `${MODULE}/class.Team`
  const BOTS = `${MODULE}/class.Bot`
  const drawn = (value: StudioSchemaBundle) => withConstants(projectStructure(value, {}), value)
  const folded = (scene: Scene, opened: Iterable<string> = []) =>
    shutUnlessOpened(scene, defaultCollapsed(scene), new Set(opened))
  /** A desk of eleven Teams: more than a page holds. */
  function crowded(): StudioSchemaBundle {
    const value = desk()
    for (let index = 0; index < 9; index += 1)
      value.ir!.core!.nodes[`team-${index}`] = {
        ref: core(`team-${index}`),
        class: Team,
        properties: { [key('Team', 'name')]: `Team ${index}` },
      }
    return value
  }

  test('stand in one Constants module, a group of each Class’s folded to its plural and count', () => {
    const scene = drawn(desk())
    const groups = scene.groups.filter((group) => group.id.startsWith(MODULE))
    // a group is named in the plural, never as its Class is; it reads as data, not as a Class
    expect(
      groups.map((group) => [group.id, group.label, group.within, group.shut, group.datum]),
    ).toEqual([
      [MODULE, 'Constants', undefined, undefined, undefined],
      [BOTS, 'Bots', MODULE, true, true],
      [TEAMS, 'Teams', MODULE, true, true],
    ])
    expect(groups.map((group) => group.counts?.[0]?.value)).toEqual([3, 1, 2])
    const platform = scene.nodes.find((node) => node.id === 'constant.platform')
    expect(platform).toMatchObject({ group: TEAMS, datum: true, shape: 'card' })

    // folded at rest: one box a group, in the module's frame; no constant drawn on its own
    const arrangement = arrange(scene, { collapsed: folded(scene) })
    const boxes = arrangement.boxes.filter((box) => box.id.startsWith(MODULE))
    expect(boxes.map((box) => [box.id, box.kind === 'group' && box.open === true])).toEqual([
      [BOTS, false],
      [TEAMS, false],
    ])
    expect(arrangement.boxes.some((box) => box.id.startsWith('constant.'))).toBe(false)
    expect(arrangement.regions.find((region) => region.id === MODULE)?.members).toEqual([
      BOTS,
      TEAMS,
    ])

    // each group an instance of its Class; between constants, only what the Domain ships
    // across Classes, drawn once both are open, and never an Edge to the Domain itself
    const links = scene.links.filter((link) => !link.id.startsWith('class.'))
    expect(links.map((link) => [link.id, link.kind, link.to.nodes, link.whenOpen])).toEqual([
      [`instance:${BOTS}`, 'instance of', ['class.Bot'], undefined],
      [`instance:${TEAMS}`, 'instance of', ['class.Team'], undefined],
      ['constant-link.0', 'constant link', ['constant.platform'], true],
    ])
    expect(scene.links.find((link) => link.id === `instance:${TEAMS}`)?.from.nodes).toEqual([
      'constant.platform',
      'constant.blank',
    ])
  })

  test('stand side by side in their module, the Edges between them drawn once both are open', async () => {
    const scene = drawn(desk())
    const arrangement = arrange(scene, { collapsed: folded(scene) })
    expect(arrangement.linkPlace.has('constant-link.0')).toBe(false)
    const open = arrange(scene, { collapsed: folded(scene, [BOTS, TEAMS]) })
    expect(open.linkPlace.has('constant-link.0')).toBe(true)
    expect(
      arrange(scene, { collapsed: folded(scene, [TEAMS]) }).linkPlace.has('constant-link.0'),
    ).toBe(false)

    const placement = await placeArrangement(
      arrangement,
      'compact',
      estimateText,
      bundledElk(),
      lineLabelSizes(scene, arrangement, estimateText),
    )
    const [bots, teams] = [BOTS, TEAMS].map((id) => placement.boxes.get(id)!)
    expect(bots!.y).toBe(teams!.y)
    expect(bots!.x).toBeLessThan(teams!.x)
  })

  test('the Index lists them as the canvas draws them: each Class’s group under Constants', () => {
    const scene = drawn(desk())
    const listed = (opened: string[] = []) =>
      indexRows(scene, folded(scene, opened))
        .filter((row) => row.id.startsWith(MODULE) || row.id.startsWith('constant.'))
        .map((row) => [
          row.id,
          row.type,
          row.type === 'group' ? row.within : row.type === 'item' ? row.nested : undefined,
        ])
    expect(listed()).toEqual([
      [MODULE, 'group', undefined],
      [BOTS, 'group', MODULE],
      [TEAMS, 'group', MODULE],
    ])
    expect(listed([TEAMS])).toEqual([
      [MODULE, 'group', undefined],
      [BOTS, 'group', MODULE],
      [TEAMS, 'group', MODULE],
      ['constant.platform', 'item', true],
      ['constant.blank', 'item', true],
    ])
    const module = indexRows(scene, new Set([MODULE])).filter((row) => row.id.startsWith(MODULE))
    expect(module).toMatchObject([{ id: MODULE, count: 3, collapsed: true }])
  })

  test('a Domain that ships none is drawn as it was', () => {
    const value = desk()
    value.ir!.core = { nodes: {}, edges: [] }
    const scene = projectStructure(value, {})
    expect(withConstants(scene, value)).toBe(scene)
  })

  test('a group opens by the reader’s hand, or to show a constant selected, never for its Class', () => {
    const scene = drawn(desk())
    // a module collapsed before keeps its groups folded all the same
    expect([...shutUnlessOpened(scene, new Set([TEAMS]), new Set())].sort()).toEqual([BOTS, TEAMS])
    expect(folded(scene, [TEAMS]).has(TEAMS)).toBe(false)
    expect(openedBy(scene, 'constant.platform')).toEqual(new Set([TEAMS, MODULE]))
    expect(openedBy(scene, 'class.Team').has(TEAMS)).toBe(false)
  })

  test('its groups stand as one row of decks, each name read at one size, never fit to its card', () => {
    const scene = drawn(desk())
    const decks = (opened: string[] = []) => {
      const models = boxModels(
        arrange(scene, { collapsed: folded(scene, opened) }),
        'compact',
        estimateText,
      )
      return [BOTS, TEAMS].map((id) => models.get(id)!)
    }
    const [bots, teams] = decks()
    expect(bots!.width).toBe(teams!.width)
    // every deck holds its name and count at the largest reading scale, so none is drawn smaller
    for (const deck of [bots!, teams!]) {
      const count =
        CARD.countGap +
        CARD.countIcon +
        3 +
        estimateText(countFigure(deck.counts[0]!.value), 'count')
      const header =
        CARD.padX * 2 + CARD.icon + CARD.gap + estimateText(deck.title, 'title') + count
      expect(header * FAR_ZOOM).toBeLessThanOrEqual(deck.width - CARD.border * 2)
    }
    // opening one moves no other
    const [shut, open] = decks([TEAMS])
    expect(shut!.width).toBe(bots!.width)
    expect(open!.width).toBeGreaterThanOrEqual(teams!.width)
  })

  test('open, a group reads its constants a page at a time', () => {
    const scene = drawn(crowded())
    const collapsed = folded(scene, [TEAMS])
    const box = (pages: Map<string, number>) =>
      boxModels(arrange(scene, { collapsed, pages }), 'compact', estimateText).get(TEAMS)!
    const first = box(new Map())
    expect(first.pager).toEqual({ page: 0, pages: 2, first: 1, last: 8, total: 11 })
    expect(first.rows.map((row) => row.label)).toHaveLength(CONSTANTS_PAGE)
    const second = box(new Map([[TEAMS, 1]]))
    expect(second.pager).toMatchObject({ page: 1, first: 9, last: 11 })
    expect(second.rows.map((row) => row.label)).toEqual(['Team 6', 'Team 7', 'Team 8'])
    // a page turned keeps the box as it stood
    expect([second.width, second.height]).toEqual([first.width, first.height])
    // past the last, the last
    expect(box(new Map([[TEAMS, 5]])).pager?.page).toBe(1)
    expect(arrangementKey(scene, collapsed, new Map([[TEAMS, 1]]))).not.toBe(
      arrangementKey(scene, collapsed),
    )
    // a constant selected is found on the page that holds it
    expect(pageOfConstant(scene, 'constant.team-8')).toEqual({ group: TEAMS, page: 1 })
    expect(pageOfConstant(scene, 'constant.platform')).toEqual({ group: TEAMS, page: 0 })
    expect(pageOfConstant(scene, 'class.Team')).toBeUndefined()
  })

  test('an instance line says its name only once lit or under the pointer', () => {
    const scene = drawn(desk())
    const arrangement = arrange(scene, { collapsed: folded(scene) })
    const quiet = namedOnFocus(scene, arrangement)
    const rest = atRest(new Set(), true, quiet)
    const line = arrangement.trunks.find((trunk) => trunk.links.includes(`instance:${TEAMS}`))
    const id = line?.id ?? `instance:${TEAMS}`
    expect(nameDrawn(id, rest)).toBe(false)
    expect(nameDrawn(id, { ...rest, pointed: new Set([id]) })).toBe(true)
    expect(nameDrawn('constant-link.0', rest)).toBe(true)
  })
})
