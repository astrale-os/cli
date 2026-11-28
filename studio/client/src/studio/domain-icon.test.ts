import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { domainIconOf } from './domain-icon'

const drawn = (size: string) => `<svg viewBox="0 0 ${size} ${size}"/>`

/** A bundle whose canonical Schema declares `icon`, and depends on a Schema that declares another. */
function bundle(icon: unknown): StudioSchemaBundle {
  return {
    domainId: 'desk',
    ir: { domain: 'desk.example.dev' },
    schemaRoot: { origin: 'desk.example.dev', name: 'Desk', ...(icon ? { icon } : {}) },
    schemaClosure: [
      { origin: 'kernel.astrale.ai', name: 'Kernel' },
      { origin: 'people.example.dev', icon: { medium: { svg: drawn('64') } } },
    ],
  } as unknown as StudioSchemaBundle
}

describe('the icon a Domain declares', () => {
  test('is its small drawing, read from the canonical Schema', () => {
    const icon = { small: { svg: drawn('24') }, medium: { svg: drawn('64') } }
    expect(domainIconOf(bundle(icon))).toBe(drawn('24'))
  })

  test('is a larger drawing where it is all the Schema draws', () => {
    expect(domainIconOf(bundle({ large: { svg: drawn('512') } }))).toBe(drawn('512'))
  })

  test('is read for a Domain the Schema depends on, by its origin', () => {
    expect(domainIconOf(bundle(undefined), 'people.example.dev')).toBe(drawn('64'))
  })

  test('is none for a Domain that declares none, or one the bundle does not hold', () => {
    expect(domainIconOf(bundle(undefined))).toBeUndefined()
    expect(domainIconOf(bundle(undefined), 'kernel.astrale.ai')).toBeUndefined()
    expect(domainIconOf(bundle(undefined), 'elsewhere.example.dev')).toBeUndefined()
    expect(domainIconOf(undefined)).toBeUndefined()
  })
})
