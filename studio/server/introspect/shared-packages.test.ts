import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { installedSdkExport } from './island'
import { schemaAnswer } from './schema-read'
import { SharedPackages } from './shared-packages'

const home = process.cwd()
const roots: string[] = []
afterEach(() => {
  process.chdir(home)
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true })
})

const sdk = realpathSync(join(import.meta.dir, '../../../node_modules/@astrale-os/sdk'))
const zod = dirname(realpathSync(Bun.resolveSync('zod/package.json', sdk)))

/** A folder of Domains that share one install: the repository's SDK and zod, and `local`. */
function install(): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-shared-packages-'))
  roots.push(root)
  writeFileSync(join(root, 'package.json'), '{"type":"module"}\n')
  mkdirSync(join(root, 'node_modules', '@astrale-os'), { recursive: true })
  symlinkSync(sdk, join(root, 'node_modules', '@astrale-os', 'sdk'), 'dir')
  symlinkSync(zod, join(root, 'node_modules', 'zod'), 'dir')
  mkdirSync(join(root, 'node_modules', 'local'))
  writeFileSync(
    join(root, 'node_modules', 'local', 'package.json'),
    '{"name":"local","type":"module","exports":"./index.js"}\n',
  )
  writeFileSync(join(root, 'node_modules', 'local', 'index.js'), `export const title = 'one'\n`)
  return root
}

interface Read {
  readonly root: string
  readonly schemaPath: string
}

/** A Domain of that install, whose `schema/index.ts` is `source`. */
function domain(root: string, name: string, source: string): Read {
  const schemaPath = join(root, name, 'schema', 'index.ts')
  mkdirSync(dirname(schemaPath), { recursive: true })
  writeFileSync(schemaPath, source)
  return { root, schemaPath }
}

/** A Schema whose method takes a zod input, zod imported by `zodImport`. */
const schema = (origin: string, zodImport = `import { z } from 'zod'`, more = '') => `
  import { classIcon, defineSchema, method, nodeClass, valueSchema } from '@astrale-os/sdk/schema'
  ${zodImport}
  ${more}
  const Note = nodeClass({
    icon: classIcon.neutral,
    policies: { read: true },
    properties: { title: valueSchema<string>()({ type: 'string' }) },
    methods: {
      pin: method({
        auth: 'authenticated',
        input: z.object({ at: z.number() }),
        output: valueSchema<boolean>()({ type: 'boolean' }),
      }),
    },
  })
  export const schema = defineSchema('${origin}', { name: 'Notes', classes: { Note } })
`

async function evaluate(shared: SharedPackages, read: Read) {
  try {
    return await shared.evaluate({
      projectRoot: read.root,
      authoredPath: read.schemaPath,
      sdkPath: await installedSdkExport(read.root, './schema'),
    })
  } finally {
    process.chdir(home)
  }
}

/**
 * The answer of a read with `shared`, how many times it was begun again as an island, and the
 * answer of the same read as an island reads it.
 */
async function answers(shared: SharedPackages, read: Read) {
  const request = { kernel: false as const, schemaPath: read.schemaPath, projectRoot: read.root }
  const settled = async (answer: Promise<Record<string, unknown>>) => {
    try {
      return await answer
    } catch (error) {
      return { threw: (error as Error).message }
    } finally {
      process.chdir(home)
    }
  }
  let again = 0
  const withShared = await settled(
    schemaAnswer(request, { packages: shared, again: async () => void again++ }),
  )
  return { withShared, again, asIsland: await settled(schemaAnswer(request)) }
}

test('the Domains of one install read with one SDK and one zod, and answer as an island does', async () => {
  const root = install()
  const reads = [
    domain(root, 'named', schema('named.shared.test')),
    domain(root, 'namespace', schema('namespace.shared.test', `import * as z from 'zod'`)),
    domain(root, 'default', schema('default.shared.test', `import z from 'zod'`)),
  ]
  const shared = new SharedPackages()

  // one at a time, as an engine worker reads them
  const evaluated = []
  for (const read of reads) evaluated.push(await evaluate(shared, read))
  for (const other of evaluated) expect(other.sdk).toBe(evaluated[0]!.sdk)
  expect(shared.size).toBe(1)

  for (const read of reads) {
    const { withShared, again, asIsland } = await answers(shared, read)
    expect(withShared).toMatchObject({ ok: true, schemaMode: 'canonical-admitted' })
    expect(again).toBe(0)
    expect(withShared).toEqual(asIsland)
  }
})

test('a Domain that imports a package the set lacks reads them all again, together', async () => {
  const root = install()
  const notes = domain(root, 'notes', schema('notes.shared.test'))
  const titled = domain(
    root,
    'titled',
    schema('titled.shared.test', undefined, `export * from 'local'`),
  )
  const shared = new SharedPackages()

  const before = await evaluate(shared, notes)
  const grown = await evaluate(shared, titled)
  expect(grown.authored.title).toBe('one')
  expect(grown.sdk).not.toBe(before.sdk)
  // the install's Domains now share the grown set
  expect((await evaluate(shared, notes)).sdk).toBe(grown.sdk)
  expect(shared.size).toBe(1)

  // a package whose file changed is read again
  writeFileSync(join(root, 'node_modules', 'local', 'index.js'), `export const title = 'second'\n`)
  const changed = await evaluate(shared, titled)
  expect(changed.authored.title).toBe('second')
  expect(changed.sdk).not.toBe(grown.sdk)
})

test('a name the installed SDK does not export fails as an island fails, the bundler naming it', async () => {
  const root = install()
  const future = domain(
    root,
    'future',
    `import { defineSchema, domainIconFromTheFuture } from '@astrale-os/sdk/schema'
export const schema = defineSchema('future.shared.test', { name: 'Test', icon: domainIconFromTheFuture })
`,
  )
  const shared = new SharedPackages()
  await expect(evaluate(shared, future)).rejects.toThrow('does not export domainIconFromTheFuture')

  const { withShared, again, asIsland } = await answers(shared, future)
  expect(again).toBe(1)
  expect(withShared).toEqual(asIsland)
  expect(withShared).toMatchObject({ threw: expect.stringContaining('No matching export') })
})

test('a package taken other than by an import statement is read as an island reads it', async () => {
  const root = install()
  const required = domain(
    root,
    'required',
    schema('required.shared.test', undefined, `export const late = () => require('local')`),
  )
  const shared = new SharedPackages()
  await expect(evaluate(shared, required)).rejects.toThrow('local is taken by require-call')

  const { withShared, again, asIsland } = await answers(shared, required)
  expect(again).toBe(1)
  expect(withShared).toMatchObject({ ok: true })
  expect(withShared).toEqual(asIsland)
})
