import { expect, test } from 'bun:test'

import { bundle, classRef, importClass, nodeClass } from './__tests__/fixture'
import { inReadingOrder, isRequiredProperty, valueStanding } from './property-order'

const text = { type: 'string' as const }

/** A parcel on its way: a lifecycle, what every one holds, what one may hold, what the Kernel writes. */
const shipment = nodeClass('Shipment', {
  properties: {
    carrier: text,
    deliveredAt: text,
    destination: text,
    note: text,
    progress: text,
    reference: text,
    updatedAt: text,
    weight: text,
  },
  required: ['destination', 'progress', 'reference', 'updatedAt', 'weight'],
  propertyMetadata: {
    deliveredAt: { immutable: 'once' },
    progress: { state: { initial: 'packed', transitions: { packed: { send: 'sent' } } } },
    reference: { immutable: 'create' },
    updatedAt: { auto: { on: ['create', 'update'] } },
  },
})

const names = (cls: typeof shipment) =>
  inReadingOrder(cls, Object.keys(cls.properties), (name) => name)

test('a Class’s Properties read by what it declares of each, not by name', () => {
  expect(names(shipment)).toEqual([
    // its lifecycle
    'progress',
    // what every one holds: what is written once, then what changes
    'reference',
    'destination',
    'weight',
    // what one may hold, written once or not
    'carrier',
    'deliveredAt',
    'note',
    // what the Kernel writes by itself, though every one holds it
    'updatedAt',
  ])
})

test('a Class that declares nothing of its Properties reads by name', () => {
  const plain = nodeClass('Plain', { properties: { zone: text, area: text, lane: text } })
  expect(names(plain)).toEqual(['area', 'lane', 'zone'])
})

test('a Property is required by its own word before the Class’s list', () => {
  const cls = nodeClass('Crate', {
    properties: { label: text, seal: text },
    required: ['label'],
    propertyMetadata: { label: { required: false }, seal: { required: true } },
  })
  expect(isRequiredProperty(cls, 'label')).toBe(false)
  expect(isRequiredProperty(cls, 'seal')).toBe(true)
  expect(names(cls)).toEqual(['seal', 'label'])
})

test('a value stands where the Class that declares its Property puts it', () => {
  const tracked = classRef('shared.example.dev', 'Tracked')
  const fixture = bundle({
    Shipment: { ...shipment, extendsRefs: [tracked] },
  })
  importClass(
    fixture,
    tracked,
    nodeClass('Tracked', {
      origin: tracked.origin,
      ref: tracked,
      properties: { createdAt: text, label: text, note: text },
      required: ['createdAt', 'label', 'note'],
      propertyMetadata: { createdAt: { auto: { on: ['create'] } } },
    }),
  )
  const standing = valueStanding(fixture, classRef('local.example.dev', 'Shipment'))
  const order = (keys: string[]) =>
    keys.toSorted((a, b) => standing(a) - standing(b) || a.localeCompare(b))

  expect(
    order(['createdAt', 'label', 'note', 'progress', 'reference', 'updatedAt', 'unknown']),
  ).toEqual([
    'progress',
    'reference',
    // an ancestor's, held by every one
    'label',
    // the Class's own declaration answers before its ancestor's; a key no Class declares follows
    'note',
    'unknown',
    'createdAt',
    'updatedAt',
  ])
  // written under its exact Key, a value is its declaring Class's
  expect(standing('shared.example.dev:class.Tracked.property.note')).toBe(standing('label'))
  expect(standing('shared.example.dev:class.Tracked.property.createdAt')).toBe(
    standing('updatedAt'),
  )
})
