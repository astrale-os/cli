import { describe, expect, test } from 'bun:test'

import type { IndexRow } from './model'

import {
  HOME,
  homeBundle,
  PEER,
  peerBundle,
  peerClass,
  SHELL,
  shellClass,
  whole,
} from '../lenses/__tests__/several-domains'
import { composeStructure, NO_COMPOSITION, projectStructure } from '../lenses/structure'
import { indexRows } from './model'

const composed = () => composeStructure(homeBundle(), {}, whole(peerBundle()))

/** Each area's id, and the ids of the rows listed under it, up to the next area. */
function byArea(rows: readonly IndexRow[]) {
  const listed: [string, string[]][] = []
  for (const row of rows)
    if (row.type === 'area') listed.push([row.id, []])
    else listed.at(-1)?.[1].push(row.id)
  return listed
}

describe('the Index of a canvas of one Domain', () => {
  test('lists the Domain first, its modules and Classes under it, then each Domain it reaches', () => {
    const rows = indexRows(projectStructure(homeBundle(), {}), new Set())
    expect(rows.filter((row) => row.type === 'area').map((row) => row.id)).toEqual([
      `area.${HOME}`,
      `area.${PEER}`,
      `area.${SHELL}`,
    ])
    expect(rows[0]).toMatchObject({ type: 'area', home: true, origin: HOME })
    // a Class reached is listed under its own Domain
    const listed = new Map(byArea(rows))
    expect(listed.get(`area.${SHELL}`)).toEqual([shellClass('Identity')])
    expect(rows).toEqual(indexRows(composeStructure(homeBundle(), {}, NO_COMPOSITION), new Set()))
  })
})

describe('the Index of a canvas of several Domains', () => {
  test('lists one top group per Domain, the open one first, each named and versioned', () => {
    const rows = indexRows(composed(), new Set())
    const areas = rows.filter((row) => row.type === 'area')
    // the Domains drawn whole, then the one they reach
    expect(areas.map((row) => row.id)).toEqual([`area.${HOME}`, `area.${PEER}`, `area.${SHELL}`])
    expect(areas.slice(0, 2)).toEqual([
      expect.objectContaining({
        id: `area.${HOME}`,
        label: 'Home',
        version: '0.4.0',
        home: true,
        origin: HOME,
        domainId: 'home-id',
        collapsed: false,
      }),
      expect.objectContaining({
        id: `area.${PEER}`,
        label: 'peer-id',
        version: '1.0.0',
        home: false,
        origin: PEER,
        domainId: 'peer-id',
        collapsed: false,
      }),
    ])
    expect(rows[0]?.type).toBe('area')
  })

  test('each Domain lists its own modules and Classes, its modules under it', () => {
    const scene = composed()
    const rows = indexRows(scene, new Set())
    const listed = new Map(byArea(rows))
    const nodes = new Map(scene.nodes.map((node) => [node.id, node]))
    for (const [area, ids] of listed)
      for (const id of ids) {
        const row = rows.find((each) => each.id === id)!
        if (row.type === 'group') expect(row.area).toBe(area)
        // a relationship is listed too, and drawn as a line
        if (nodes.has(id)) expect(nodes.get(id)!.area).toBe(area)
      }
    expect(listed.get(`area.${HOME}`)).toContain('class.Member')
    expect(listed.get(`area.${PEER}`)).toContain(peerClass('Ticket'))
    expect(listed.get(`area.${PEER}`)).toContain(peerClass('Label'))
    // the counts are what each lists
    for (const row of rows.filter((each) => each.type === 'area'))
      expect(row.type === 'area' && row.count).toBe(
        rows.filter((each) => each.type === 'item' && each.area === row.id).length,
      )
  })

  test('a Domain shut lists its name alone', () => {
    const rows = indexRows(composed(), new Set([`area.${PEER}`]))
    const peer = rows.findIndex((row) => row.id === `area.${PEER}`)
    expect(rows[peer]).toMatchObject({ type: 'area', collapsed: true })
    // nothing of it is listed: the next row is the next Domain's
    expect(rows[peer + 1]).toMatchObject({ type: 'area', id: `area.${SHELL}` })
  })
})
