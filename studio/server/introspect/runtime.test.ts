import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DomainHandle } from '../domain/registry'

import { readableDependencies } from '../domain/dependencies'
import { buildBundle } from './bundle'
import { renderFingerprintOf } from './hash'
import { runtimeExtract } from './runtime'

const roots: string[] = []
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true })
})

function currentFixture(): DomainHandle {
  const root = mkdtempSync(join(tmpdir(), 'studio-canonical-runtime-'))
  roots.push(root)
  mkdirSync(join(root, 'schema'), { recursive: true })
  writeFileSync(join(root, 'package.json'), '{"type":"module"}\n')
  writeFileSync(join(root, 'astrale.config.ts'), 'export default {}\n')
  const sdk = realpathSync(join(import.meta.dir, '../../../node_modules/@astrale-os/sdk'))
  const scope = join(root, 'node_modules', '@astrale-os')
  mkdirSync(scope, { recursive: true })
  symlinkSync(sdk, join(scope, 'sdk'), 'dir')
  const schemaIndex = join(root, 'schema/index.ts')
  const domainFile = join(root, 'domain.ts')
  writeFileSync(
    schemaIndex,
    `
      import { classIcon, core, defineSchema, nodeClass, view } from '@astrale-os/sdk/schema'
      const Named = nodeClass({ icon: classIcon.neutral, inheritance: 'open', policies: { read: true }, properties: {} })
      export const DirectorySchema = defineSchema('directory.runtime.test', { name: 'Test Domain',
        classes: { Named },
      })
      const Document = nodeClass({ extends: [Named], icon: classIcon.neutral, policies: { read: true }, properties: {} })
      const welcome = core.node(Document, {})
      export const schema = defineSchema('documents.runtime.test', { name: 'Test Domain',
        dependencies: { directory: DirectorySchema },
        classes: { Document },
        views: { editor: view({ description: 'Edit documents.' }) },
        core: { nodes: { welcome } },
      })
    `,
  )
  writeFileSync(domainFile, `throw new Error('Domain definition entry was imported')\n`)
  return {
    id: 'documents-runtime-test',
    root,
    configFile: join(root, 'astrale.config.ts'),
    domainFile,
    schemaDirName: 'schema',
    schemaDir: join(root, 'schema'),
    schemaIndex,
  }
}

test('the authored SDK admits the Schema; the bundle carries its revision, Core and imports', async () => {
  const handle = currentFixture()
  const extracted = await runtimeExtract(handle.schemaIndex, readableDependencies(handle.root)!)
  if (!extracted.ok) throw new Error(extracted.failure.message)
  expect(extracted).toMatchObject({
    ok: true,
    schemaMode: 'canonical-admitted',
    root: { format: 'astrale.dsl', version: 'v1', origin: 'documents.runtime.test' },
    ir: {
      domain: 'documents.runtime.test',
      views: { editor: { name: 'editor', description: 'Edit documents.' } },
      importsByKey: {
        'directory.runtime.test:class.Named': {
          ref: { origin: 'directory.runtime.test', kind: 'class', name: 'Named' },
        },
      },
    },
  })
  expect(extracted.revision).toMatch(/^sha256:[0-9a-f]{64}$/)
  // the admitted Bundle's closure travels with the root: the dependency's own document
  expect(extracted.closure).toMatchObject([
    { format: 'astrale.dsl', version: 'v1', origin: 'directory.runtime.test' },
  ])

  // the DSL revision travels as is, while the render identity stays separate
  const built = await buildBundle(handle)
  expect(built.schemaRoot).toEqual(extracted.root)
  expect(built.schemaClosure).toEqual(extracted.closure!)
  expect(built.schemaRevision).toBe(extracted.revision!)
  expect(built.renderFingerprint).toBe(renderFingerprintOf(extracted.root))
  expect(built.renderFingerprint).not.toBe(renderFingerprintOf(extracted.ir))
})

for (const [fixture, origin] of [
  ['fixture', 'crm.studio-demo.astrale.ai'],
  ['fixture/peer', 'ops.studio-demo.astrale.ai'],
] as const) {
  test(`the browser ${fixture} is admitted by its actual installed SDK before serving Studio`, async () => {
    const root = join(import.meta.dir, '../../e2e', fixture)
    const extracted = await runtimeExtract(
      join(root, 'schema/index.ts'),
      readableDependencies(root)!,
    )
    if (!extracted.ok) throw new Error(extracted.failure.message)
    expect(extracted).toMatchObject({
      ok: true,
      schemaMode: 'canonical-admitted',
      root: { format: 'astrale.dsl', version: 'v1', origin },
      ir: { domain: origin },
    })
    expect(extracted.revision).toMatch(/^sha256:[0-9a-f]{64}$/)
  })
}

test('an installed SDK that lacks what the Domain imports is a dependency failure, never raw text', async () => {
  const handle = currentFixture()
  // the Domain was written against a newer SDK than the one installed
  writeFileSync(
    handle.schemaIndex,
    `import { defineSchema, domainIconFromTheFuture } from '@astrale-os/sdk/schema'
export const schema = defineSchema('documents.runtime.test', { name: 'Test', icon: domainIconFromTheFuture })
`,
  )
  const extracted = await runtimeExtract(handle.schemaIndex, readableDependencies(handle.root)!)
  if (extracted.ok) throw new Error('the read should have failed')
  expect(extracted.failure).toMatchObject({
    kind: 'dependencies',
    message:
      'The installed @astrale-os/sdk does not export "domainIconFromTheFuture", which the Domain imports.',
  })
  expect(extracted.failure.details).toContain('No matching export')
})

test('a mistake in the Domain’s own sources is a source failure, placed in its file', async () => {
  const handle = currentFixture()
  writeFileSync(handle.schemaIndex, `export const schema = {\n  name: 'Test',,\n}\n`)
  const extracted = await runtimeExtract(handle.schemaIndex, readableDependencies(handle.root)!)
  if (extracted.ok) throw new Error('the read should have failed')
  expect(extracted.failure).toMatchObject({ kind: 'source', file: 'schema/index.ts' })
  expect(extracted.failure.message).toStartWith('schema/index.ts:2: ')
})
