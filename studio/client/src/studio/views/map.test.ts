import type { ViewPages } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { goesId, pageId } from '../lenses/pages'
import { DESK, domain, page, read, to } from './__tests__/desk'
import { projectViews } from './map'

const sceneOf = (input: ReturnType<typeof domain>) =>
  projectViews(input.bundle, undefined, undefined, input.anatomy)

describe('one View of many routes', () => {
  const scene = sceneOf(domain({ desk: read(DESK) }, { entrypoint: 'desk' }))
  const node = (path: string) => scene.nodes.find((each) => each.id === pageId('desk', path))!

  test('its screens are cards in its frame, those whose routes nest together in one section', () => {
    expect(scene.groups.map((group) => [group.id, group.label, group.caption])).toEqual([
      ['view.desk', 'Desk', '/desk'],
      ['section.desk:/tickets', 'Tickets', '/tickets'],
    ])
    expect(
      scene.nodes.map((each) => [each.kind, each.label, each.sublabel ?? each.hint, each.group]),
    ).toEqual([
      ['frame', 'Frame', 'On every screen', 'view.desk'],
      ['page', 'Home', undefined, 'view.desk'],
      ['page', 'Billing', '/billing', 'view.desk'],
      ['page', 'Tickets', '/tickets', 'section.desk:/tickets'],
      // a path's parameters read as words
      ['page', 'Ticket', '/tickets/id', 'section.desk:/tickets'],
      ['away', 'Link target unknown', expect.any(String), 'section.desk:/tickets'],
      ['page', 'New ticket', '/tickets/new', 'section.desk:/tickets'],
      ['page', 'Archive', '/archive', 'view.desk'],
    ])
  })

  test('the screen it opens on wears a house; each card says what it is for, by verb', () => {
    expect(scene.nodes.filter((each) => each.emblem).map((each) => each.label)).toEqual(['Home'])
    expect(node('/tickets/$id').tallies?.map((tally) => [tally.label, tally.tone])).toEqual([
      ['shows 1', 'read'],
      ['updates 1', 'update'],
      ['calls 2', 'call'],
    ])
    // each says what it counts on hover
    expect(node('/tickets/$id').tallies?.map((tally) => tally.title)).toEqual([
      'Shows Ticket',
      'Updates Ticket',
      'Calls Summarize, Ticket · escalate',
    ])
    expect(node('/tickets/new').tallies?.map((tally) => tally.label)).toEqual(['creates 1'])
    expect(node('/billing').badges?.map((badge) => badge.label)).toEqual(['Payments'])
    // what the reading cannot tell is one short label, every reason on hover
    expect(node('/tickets/$id').badges).toEqual([
      {
        label: 'Changes · unknown',
        tone: 'muted',
        outline: true,
        title:
          'Writes through a helper the reading cannot follow.\nStudio has no reading of this mutation’s build.',
      },
    ])
  })

  test('each link the code writes is one arrow, named by the words that say more than its target', () => {
    const drawn = scene.links.filter((each) => each.opens === undefined)
    expect(drawn.every((each) => each.kind === 'goes' && each.directed)).toBe(true)
    expect(
      drawn.map((each) => [
        each.name,
        each.label,
        each.tone,
        each.dashed ?? false,
        each.ambient ?? false,
      ]),
    ).toEqual([
      // a frame's links leave every screen it wraps: faint until lit
      ['Frame → Tickets', '', 'muted', true, true],
      ['Frame → Home', '', 'muted', true, true],
      ['Home → Billing', '', 'view', false, false],
      ['Home → Tickets', 'Open tickets', 'view', false, false],
      ['Tickets → Ticket', '', 'view', false, false],
      ['Tickets → New ticket', 'New', 'view', false, false],
      ['Ticket → Tickets', 'Back', 'view', false, false],
      ['New ticket → Ticket', '', 'view', false, false],
    ])
    expect(drawn[3]!.id).toBe(goesId(pageId('desk', '/'), pageId('desk', '/tickets')))
  })

  test('the links the reading cannot follow lead to one dashed pill, why on hover', () => {
    const away = scene.nodes.find((each) => each.kind === 'away')!
    expect(away).toMatchObject({
      id: 'away.page.desk:/tickets/$id',
      shape: 'pill',
      absent: true,
      hint: 'Where the link leads is computed in code.\nThe link leads to /help, which is none of the screens Studio read.',
    })
    expect(scene.links.find((each) => each.opens === away.id)).toMatchObject({
      id: goesId(pageId('desk', '/tickets/$id'), away.id),
      label: '2 links',
      tone: 'muted',
      dashed: true,
    })
  })

  test('a frame that links nowhere and uses nothing is not drawn; one round some screens says how many', () => {
    const framed: ViewPages = {
      ...DESK,
      pages: [
        ...DESK.pages,
        page('', { id: 'layout:billing', layout: true, frames: ['/billing'] }),
        page('', {
          id: 'layout:tickets',
          layout: true,
          name: 'TicketsMenu',
          frames: ['/tickets', '/tickets/new', '/tickets/$id'],
          links: [to('/tickets/new', 'Raise one')],
        }),
      ],
    }
    const frames = sceneOf(domain({ desk: read(framed) })).nodes.filter(
      (each) => each.kind === 'frame',
    )
    expect(frames.map((each) => [each.label, each.hint])).toEqual([
      ['Frame', 'On every screen'],
      ['Tickets menu', 'On 3 screens'],
    ])
  })
})

describe('several Views, or none', () => {
  const ONE: ViewPages = { router: 'none', gaps: [], pages: [page('/')] }

  test('each View is its own frame; its sections say whose they are; a one-page View lists its uses', () => {
    const scene = sceneOf(
      domain({
        desk: read(DESK),
        wall: read(ONE, { reads: [{ class: 'Ticket', definitions: [], sites: [] }] }),
      }),
    )
    expect(scene.groups.map((group) => [group.id, group.caption])).toEqual([
      ['view.desk', '/desk'],
      ['section.desk:/tickets', '/tickets · Desk'],
      ['view.wall', '/wall'],
    ])
    const wall = scene.nodes.find((each) => each.group === 'view.wall')!
    expect([wall.label, wall.emblem, wall.rowsAlways, wall.rows?.map((row) => row.label)]).toEqual([
      'Wall',
      undefined,
      true,
      ['Ticket'],
    ])
  })

  test('a View whose screens are not read is one card; a Domain with no View says so', () => {
    const ghost = sceneOf(domain({ ghost: { status: 'none', reason: 'No code serves it.' } }))
    expect(ghost.nodes.map((each) => [each.id, each.kind, each.subtitle])).toEqual([
      ['view.ghost', 'view', 'No code serves it.'],
    ])
    // what the reading cannot tell is a mark, why on hover, never said twice
    const live = domain({ desk: undefined })
    live.bundle.installed = { instance: 'demo' }
    const unread = sceneOf(live).nodes[0]!
    expect([unread.subtitle, unread.badges]).toEqual([
      undefined,
      [
        {
          label: 'Uses · unknown',
          tone: 'muted',
          outline: true,
          title: 'This deployment doesn’t publish its Views’ code.',
        },
      ],
    ])
    expect([ghost.groups, ghost.links, ghost.empty]).toEqual([[], [], undefined])
    expect(sceneOf(domain({})).empty).toBe(
      'This Domain declares no View: nothing here is shown to people.',
    )
  })
})
