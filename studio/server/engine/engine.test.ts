import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { StudioSchemaBundle } from '../../shared/contracts/schema'
import type { DomainHandle } from '../domain/registry'

import { buildBundle, readPlan } from '../introspect/bundle'
import { runtimeExtract } from '../introspect/runtime'
import { engineSize, poolSize, WORKER_BUDGET_BYTES } from './capacity'
import { EnginePool } from './pool'

const WORKER = join(import.meta.dir, 'worker.ts')
const SDK = realpathSync(join(import.meta.dir, '../../../node_modules/@astrale-os/sdk'))

const roots: string[] = []
const pools: EnginePool[] = []
afterEach(() => {
  for (const pool of pools.splice(0)) pool.stop()
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true })
})

function enginePool(
  options: { size?: number; analysesPerWorker?: number; aloneMs?: number } = {},
): EnginePool {
  const pool = new EnginePool({ command: [process.execPath, WORKER], size: 1, ...options })
  pools.push(pool)
  return pool
}

const SCHEMA = `
  import { classIcon, core, defineSchema, nodeClass, view } from '@astrale-os/sdk/schema'
  const Named = nodeClass({ icon: classIcon.neutral, inheritance: 'open', policies: { read: true }, properties: {} })
  export const DirectorySchema = defineSchema('directory.engine.test', { name: 'Directory',
    classes: { Named },
  })
  const Document = nodeClass({ extends: [Named], icon: classIcon.neutral, policies: { read: true }, properties: {} })
  const welcome = core.node(Document, {})
  export const schema = defineSchema('documents.engine.test', { name: 'Documents',
    dependencies: { directory: DirectorySchema },
    classes: { Document },
    views: { editor: view({ description: 'Edit documents.' }) },
    core: { nodes: { welcome } },
  })
`

/** A Domain whose Schema is `schema`, with this checkout's SDK installed unless `installed` is false. */
function fixture(schema: string, { installed = true } = {}): DomainHandle {
  const root = mkdtempSync(join(tmpdir(), 'studio-engine-'))
  roots.push(root)
  mkdirSync(join(root, 'schema'), { recursive: true })
  writeFileSync(join(root, 'package.json'), '{"type":"module"}\n')
  writeFileSync(join(root, 'astrale.config.ts'), 'export default {}\n')
  if (installed) {
    const scope = join(root, 'node_modules', '@astrale-os')
    mkdirSync(scope, { recursive: true })
    symlinkSync(SDK, join(scope, 'sdk'), 'dir')
  }
  const schemaIndex = join(root, 'schema/index.ts')
  writeFileSync(schemaIndex, schema)
  const domainFile = join(root, 'domain.ts')
  writeFileSync(domainFile, `throw new Error('Domain definition entry was imported')\n`)
  return {
    id: `engine-test-${roots.length}`,
    root,
    configFile: join(root, 'astrale.config.ts'),
    domainFile,
    schemaDirName: 'schema',
    schemaDir: join(root, 'schema'),
    schemaIndex,
  }
}

/** A bundle as the Studio serves and caches it, but for when it was read. */
function served(bundle: StudioSchemaBundle): string {
  return JSON.stringify({ ...bundle, extractedAt: null })
}

const CASES: Record<string, () => DomainHandle> = {
  admitted: () => fixture(SCHEMA),
  'an export the installed SDK lacks': () =>
    fixture(
      `import { defineSchema, domainIconFromTheFuture } from '@astrale-os/sdk/schema'
export const schema = defineSchema('documents.engine.test', { name: 'Test', icon: domainIconFromTheFuture })
`,
    ),
  'a syntax error': () => fixture(`export const schema = {\n  name: 'Test',,\n}\n`),
  'a throw while evaluating': () =>
    fixture(
      `function load() {\n  throw new Error('the Schema refuses')\n}\nexport const schema = load()\n`,
    ),
  'no Schema exported': () => fixture(`export const notASchema = 1\n`),
  'dependencies not installed': () => fixture(SCHEMA, { installed: false }),
  'a Schema that writes on stdout': () => fixture(`console.log('hello')\n${SCHEMA}`),
  // read with the worker's shared packages first, then again as an island
  'a Schema that writes on stdout, then throws': () =>
    fixture(
      `import { defineSchema } from '@astrale-os/sdk/schema'
console.log('hello')
function load() {
  throw new Error('the Schema refuses')
}
export const schema = load() ?? defineSchema('documents.engine.test', { name: 'Test' })
`,
    ),
}

test('a worker reused across Domains builds each bundle the island host builds, byte for byte', async () => {
  const pool = enginePool()
  for (const [name, make] of Object.entries(CASES)) {
    const handle = make()
    const island = await buildBundle(handle)
    const engine = await pool.analyse(handle, readPlan(handle), { timeoutMs: 60_000 })
    expect({ name, bundle: served(engine) }).toEqual({ name, bundle: served(island) })
  }
  // one worker read them all
  expect(pool.running).toBe(1)
}, 180_000)

test('a Schema read past its deadline fails as an island cut short does, and the next read is served', async () => {
  const looping = fixture(`while (true) {}\nexport const schema = 1\n`)
  const pool = enginePool()
  const phases: string[] = []
  const late = await pool.analyse(looping, readPlan(looping), {
    timeoutMs: 1_500,
    onPhase: (phase) => phases.push(phase),
  })
  const island = await runtimeExtract(
    looping.schemaIndex,
    (readPlan(looping) as { dependencies: never }).dependencies,
    1_500,
  )
  if (island.ok) throw new Error('the island should have been cut short')
  expect(late.error).toEqual(island.failure)
  expect(phases).toEqual(['schema', 'overlay'])

  const admitted = fixture(SCHEMA)
  const next = await pool.analyse(admitted, readPlan(admitted), { timeoutMs: 60_000 })
  expect(next.schemaMode).toBe('canonical-admitted')
}, 120_000)

test('a Schema that ends its process is read as an island that answered nothing', async () => {
  const exiting = fixture(`process.exit(3)\nexport const schema = 1\n`)
  const pool = enginePool()
  const engine = await pool.analyse(exiting, readPlan(exiting), { timeoutMs: 60_000 })
  expect(served(engine)).toBe(served(await buildBundle(exiting)))
  expect(engine.error?.message).toContain('its reader produced no output')
}, 120_000)

test('a worker past its analyses is replaced, and the pool runs no more workers than its size', async () => {
  const pool = enginePool({ size: 2, analysesPerWorker: 1 })
  const handles = [fixture(SCHEMA), fixture(SCHEMA), fixture(SCHEMA)]
  const bundles = await Promise.all(
    handles.map((handle) => pool.analyse(handle, readPlan(handle), { timeoutMs: 60_000 })),
  )
  expect(bundles.map((bundle) => bundle.schemaMode)).toEqual([
    'canonical-admitted',
    'canonical-admitted',
    'canonical-admitted',
  ])
  expect(pool.running).toBeLessThanOrEqual(2)
}, 120_000)

test('a pool that runs no worker reads its first Domain alone, then starts the others', async () => {
  const pool = enginePool({ size: 3 })
  const [first, ...rest] = [fixture(SCHEMA), fixture(SCHEMA), fixture(SCHEMA), fixture(SCHEMA)]
  // what runs beside the first Domain, at each phase of its analysis
  const beside: number[] = []
  const bundles = Promise.all([
    pool.analyse(first!, readPlan(first!), {
      timeoutMs: 60_000,
      onPhase: () => beside.push(pool.running),
    }),
    ...rest.map((handle) => pool.analyse(handle, readPlan(handle), { timeoutMs: 60_000 })),
  ])
  expect(pool.running).toBe(1)
  expect((await bundles).map((bundle) => bundle.schemaMode)).toEqual(
    Array(4).fill('canonical-admitted'),
  )
  expect(beside).toEqual([1, 1])
  expect(pool.running).toBe(3)
}, 120_000)

test('a first Domain whose read hangs holds the others back only for a while', async () => {
  const pool = enginePool({ size: 2, aloneMs: 500 })
  const looping = fixture(`while (true) {}\nexport const schema = 1\n`)
  const admitted = fixture(SCHEMA)
  let hung = true
  const settled = () => (hung = false)
  void pool.analyse(looping, readPlan(looping), { timeoutMs: 60_000 }).then(settled, settled)
  const next = await pool.analyse(admitted, readPlan(admitted), { timeoutMs: 60_000 })
  expect(next.schemaMode).toBe('canonical-admitted')
  expect(hung).toBe(true)
  expect(pool.running).toBe(2)
}, 120_000)

test('a stopped pool refuses what waits and what is asked', async () => {
  const pool = enginePool()
  const handle = fixture(SCHEMA)
  const waiting = pool.analyse(handle, readPlan(handle), { timeoutMs: 60_000 })
  pool.stop()
  await expect(waiting).rejects.toThrow('the engine has stopped')
  await expect(pool.analyse(handle, readPlan(handle), { timeoutMs: 60_000 })).rejects.toThrow(
    'the engine has stopped',
  )
})

test('the pool runs a worker per two cores, four at most, within the memory available, one at least', () => {
  expect(poolSize(4, 64 * WORKER_BUDGET_BYTES)).toBe(2)
  expect(poolSize(7, 64 * WORKER_BUDGET_BYTES)).toBe(3)
  expect(poolSize(16, 64 * WORKER_BUDGET_BYTES)).toBe(4)
  expect(poolSize(16, 2.5 * WORKER_BUDGET_BYTES)).toBe(2)
  expect(poolSize(1, 64 * WORKER_BUDGET_BYTES)).toBe(1)
  expect(poolSize(8, 0)).toBe(1)
  // a width asked for is taken as is; the island host reads two at once
  expect(engineSize({ DOMAIN_STUDIO_CONCURRENCY: '3' })).toBe(3)
  expect(engineSize({ DOMAIN_STUDIO_ENGINE: 'island' })).toBe(2)
  expect(engineSize({})).toBeGreaterThanOrEqual(1)
})
