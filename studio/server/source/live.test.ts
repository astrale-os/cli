/**
 * Live reads a Domain from what one instance serves: the installed Schema, decoded by a Project
 * Domain's SDK, and nothing of the Project's code but the Domain's origin.
 */
import { afterEach, expect, test } from 'bun:test'

import type { InstalledRevision, InstalledSchemaDocument, InstanceAnswer } from '../instances/live'
import type { IslandRequest } from '../workspace/versions/island'
import type { BehaviorReads, LiveReads } from './live'

import { sealedRelease } from '../../../src/admin/registry/__tests__/fake-admin'
import { KERNEL_ORIGIN } from '../../shared/contracts/project'
import {
  admittedBundle,
  disposeProjects,
  fakeContext,
  project,
  revision,
} from '../workspace/versions/test-fixtures'
import { createLiveSource, NO_BEHAVIOR_READS } from './live'
import { readRelease } from './release'

afterEach(disposeProjects)

const ORIGIN = 'tasks.example'
const INSTALLED = revision('installed')
const ARTIFACT = `sha256:${'f'.repeat(64)}`
const NOTHING_RECORDED: InstalledSchemaDocument['recorded'] = {
  bindings: { callables: [], views: [] },
  capabilities: {},
}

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
    installed?: InstanceAnswer<InstalledRevision[]> | (() => InstanceAnswer<InstalledRevision[]>)
    served?: InstanceAnswer<InstalledSchemaDocument>
    behavior?: BehaviorReads
    /** what deployments serve, by URL */
    deployments?: Record<string, unknown>
  } = {},
) {
  const tasks = { ...project({ id: 'tasks', sdk: '0.6.0-beta.62' }), origin: ORIGIN }
  const fake = fakeContext({
    domains: [tasks],
    bundles: { tasks: admittedBundle('tasks', ORIGIN, revision('draft')) },
    island: projected,
    ...(input.deployments ? { deployments: input.deployments } : {}),
  })
  const asked = { installed: 0, schema: [] as string[] }
  let now = 0
  const reads: LiveReads = {
    installed: async () => {
      asked.installed += 1
      const installed = input.installed
      return typeof installed === 'function'
        ? installed()
        : (installed ?? {
            ok: true,
            value: [{ origin: ORIGIN, revision: INSTALLED, pin: ARTIFACT }],
          })
    },
    schema: async (_instance, origin) => {
      asked.schema.push(origin)
      return (
        input.served ?? {
          ok: true,
          value: {
            revision: INSTALLED,
            document: { root: { origin }, closure: [] },
            recorded: NOTHING_RECORDED,
          },
        }
      )
    },
    release: (place) => readRelease(fake.context.deployment, place),
    versions: () => fake.context,
    behavior: input.behavior ?? NO_BEHAVIOR_READS,
    now: () => now,
  }
  return {
    source: createLiveSource({ instance: 'demo' }, reads),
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
    installed: { instance: 'demo', origin: ORIGIN, revision: INSTALLED },
    behaviorData: 'none',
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

test('a Domain the instance does not list is asked for by origin: only its answer says not installed', async () => {
  const notFound = setup({
    installed: { ok: true, value: [] },
    served: { ok: false, reason: 'refused', message: 'Domain tasks.example not found' },
  })
  expect(await notFound.source.bundle(notFound.target)).toMatchObject({
    schemaMode: 'unavailable',
    ir: null,
    error: {
      kind: 'instance',
      reason: 'not-installed',
      message: `${ORIGIN} is not installed on demo.`,
    },
    installed: { instance: 'demo', origin: ORIGIN },
    behaviorData: 'none',
  })
  expect(notFound.asked.schema).toEqual([ORIGIN])
  // installed from a local build, which the Kernel does not list: read all the same
  const unlisted = setup({ installed: { ok: true, value: [] } })
  expect(await unlisted.source.bundle(unlisted.target)).toMatchObject({
    schemaMode: 'canonical-admitted',
    installed: { instance: 'demo', origin: ORIGIN, revision: INSTALLED },
  })
})

test('a Domain whose origin Studio cannot read is unknown on the instance, never not installed', async () => {
  const { source, target, asked } = setup()
  const { origin: _origin, ...rest } = target.handle
  const handle = { ...rest, root: '/nowhere', schemaIndex: '/nowhere/schema/index.ts' }
  expect(await source.bundle({ kind: 'workspace', handle })).toMatchObject({
    schemaMode: 'unavailable',
    error: { kind: 'instance', reason: 'no-origin' },
  })
  expect(asked).toEqual({ installed: 0, schema: [] })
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

test('what the Schema lacks comes only from the behavior data its deployment serves', async () => {
  const asked: string[] = []
  const { source, target } = setup({
    behavior: {
      read: async ({ instance }, origin, revision) => {
        asked.push(`${instance} ${origin} ${revision}`)
        return {
          retry: false,
          behaviorData: {
            callables: {
              [`${ORIGIN}:class.Task.method.close`]: {
                kind: 'action',
                implemented: true,
                declaration: { file: 'src/task.ts', line: 4 },
                handler: { file: 'src/task.ts', line: 9 },
                mutations: ['close'],
                calls: ['other.example:function.notify'],
              },
            },
            queries: {},
            mutations: {
              close: {
                file: 'src/close.ts',
                line: 2,
                effects: [
                  {
                    kind: 'update',
                    class: `${ORIGIN}:class.Task`,
                    verb: 'update',
                    file: 'src/close.ts',
                    line: 5,
                  },
                ],
              },
            },
            integrations: {},
          },
        }
      },
    },
  })
  const bundle = await source.bundle(target)
  expect(bundle?.behaviorData).toBe('read')
  // the behavior data's Keys on Studio's terms: its own Classes by name, another Domain's by Key
  expect(bundle?.overlay).toMatchObject({
    handlerLinks: [
      {
        owner: 'Task',
        method: 'close',
        handlerFile: 'src/task.ts',
        definitions: ['close'],
        calls: ['other.example:function.notify'],
      },
    ],
    definitions: [{ kind: 'mutation', id: 'close', classes: ['Task'] }],
    sourceSpans: {},
  })
  // no source is read: the behavior data holds no name, doc or text
  expect(bundle?.overlay.definitions[0]).not.toHaveProperty('name')
  expect(asked).toEqual([`demo ${ORIGIN} ${INSTALLED}`])
  expect(await source.anatomy(target)).toEqual({ origin: ORIGIN, views: [], routes: {} })
})

test('without behavior data, or for the Kernel, a Live bundle holds the Schema and release alone', async () => {
  const asked: string[] = []
  const { source, target } = setup({
    behavior: {
      read: async (_reader, origin) => {
        asked.push(origin)
        return { behaviorData: null, retry: false }
      },
    },
  })
  expect(await source.bundle(target)).toMatchObject({
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    behaviorData: 'none',
    release: { implemented: [], views: [], roles: [], scopes: [] },
  })
  await source.bundle({ kind: 'kernel' })
  expect(asked).toEqual([ORIGIN])
})

test('behavior data its deployment could not serve now is read again on the next read', async () => {
  let answers = 0
  const { source, target, recorded } = setup({
    behavior: {
      read: async () => {
        answers += 1
        return { behaviorData: null, retry: answers === 1 }
      },
    },
  })
  const first = await source.bundle(target)
  const second = await source.bundle(target)
  expect(second).not.toBe(first!)
  expect(await source.bundle(target)).toBe(second!)
  expect(answers).toBe(2)
  expect(recorded.island).toHaveLength(2)
})

const DEPLOYMENT = 'https://tasks.deployments.example'

test('what its release binds, serves and asks is what the instance recorded, with the routes its pinned deployment serves', async () => {
  const release = sealedRelease({
    origin: ORIGIN,
    url: DEPLOYMENT,
    callables: [`${ORIGIN}:class.Task.method.close`],
    routes: [
      {
        name: 'close-hook',
        callable: `${ORIGIN}:class.Task.method.close`,
        href: `${DEPLOYMENT}/hooks/close`,
        method: 'POST',
      },
    ],
  })
  const { source, target, recorded } = setup({
    installed: {
      ok: true,
      value: [
        {
          origin: ORIGIN,
          revision: INSTALLED,
          pin: release.digest,
          release: { url: DEPLOYMENT, digest: release.digest },
        },
      ],
    },
    served: {
      ok: true,
      value: {
        revision: INSTALLED,
        document: { root: { origin: ORIGIN }, closure: [] },
        recorded: {
          bindings: {
            callables: [
              { callable: `${ORIGIN}:class.Task.method.close`, endpoint: { http: DEPLOYMENT } },
            ] as never,
            views: [
              { view: `${ORIGIN}:view.board`, href: `${DEPLOYMENT}/ui/board`, handshake: 'shell' },
            ] as never,
          },
          capabilities: {
            scopes: [{ on: `${ORIGIN}:function.archive`, operations: ['call'] }],
          } as never,
        },
      },
    },
    deployments: { [`${DEPLOYMENT}/.well-known/astrale/release.json`]: release },
  })
  expect((await source.bundle(target))?.release).toEqual({
    implemented: ['Task.close'],
    views: [{ name: 'board', href: `${DEPLOYMENT}/ui/board` }],
    routes: [
      {
        name: 'close-hook',
        method: 'POST',
        href: `${DEPLOYMENT}/hooks/close`,
        callable: 'Task.close',
      },
    ],
    roles: [],
    scopes: [{ kind: 'call', callable: 'archive' }],
  })
  expect(recorded.deployments).toEqual([`${DEPLOYMENT}/.well-known/astrale/release.json`])
})

test('a Domain installed from a local build names no deployment: its release holds no routes, and none is read', async () => {
  const { source, target, recorded } = setup()
  expect((await source.bundle(target))?.release).toEqual({
    implemented: [],
    views: [],
    roles: [],
    scopes: [],
  })
  expect(recorded.deployments).toEqual([])
})

test('the Kernel’s callables are bound by no release', async () => {
  const { source } = setup()
  expect('release' in ((await source.bundle({ kind: 'kernel' })) ?? {})).toBe(false)
})

test('the same revision installed again from another build is read again', async () => {
  let pin = ARTIFACT
  const { source, target, recorded, later } = setup({
    installed: () => ({ ok: true, value: [{ origin: ORIGIN, revision: INSTALLED, pin }] }),
  })
  const first = await source.bundle(target)
  pin = `sha256:${'e'.repeat(64)}`
  later(6_000)
  expect(await source.bundle(target)).not.toBe(first!)
  expect(recorded.island).toHaveLength(2)
})
