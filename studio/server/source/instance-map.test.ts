import { describe, expect, test } from 'bun:test'

import type { InstalledRevision, InstalledSchemaDocument, InstanceAnswer } from '../instances/live'

import { instanceMap, type InstanceMapReads } from './instance-map'

const READER = { instance: 'demo' }
const REVISION = `sha256:${'a'.repeat(64)}`
const ICON = '<svg viewBox="0 0 16 16"><circle r="8"/></svg>'
const LOGO = '<svg viewBox="0 0 16 16"><rect width="16" height="16"/></svg>'

/** A Schema the instance runs: its origin, what it depends on, and its icon, if it draws one. */
function schema(origin: string, dependencies: Record<string, string>, icon?: string) {
  return {
    revision: REVISION,
    document: {
      root: {
        origin,
        dependencies: Object.fromEntries(
          Object.entries(dependencies).map(([alias, on]) => [
            alias,
            { origin: on, revision: REVISION },
          ]),
        ),
        ...(icon ? { icon: { small: { svg: icon } } } : {}),
      },
      closure: [],
    },
    recorded: { bindings: { callables: [], views: [] }, capabilities: {} },
  } as unknown as InstalledSchemaDocument
}

function reads(input: {
  installed: InstanceAnswer<InstalledRevision[]>
  schemas: Record<string, InstalledSchemaDocument | undefined>
  logos?: Record<string, string>
}) {
  const asked: string[] = []
  const value: InstanceMapReads = {
    installed: async () => input.installed,
    schema: async (_reader, origin) => {
      const found = input.schemas[origin]
      return found
        ? { ok: true, value: found }
        : { ok: false, reason: 'denied', message: `${origin} can’t be read.` }
    },
    logo: async ({ digest }) => {
      asked.push(digest)
      return input.logos?.[digest]
    },
  }
  return { value, asked }
}

const installed = (origin: string, release?: string): InstalledRevision => ({
  origin,
  revision: REVISION,
  pin: release ?? 'artifact',
  ...(release ? { release: { url: `https://${origin}.deployments.test`, digest: release } } : {}),
})

describe('what Live’s Overview draws of the Domains an instance runs', () => {
  test('each one’s dependencies and icon, from the Schema it runs; its release’s logo else', async () => {
    const { value, asked } = reads({
      installed: {
        ok: true,
        value: [installed('notes.example.dev', 'r-notes'), installed('crm.example.dev', 'r-crm')],
      },
      schemas: {
        'crm.example.dev': schema('crm.example.dev', { notes: 'notes.example.dev' }, ICON),
        'notes.example.dev': schema('notes.example.dev', {}),
      },
      logos: { 'r-notes': LOGO },
    })
    expect(await instanceMap(READER, value)).toEqual({
      ok: true,
      domains: [
        {
          origin: 'crm.example.dev',
          dependencies: [{ alias: 'notes', origin: 'notes.example.dev' }],
          icon: ICON,
        },
        { origin: 'notes.example.dev', dependencies: [], icon: LOGO },
      ],
    })
    // a Schema that draws its icon asks no release for a logo
    expect(asked).toEqual(['r-notes'])
  })

  test('a Schema the instance does not give leaves what it depends on unknown, never none', async () => {
    const { value } = reads({
      installed: { ok: true, value: [installed('hidden.example.dev')] },
      schemas: {},
    })
    expect(await instanceMap(READER, value)).toEqual({
      ok: true,
      domains: [{ origin: 'hidden.example.dev' }],
    })
  })

  test('an instance that does not answer says why', async () => {
    const { value } = reads({
      installed: { ok: false, reason: 'unreachable', message: 'fetch failed' },
      schemas: {},
    })
    expect(await instanceMap(READER, value)).toEqual({
      ok: false,
      domains: [],
      error: 'fetch failed',
    })
  })
})
