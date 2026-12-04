import { beforeAll, describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'

import type { StudioSchemaBundle } from '../shared/contracts/schema'

import { domainAt, type DomainHandle } from '../server/domain/registry'
import { buildBundle } from '../server/introspect/bundle'
import { decodeStudioBehavior, type StudioBehavior } from './contract'
import { readStudioBehavior } from './read'

const FIXTURE = resolve(import.meta.dir, '../e2e/fixture')

let handle: DomainHandle
let bundle: StudioSchemaBundle
let behavior: StudioBehavior
let wire: StudioBehavior

beforeAll(async () => {
  handle = domainAt(FIXTURE)!
  bundle = await buildBundle(handle)
  behavior = await readStudioBehavior(handle, { ir: bundle.ir!, root: bundle.schemaRoot })
  wire = JSON.parse(JSON.stringify(behavior))
}, 60_000)

describe('studio.astrale.ai/behavior', () => {
  test('carries what Build mode reads from the code, and decodes to itself', () => {
    expect(bundle.schemaMode).toBe('canonical-admitted')
    expect(behavior.overlay).toEqual(bundle.overlay)
    expect(behavior.overlay.handlerLinks.length).toBeGreaterThan(0)
    expect(behavior.overlay.definitions.length).toBeGreaterThan(0)
    expect(behavior.overlay.integrations.length).toBeGreaterThan(0)
    expect(behavior.views.map((view) => view.slug)).toEqual(['overview'])
    expect(decodeStudioBehavior(wire)).toEqual(wire)
  })

  test('names files from the Domain root, never where it was built', () => {
    expect(JSON.stringify(behavior)).not.toContain(handle.root)
  })

  test('leaves out what a later minor version adds', () => {
    const [link, ...links] = wire.overlay.handlerLinks
    const later = {
      ...wire,
      added: true,
      overlay: { ...wire.overlay, handlerLinks: [{ ...link, added: [] }, ...links] },
    }
    expect(decodeStudioBehavior(later)).toEqual(wire)
  })

  test('refuses a payload of another shape whole', () => {
    const [link, ...links] = wire.overlay.handlerLinks
    const withLink = (changed: object) => ({
      ...wire,
      overlay: { ...wire.overlay, handlerLinks: [{ ...link, ...changed }, ...links] },
    })
    expect(decodeStudioBehavior(withLink({ kind: 'job' }))).toBeUndefined()
    expect(decodeStudioBehavior(withLink({ handlerLine: 1.5 }))).toBeUndefined()
    expect(decodeStudioBehavior(withLink({ implemented: 'yes' }))).toBeUndefined()
    expect(
      decodeStudioBehavior({ ...wire, views: [{ slug: 'x', kind: 'portal' }] }),
    ).toBeUndefined()
    expect(decodeStudioBehavior({ overlay: wire.overlay, views: wire.views })).toBeUndefined()
    expect(decodeStudioBehavior(null)).toBeUndefined()
  })
})
