/**
 * Live reads a Domain from what one instance serves: the installed Schema, decoded by a Project
 * Domain's SDK, and nothing of the Project's code but the Domain's origin.
 */
import { afterEach, expect, test } from 'bun:test'

import type { InstalledRevision, InstanceAnswer } from '../instances/live'
import type { IslandRequest } from '../workspace/versions/island'
import type { LiveReads, SchemaExtensions } from './live'

import { KERNEL_ORIGIN } from '../../shared/contracts/workspace'
import {
  admittedBundle,
  disposeProjects,
  fakeContext,
  project,
  revision,
} from '../workspace/versions/test-fixtures'
import { createLiveSource, NO_EXTENSIONS } from './live'

afterEach(disposeProjects)

const ORIGIN = 'tasks.example'
const INSTALLED = revision('installed')

const projected = (request: IslandRequest) =>
  request.op === 'project'
    ? {
        ok: true,
        op: 'project',
        ir: { domain: request.origin, classes: [] },
        root: { format: 'astrale.dsl', version: 'v1', origin: request.origin, dependencies: {} },
        closure: [],
        revision: request.revision,
      }
    : { ok: false, error: { message: 'project expected' } }

function setup(
  input: {
    installed?: InstanceAnswer<InstalledRevision[]>
    served?: InstanceAnswer<{ revision: string; document: { root: unknown; closure: unknown[] } }>
    extensions?: SchemaExtensions
  } = {},
) {
  const tasks = { ...project({ id: 'tasks', sdk: '0.6.0-beta.62' }), origin: ORIGIN }
  const fake = fakeContext({
    domains: [tasks],
    bundles: { tasks: admittedBundle('tasks', ORIGIN, revision('draft')) },
    island: projected,
  })
  const asked = { installed: 0, schema: [] as string[] }
  let now = 0
  const reads: LiveReads = {
    installed: async () => {
      asked.installed += 1
      return input.installed ?? { ok: true, value: [{ origin: ORIGIN, revision: INSTALLED }] }
    },
    schema: async (_instance, origin) => {
      asked.schema.push(origin)
      return (
        input.served ?? {
          ok: true,
          value: { revision: INSTALLED, document: { root: { origin }, closure: [] } },
        }
      )
    },
    versions: () => fake.context,
    extensions: input.extensions ?? NO_EXTENSIONS,
    now: () => now,
  }
  return {
    source: createLiveSource('demo', reads),
    target: { kind: 'workspace' as const, handle: tasks },
    asked,
    recorded: fake.recorded,
    later: (ms: number) => {
      now += ms
    },
  }
}

test('an installed Domain reads as the Schema the instance serves, never the code’s', async () => {
  const { source, target, recorded } = setup()
  const bundle = await source.bundle(target)
  expect(bundle).toMatchObject({
    domainId: 'tasks',
    schemaMode: 'canonical-admitted',
    schemaRevision: INSTALLED,
    ir: { domain: ORIGIN },
    error: null,
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    installed: { instance: 'demo', origin: ORIGIN, revision: INSTALLED, extension: 'none' },
  })
  expect(recorded.island).toHaveLength(1)
  expect(recorded.island[0]).toMatchObject({
    op: 'project',
    source: { document: { root: { origin: ORIGIN }, closure: [] } },
    origin: ORIGIN,
    revision: INSTALLED,
  })
  expect(await source.anatomy(target)).toMatchObject({ views: [] })
})

test('a Domain the instance does not run says so, and reads nothing more', async () => {
  const { source, target, asked } = setup({ installed: { ok: true, value: [] } })
  expect(await source.bundle(target)).toMatchObject({
    schemaMode: 'unavailable',
    ir: null,
    error: { kind: 'instance', reason: 'not-installed' },
    installed: { instance: 'demo', origin: ORIGIN, extension: 'none' },
  })
  expect(asked.schema).toEqual([])
})

test('an instance that refuses the Studio is said to, by its own words', async () => {
  const { source, target } = setup({
    installed: { ok: false, reason: 'refused', message: 'Not your instance.' },
  })
  expect((await source.bundle(target))?.error).toEqual({
    kind: 'instance',
    reason: 'refused',
    message: 'Not your instance.',
  })
})

test('the Kernel is read from the instance, though it is not listed as installed', async () => {
  const { source, asked } = setup()
  expect(await source.bundle({ kind: 'kernel' })).toMatchObject({
    schemaMode: 'canonical-admitted',
    installed: { origin: KERNEL_ORIGIN },
  })
  expect(asked).toEqual({ installed: 0, schema: [KERNEL_ORIGIN] })
})

test('a revision is projected once; what is installed is asked again after a few seconds', async () => {
  const { source, target, asked, recorded, later } = setup()
  const first = await source.bundle(target)
  expect(await source.bundle(target)).toBe(first!)
  expect(asked.installed).toBe(1)
  later(6_000)
  expect(await source.bundle(target)).toBe(first!)
  expect(asked.installed).toBe(2)
  expect(recorded.island).toHaveLength(1)
})

test('what the Schema lacks comes only from the extension the instance gives', async () => {
  const asked: string[] = []
  const { source, target } = setup({
    extensions: {
      read: async (instance, origin, revision) => {
        asked.push(`${instance} ${origin} ${revision}`)
        return {
          overlay: {
            handlerLinks: [],
            definitions: [
              { kind: 'query', id: 'open', name: 'open', file: 'q.ts', line: 1, classes: [] },
            ],
            integrations: [],
            sourceSpans: {},
          },
        }
      },
    },
  })
  const bundle = await source.bundle(target)
  expect(bundle?.installed?.extension).toBe('read')
  expect(bundle?.overlay.definitions.map((each) => each.id)).toEqual(['open'])
  expect(asked).toEqual([`demo ${ORIGIN} ${INSTALLED}`])
})
