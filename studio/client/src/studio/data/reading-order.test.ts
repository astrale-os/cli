import { expect, test } from 'bun:test'

import { bundle, classRef, nodeClass } from '../../schema-studio/__tests__/fixture'
import { valueStanding } from '../../schema-studio/property-order'
import { propertyLines } from './model'

const text = { type: 'string' as const }

const fixture = bundle({
  Shipment: nodeClass('Shipment', {
    properties: { carrier: text, destination: text, progress: text, updatedAt: text },
    required: ['destination', 'progress', 'updatedAt'],
    propertyMetadata: {
      progress: { state: { initial: 'packed', transitions: {} } },
      updatedAt: { auto: { on: ['update'] } },
    },
  }),
})
const data = {
  carrier: 'North Line',
  destination: { city: 'Lyon', country: 'FR' },
  progress: 'packed',
  updatedAt: '2026-01-04T00:00:00Z',
}

test('a Node’s values read in the order its Class’s Properties do', () => {
  const standing = valueStanding(fixture, classRef('local.example.dev', 'Shipment'))
  expect(propertyLines(data, standing).map((line) => [line.depth, line.label])).toEqual([
    [0, 'progress'],
    [0, 'destination'],
    // a nested value keeps its parts under it, as written
    [1, 'city'],
    [1, 'country'],
    [0, 'carrier'],
    [0, 'updatedAt'],
  ])
})

test('without its Schema, a Node’s values stay as the dataset serves them', () => {
  expect(
    propertyLines(data)
      .filter((line) => line.depth === 0)
      .map((line) => line.label),
  ).toEqual(['carrier', 'destination', 'progress', 'updatedAt'])
})
