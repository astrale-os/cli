import { describe, expect, test } from 'bun:test'

import { deskBundle, deskDataset } from './__tests__/desk'
import { scaled } from './scale'

const bundle = deskBundle()
const dataset = deskDataset()

describe('a dataset laid down several times', () => {
  const grown = scaled(dataset, bundle, 10)

  test('keeps its identities once and lays every other Node down per copy', () => {
    expect(scaled(dataset, bundle, 1)).toBe(dataset)
    expect(grown.nodes).toHaveLength(3 + 9 * 10)
    expect(grown.nodes.filter((node) => node.className === 'Agent')).toHaveLength(3)
    expect(grown.nodes.find((node) => node.path === 't1~2')?.data.name).toBe('Card declined · 2')
    expect(grown.variables).toEqual(dataset.variables)
  })

  test('keeps every Edge of every copy, its ends in the copy or among the identities', () => {
    expect(grown.edges).toHaveLength(dataset.edges.length * 10)
    const paths = new Set(grown.nodes.map((node) => node.path))
    expect(grown.edges.every((edge) => paths.has(edge.from) && paths.has(edge.to))).toBe(true)
    const tickets = grown.nodes
      .filter((node) => node.className === 'Ticket')
      .map((node) => node.path)
    expect(tickets).toHaveLength(50)
    // the end that takes exactly one still does, in every copy: each Ticket on one Desk
    const held = grown.edges.filter((edge) => edge.edgeName === 'desk_holds_ticket')
    expect(held.map((edge) => edge.to).sort()).toEqual(tickets.sort())
  })

  test('lays the same dataset down again for the same seed, and deals links differently for another', () => {
    expect(scaled(dataset, bundle, 10)).toBe(grown)
    const again = scaled({ ...dataset }, bundle, 10)
    expect(again.edges).toEqual(grown.edges)
    expect(scaled({ ...dataset }, bundle, 10, 99).edges).not.toEqual(grown.edges)
  })
})
