import { afterEach, expect, test } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
  DefinitionEffect,
  DefinitionLink,
  DefinitionPrecondition,
  StudioSchemaBundle,
} from '../../shared/contracts/schema'

import { STUDIO_CLI_DESCRIPTOR_ENV } from '../cli'
import { registerDomain, unregisterDomain } from '../domain/registry'
import { readState, writeJson } from '../state/store'
import {
  bundleCacheKey,
  decodeBundleCacheEntry,
  getAnatomy,
  getBundle,
  getDatasets,
  invalidate,
  invalidateIfMoved,
  rebuildAndAnnounce,
  stillStands,
} from './cache'

const roots: string[] = []
const domainIds: string[] = []

afterEach(() => {
  while (domainIds.length) {
    const id = domainIds.pop()!
    invalidate(id, 'all')
    unregisterDomain(id)
  }
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

function entry(mutate: (bundle: Record<string, any>) => void = () => {}): Record<string, unknown> {
  const ir = {
    format: 'astrale.dsl',
    version: 'v1',
    domain: 'notes.example.dev',
    classes: {},
    importsByKey: {},
    importedClassesByKey: {},
    functions: {},
    views: {},
    policies: {},
    dependencies: [],
    core: { nodes: {}, edges: [] },
  }
  const bundle: Record<string, any> = {
    domainId: 'notes',
    renderFingerprint: 'render-hash',
    schemaMode: 'canonical-admitted',
    schemaRevision: `sha256:${'a'.repeat(64)}`,
    ir,
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    schemaDir: 'model',
    schemaRoot: { format: 'astrale.dsl', version: 'v1', origin: 'notes.example.dev' },
    error: null,
    extractedAt: '2026-08-20T00:00:00.000Z',
    futureBundleField: true,
  }
  mutate(bundle)
  return { version: 6, key: 'cache-key', futureEntryField: true, bundle }
}

test('a persisted bundle is admitted by its known structure, and refused when corrupt', () => {
  const decoded = decodeBundleCacheEntry(entry())
  expect(decoded).toMatchObject({
    version: 6,
    key: 'cache-key',
    bundle: { domainId: 'notes', schemaDir: 'model' },
  })
  expect(decoded && 'futureEntryField' in decoded).toBe(false)
  expect(decoded && 'futureBundleField' in decoded.bundle).toBe(false)

  const corruptions: ((bundle: Record<string, any>) => unknown)[] = [
    (bundle) => delete bundle.schemaRoot,
    (bundle) => (bundle.schemaRoot = { canonical: true }),
    (bundle) => (bundle.schemaClosure = [{ canonical: true }]),
    (bundle) => (bundle.schemaClosure = bundle.schemaRoot),
    (bundle) => {
      bundle.schemaMode = 'canonical-preview'
      delete bundle.schemaRevision
      bundle.schemaClosure = []
    },
    (bundle) => delete bundle.schemaRevision,
    (bundle) => (bundle.error = { message: 'no kind' }),
    (bundle) => (bundle.error = { kind: 'compiler', message: 'unknown' }),
    (bundle) => (bundle.schemaRevision = 'sha256:not-a-revision'),
    (bundle) => (bundle.schemaDir = 3),
    (bundle) => (bundle.ir.classes = { Broken: null }),
    (bundle) => (bundle.overlay.handlerLinks = [{ owner: 'Thing' }]),
    (bundle) => (bundle.overlay.definitions = [{ ...definition, line: '4' }]),
    (bundle) =>
      (bundle.overlay.definitions = [{ ...definition, effects: [{ ...effect, class: 1 }] }]),
    (bundle) =>
      (bundle.overlay.definitions = [{ ...definition, effects: [{ ...effect, kind: 'move' }] }]),
    (bundle) =>
      (bundle.overlay.definitions = [{ ...definition, gaps: [{ file: 'a.ts', line: 3 }] }]),
    (bundle) =>
      (bundle.overlay.definitions = [
        { ...definition, preconditions: [{ ...precondition, kind: 'maybe' }] },
      ]),
    (bundle) =>
      (bundle.overlay.definitions = [
        {
          ...definition,
          preconditions: [{ ...precondition, terms: [{ term: 'range', text: 3 }] }],
        },
      ]),
  ]
  for (const corrupt of corruptions) expect(decodeBundleCacheEntry(entry(corrupt))).toBeUndefined()

  // what a definition does and states travels whole; a part the sources do not quote has no text
  const unquoted = { ...precondition, terms: [{ term: 'range' as const }] }
  const stated = { ...definition, effects: [effect], preconditions: [precondition, unquoted] }
  const read = decodeBundleCacheEntry(entry((bundle) => (bundle.overlay.definitions = [stated])))
  expect(read?.bundle.overlay.definitions).toEqual([stated])

  // the admitted root's closure travels with it, and a bundle without one still decodes
  const dependency = { format: 'astrale.dsl', version: 'v1', origin: 'directory.example.dev' }
  const closed = decodeBundleCacheEntry(entry((bundle) => (bundle.schemaClosure = [dependency])))
  expect(closed?.bundle.schemaClosure).toEqual([dependency])
  expect(decoded && 'schemaClosure' in decoded.bundle).toBe(false)
})

const definition: DefinitionLink = {
  kind: 'mutation',
  id: 'notes.note.archive',
  file: 'mutations/archive.ts',
  line: 4,
  classes: ['Note'],
  gaps: [
    { file: 'mutations/archive.ts', line: 9, reason: 'names a Class the reading cannot tell' },
  ],
}
const precondition: DefinitionPrecondition = {
  kind: 'none',
  classes: ['Note'],
  name: 'title-taken',
  terms: [{ term: 'range', text: 'Note.where((note) => note.title.eq(input.title))' }],
  file: 'mutations/archive.ts',
  line: 6,
}
const effect: DefinitionEffect = {
  kind: 'transition',
  class: 'Note',
  verb: 'transition',
  file: 'mutations/archive.ts',
  line: 7,
  property: 'state',
  from: 'open',
  event: 'archive',
  to: 'archived',
}

test('a failed bundle stands briefly, then asks to be retried; a good one stands for good', () => {
  const failed = (
    extractedAt: string,
    error: StudioSchemaBundle['error'] = { kind: 'source', message: 'x' },
  ) =>
    ({
      domainId: 'notes',
      renderFingerprint: 'sha-none',
      schemaMode: 'unavailable',
      ir: null,
      overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
      error,
      extractedAt,
    }) satisfies StudioSchemaBundle
  expect(stillStands(failed('1999-01-01T00:00:00.000Z', null))).toBe(true)
  expect(stillStands(failed(new Date().toISOString()))).toBe(true)
  expect(stillStands(failed(new Date(Date.now() - 5 * 60_000).toISOString()))).toBe(false)
  expect(stillStands(failed('not a date'))).toBe(false)
})

test('a bundle is keyed to the program that extracts it, the lockfile that pins it, and its SDK', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'studio-bundle-key-'))
  roots.push(workspace)
  const root = join(workspace, 'domains', 'notes')
  mkdirSync(join(root, 'schema'), { recursive: true })
  writeFileSync(join(root, 'schema/index.ts'), 'export const schema = {}\n')
  const key = () => bundleCacheKey(root, 'schema', join(root, 'domain.ts'))
  const seen = new Set([key()])
  const changesKey = (change: () => void) => {
    change()
    expect(key()).toBe(key())
    expect(seen.has(key())).toBe(false)
    seen.add(key())
  }

  // a workspace package is pinned by the workspace's lockfile, above its own root
  const lockfile = join(workspace, 'pnpm-lock.yaml')
  changesKey(() => writeFileSync(lockfile, "lockfileVersion: '9.0'\n"))
  changesKey(() => writeFileSync(lockfile, "lockfileVersion: '9.0'\n# another resolution\n"))

  // the SDK it is read with: installed, then another build of it
  const sdk = join(workspace, 'node_modules', '@astrale-os', 'sdk')
  changesKey(() => {
    mkdirSync(sdk, { recursive: true })
    writeFileSync(join(sdk, 'package.json'), '{"version":"1.0.0"}')
  })
  changesKey(() => writeFileSync(join(sdk, 'package.json'), '{"version":"1.0.1"}'))

  // the program that runs the extractor, which need not be this server's Bun
  const previous = process.env[STUDIO_CLI_DESCRIPTOR_ENV]
  const launchedBy = (executable: string, extraction?: string) => {
    process.env[STUDIO_CLI_DESCRIPTOR_ENV] = JSON.stringify({
      version: 1,
      executable,
      args: [],
      ...(extraction ? { extraction } : {}),
    })
  }
  try {
    // a CLI that names no extraction of its own gives it as its files are on disk
    for (const name of ['bun-a', 'bun-b']) {
      const executable = join(workspace, name)
      writeFileSync(executable, name)
      changesKey(() => launchedBy(executable))
    }
    changesKey(() => writeFileSync(join(workspace, 'bun-b'), 'bun-b, upgraded in place'))

    // one that names its extraction: another build of it, elsewhere, keeps the key
    const program = join(workspace, 'astrale')
    writeFileSync(program, 'build 1')
    changesKey(() => launchedBy(program, 'a'.repeat(64)))
    const named = key()
    writeFileSync(program, 'build 2, a little longer')
    expect(key()).toBe(named)
    const moved = join(workspace, 'astrale-moved')
    writeFileSync(moved, 'build 3')
    launchedBy(moved, 'a'.repeat(64))
    expect(key()).toBe(named)
    // what it extracts with changed
    changesKey(() => launchedBy(moved, 'b'.repeat(64)))
  } finally {
    if (previous === undefined) delete process.env[STUDIO_CLI_DESCRIPTOR_ENV]
    else process.env[STUDIO_CLI_DESCRIPTOR_ENV] = previous
  }
})

function temporaryDomain(): { id: string; root: string; schemaIndex: string } {
  const root = mkdtempSync(join(tmpdir(), 'studio-anatomy-cache-'))
  roots.push(root)
  const schemaIndex = join(root, 'schema/index.ts')
  mkdirSync(join(root, 'schema'), { recursive: true })
  writeFileSync(join(root, 'package.json'), '{"type":"module"}\n')
  writeFileSync(
    join(root, 'astrale.config.ts'),
    `import { defineProject } from '@astrale-os/sdk/project'
import { cloudflare } from '@astrale-os/adapter-cloudflare'
import { domain } from './domain.js'
export default defineProject({ domain, environments: { development: { deployment: cloudflare({}) } } })
`,
  )
  writeFileSync(
    join(root, 'domain.ts'),
    `import { defineDomain } from '@astrale-os/sdk/domain'
import { schema } from './schema/index.js'
export const domain = defineDomain({ schema, runtime: {} as never })
`,
  )
  writeFileSync(
    schemaIndex,
    `throw new Error('temporary extraction failure')
export const schema = {}
`,
  )
  const sdk = realpathSync(join(import.meta.dir, '../../../node_modules/@astrale-os/sdk'))
  const scope = join(root, 'node_modules', '@astrale-os')
  mkdirSync(scope, { recursive: true })
  symlinkSync(sdk, join(scope, 'sdk'), 'dir')
  const handle = registerDomain(root)
  if (!handle) throw new Error('temporary cache domain was not registered')
  domainIds.push(handle.id)
  return { id: handle.id, root, schemaIndex }
}

test('an upgraded Studio rebuilds a persisted successful preview from the old admission generation', async () => {
  const domain = temporaryDomain()
  writeFileSync(
    domain.schemaIndex,
    `import { classIcon, defineSchema, nodeClass, valueSchema, view } from '@astrale-os/sdk/schema'
const Shared = nodeClass({ icon: classIcon.neutral, inheritance: 'open', policies: { read: true }, properties: { title: valueSchema<string>()({ type: 'string' }) } })
const dependency = defineSchema('cache-dependency.studio.test', { name: 'Test Domain', classes: { Shared } })
export const schema = defineSchema('cache-upgrade.studio.test', { name: 'Test Domain',
  dependencies: { dependency },
  classes: { Document: nodeClass({ icon: classIcon.neutral, policies: { read: true }, extends: [Shared] }) },
  views: { overview: view({ description: 'Every document.' }) },
})
`,
  )
  const imported = (bundle: StudioSchemaBundle | null) =>
    bundle?.ir?.importsByKey?.['cache-dependency.studio.test:class.Shared']
  expect(imported(await getBundle(domain.id))).toBeDefined()
  const cacheFile = '.cache/schema-bundle.json'
  const persisted = JSON.parse(readState(domain.root, cacheFile)!)
  // the current key on purpose: a standalone binary cannot hash tool sources, so the
  // entry version alone must retire even a successful preview of an older generation
  writeJson(domain.root, cacheFile, {
    ...persisted,
    version: 9,
    bundle: {
      ...persisted.bundle,
      schemaMode: 'canonical-preview',
      schemaRevision: undefined,
      ir: { ...persisted.bundle.ir, importsByKey: {}, importedClassesByKey: {} },
    },
  })
  invalidate(domain.id, 'all')
  const upgraded = await getBundle(domain.id)
  expect(upgraded?.schemaMode).toBe('canonical-admitted')
  expect(imported(upgraded)).toBeDefined()

  // a current admitted disk cache, Views and all, is reused without another extraction
  const current = JSON.parse(readState(domain.root, cacheFile)!)
  current.bundle.extractedAt = '2000-01-01T00:00:00.000Z'
  writeJson(domain.root, cacheFile, current)
  invalidate(domain.id, 'all')
  expect((await getBundle(domain.id))?.extractedAt).toBe(current.bundle.extractedAt)
}, 30_000)

test('anatomy follows a bundle that heals after a temporary extraction failure', async () => {
  const domain = temporaryDomain()
  expect((await getAnatomy(domain.id))?.views).toEqual([])

  const failedBundle = await getBundle(domain.id)
  if (!failedBundle) throw new Error('temporary cache domain has no bundle')
  expect(failedBundle.error?.message).toContain('temporary extraction failure')

  // Expire the in-memory failure and change the source so the persisted failed
  // bundle has a different key. Both reads below must then join the same retry.
  failedBundle.extractedAt = new Date(Date.now() - 5 * 60_000).toISOString()
  writeFileSync(
    domain.schemaIndex,
    `import { defineSchema, view } from '@astrale-os/sdk/schema'
export const schema = defineSchema('anatomy-cache.studio.test', { name: 'Test Domain',
  views: { application: view({}) },
})
`,
  )

  const [bundle, anatomy] = await Promise.all([getBundle(domain.id), getAnatomy(domain.id)])
  expect(bundle?.error).toBeNull()
  expect(bundle?.ir?.views).toHaveProperty('application')
  expect(anatomy?.views).toContainEqual(expect.objectContaining({ slug: 'application' }))
}, 30_000)

const READABLE_SCHEMA = `import { classIcon, defineSchema, nodeClass, view } from '@astrale-os/sdk/schema'
export const schema = defineSchema('cache-inputs.studio.test', { name: 'Test Domain',
  classes: { Document: nodeClass({ icon: classIcon.neutral, policies: { read: true } }) },
  views: { overview: view({ description: 'Every document.' }) },
})
`

test('a warm bundle is the cold one, until a file the overlay reads changes', async () => {
  const domain = temporaryDomain()
  writeFileSync(domain.schemaIndex, READABLE_SCHEMA)
  const cold = await getBundle(domain.id)
  expect(cold?.error).toBeNull()
  const cacheFile = '.cache/schema-bundle.json'
  const persisted = JSON.parse(readState(domain.root, cacheFile)!)
  expect(Object.keys(persisted.inputs).sort()).toEqual(
    ['config', 'extractor', 'format', 'installed', 'linked', 'sources', 'studio'].sort(),
  )

  // from disk, exactly what was built; built again, the same but for when
  invalidate(domain.id, 'all')
  expect(await getBundle(domain.id)).toEqual(cold!)
  const again = await getBundle(domain.id, true)
  expect({ ...again, extractedAt: '' }).toEqual({ ...cold!, extractedAt: '' })

  // marked, the entry tells a read from disk from a build
  const marked = '2000-01-01T00:00:00.000Z'
  const fromDisk = async () => {
    const current = JSON.parse(readState(domain.root, cacheFile)!)
    current.bundle.extractedAt = marked
    writeJson(domain.root, cacheFile, current)
    invalidate(domain.id, 'all')
    return (await getBundle(domain.id))?.extractedAt === marked
  }
  expect(await fromDisk()).toBe(true)
  // the SDK's analysis reads the frontend: the fileset keyed before left it out
  mkdirSync(join(domain.root, 'frontend', 'src'), { recursive: true })
  writeFileSync(join(domain.root, 'frontend', 'src', 'main.tsx'), 'export {}\n')
  invalidate(domain.id, 'all')
  expect((await getBundle(domain.id))?.extractedAt).not.toBe(marked)
  expect(await fromDisk()).toBe(true)
  // a View's code edited while Studio was closed, after its digest was kept: the next start reads
  // it again, where the entry from before the edit was served until `.domain-studio/.cache` went
  await Bun.sleep(2_100)
  expect(await fromDisk()).toBe(true)
  writeFileSync(join(domain.root, 'frontend', 'src', 'main.tsx'), 'export const board = 1\n')
  invalidate(domain.id, 'all')
  expect((await getBundle(domain.id))?.extractedAt).not.toBe(marked)
  expect(await fromDisk()).toBe(true)
}, 60_000)

test('a change that leaves every input as every answer read it keeps them; one that moves an input drops them', async () => {
  const domain = temporaryDomain()
  writeFileSync(domain.schemaIndex, READABLE_SCHEMA)
  const held = await getBundle(domain.id)
  expect(held?.error).toBeNull()
  const transient = () => {
    // an atomic write's temporary file, at the root and renamed away again
    const temporary = join(domain.root, '_tmp_1_0')
    writeFileSync(temporary, '{}\n')
    renameSync(temporary, join(domain.root, '.domain-studio', 'written.json'))
  }

  transient()
  expect(invalidateIfMoved(domain.id)).toBe(false)
  // a source rewritten as it was
  writeFileSync(domain.schemaIndex, READABLE_SCHEMA)
  expect(invalidateIfMoved(domain.id)).toBe(false)
  expect(await getBundle(domain.id)).toBe(held)
  // dropped and read again, as a refresh does: nothing held, every answer still keyed as it reads
  invalidate(domain.id, 'all')
  transient()
  expect(invalidateIfMoved(domain.id)).toBe(false)

  writeFileSync(join(domain.root, 'actions.ts'), 'export {}\n')
  expect(invalidateIfMoved(domain.id)).toBe(true)
  expect(await getBundle(domain.id)).not.toBe(held)
  // the announcement that followed had every client read again: a write after it is weighed anew
  transient()
  expect(invalidateIfMoved(domain.id)).toBe(false)
}, 60_000)

test('a rebuild announced for a change keeps its build when the watcher weighs that change', async () => {
  const domain = temporaryDomain()
  writeFileSync(domain.schemaIndex, READABLE_SCHEMA)
  const held = await getBundle(domain.id)
  const actions = join(domain.root, 'actions.ts')

  // a switched branch moves a source, and the Studio reads the Domain again and announces it
  writeFileSync(actions, 'export {}\n')
  invalidate(domain.id, 'all')
  const announced: string[] = []
  const rebuilt = rebuildAndAnnounce(domain.id, (event) => announced.push(event.type))
  // the watcher hears the same change while that rebuild runs: every client reads again on its
  // announcement, so there is nothing more to drop, and the files are not read a second time
  expect(invalidateIfMoved(domain.id)).toBe(false)
  await rebuilt
  expect(announced).toEqual(['resolving', 'schema-diff', 'anatomy-diff'])
  const bundle = await getBundle(domain.id)
  expect(bundle).not.toBe(held)
  expect(bundle?.error).toBeNull()
  expect(await getBundle(domain.id)).toBe(bundle)

  // a source that moves after it is weighed as before
  writeFileSync(actions, 'export const moved = 1\n')
  expect(invalidateIfMoved(domain.id)).toBe(true)
}, 60_000)

test('Datasets read while an input differed are dropped once it reads as before again', async () => {
  const domain = temporaryDomain()
  writeFileSync(domain.schemaIndex, READABLE_SCHEMA)
  const actions = join(domain.root, 'actions.ts')
  writeFileSync(actions, 'export const version = 1\n')
  await getBundle(domain.id)

  // the bundle stays held; the Datasets are read from the edit
  writeFileSync(actions, 'export const version = 2\n')
  const edited = await getDatasets(domain.id)
  expect(edited).not.toBeNull()
  // undone before the watcher weighs it: the inputs read as the held bundle's again
  writeFileSync(actions, 'export const version = 1\n')
  expect(invalidateIfMoved(domain.id)).toBe(true)
  expect(await getDatasets(domain.id)).not.toBe(edited)
}, 60_000)

test('a read asked for after an invalidation does not join a build asked for before it', async () => {
  const domain = temporaryDomain()
  writeFileSync(domain.schemaIndex, READABLE_SCHEMA)
  await getBundle(domain.id)
  invalidate(domain.id, 'all')
  const first = getBundle(domain.id, true)
  const joined = getBundle(domain.id)
  invalidate(domain.id, 'all')
  const second = getBundle(domain.id)
  const [early, together, late] = await Promise.all([first, joined, second])
  expect(together).toBe(early)
  expect(late).not.toBe(early)
}, 60_000)
