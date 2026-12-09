/**
 * The shipped CLI is a Bun standalone executable, and two regressions only show inside one:
 * - `Bun.resolveSync('#schema', <domainDir>)` answers from source but throws in a
 *   `bun build --compile` binary (1.0.0-beta.60), so discovery silently rejected every
 *   Domain whose definition reaches its Schema through an alias, GRC among them;
 * - nested Bun.build captures the executable's startup cwd for package-import resolution;
 * - a module imported both as text and as code: the executable keeps one of the two, and the
 *   build fails (`No matching export`), as the extraction digest's text imports did;
 * - `Bun.resolveSync` of a package, before any build has resolved packages from its folder,
 *   throws, and every build after it fails to resolve them there: an engine worker's first read
 *   with shared packages failed, and the island read after it as well.
 * A source-mode assertion passes either way. This compiles a tiny CLI cohort that
 * reinvokes itself exactly like `astrale studio` does, and runs it on an on-disk Domain.
 *
 * It compiles with the Bun that runs it, which must be a real one: a standalone executable
 * acting as Bun (`BUN_BE_BUN`, the Astrale Studio shim) carries a program of its own and cannot
 * write another.
 */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { extractionDigest, extractionSourcesModule } from './introspect/extraction-digest'

const directories: string[] = []
afterAll(() => {
  while (directories.length) rmSync(directories.pop()!, { recursive: true, force: true })
})

function directory(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-standalone-'))
  directories.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

/** A Domain that reaches its Schema, and the Schema its Classes, through `#schema`. */
function aliasDomain(): string {
  const root = directory({
    'package.json': JSON.stringify({
      name: 'grc',
      type: 'module',
      imports: { '#schema': './schema/index.ts', '#schema/*': './schema/*.ts' },
    }),
    'astrale.config.ts': `import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain })
`,
    'domain.ts': `import { defineDomain } from '@astrale-os/sdk/domain'
import { schema } from '#schema'
export default defineDomain({ schema, runtime: {} as never })
`,
    'schema/document.ts': `import { classIcon, nodeClass } from '@astrale-os/sdk/schema'
export const Document = nodeClass({ icon: classIcon.neutral, policies: { read: true }, properties: {} })
`,
  })
  writeFileSync(
    join(root, 'schema/index.ts'),
    `import { defineSchema } from '@astrale-os/sdk/schema'
import { Document } from '#schema/document'
if (process.cwd() !== ${JSON.stringify(realpathSync(root))}) throw new Error('Schema evaluated outside its Domain')
export const schema = defineSchema('standalone.extractor.test', { name: 'Test Domain', classes: { Document } })
`,
  )
  const sdk = realpathSync(join(import.meta.dir, '../../node_modules/@astrale-os/sdk'))
  mkdirSync(join(root, 'node_modules/@astrale-os'), { recursive: true })
  symlinkSync(sdk, join(root, 'node_modules/@astrale-os/sdk'), 'dir')
  return root
}

function compileCliCohort(): string {
  if (process.env.BUN_BE_BUN)
    throw new Error(
      `${process.execPath} is a standalone executable acting as Bun (BUN_BE_BUN): it cannot compile another. Run this test with a real Bun ${Bun.version}.`,
    )
  const module = (path: string) => JSON.stringify(join(import.meta.dir, path))
  const build = directory({
    'sources.ts': extractionSourcesModule(),
    'probe.ts': `import { STUDIO_CLI_DESCRIPTOR_ENV } from ${module('cli.ts')}
const [mode, ...args] = process.argv.slice(2)
const print = (value: unknown) => process.stdout.write(JSON.stringify(value))
if (mode === 'digest') {
  const { carryExtractionSources, extractionDigest } = await import(${module('introspect/extraction-digest.ts')})
  const { EXTRACTION_SOURCE_TEXTS } = await import('./sources.ts')
  carryExtractionSources(EXTRACTION_SOURCE_TEXTS)
  print(extractionDigest())
} else if (mode === '__studio-extractor') {
  process.argv.splice(2, 1)
  await import(${module('introspect/extractor.ts')})
} else if (mode === 'discover') {
  const { isDomainDir, resolveDomainEntry, resolveSchemaEntry } = await import(${module('domain/registry.ts')})
  const domain = resolveDomainEntry(args[0]!)
  print({ isDomainDir: isDomainDir(args[0]!), domain, schema: domain && resolveSchemaEntry(args[0]!, domain) })
} else if (mode === 'shared') {
  const { schemaAnswer } = await import(${module('introspect/schema-read.ts')})
  const { SharedPackages } = await import(${module('introspect/shared-packages.ts')})
  const packages = new SharedPackages()
  let again = 0
  const request = { kernel: false, schemaPath: args[0]!, projectRoot: args[1]! }
  const answer = await schemaAnswer(request, { packages, again: async () => void again++ })
  print({ again, held: packages.size, answer })
} else {
  const { runtimeExtract } = await import(${module('introspect/runtime.ts')})
  const { readableDependencies } = await import(${module('domain/dependencies.ts')})
  process.env[STUDIO_CLI_DESCRIPTOR_ENV] = JSON.stringify({ version: 1, executable: process.execPath, args: [] })
  print(await runtimeExtract(args[0]!, readableDependencies(args[1]!)!))
}
`,
  })
  const executable = join(build, 'probe-bin')
  const compiled = Bun.spawnSync([
    process.execPath,
    'build',
    // as a release compiles the CLI (`cli-release.yml`)
    '--compile',
    '--bytecode',
    '--format=esm',
    join(build, 'probe.ts'),
    '--outfile',
    executable,
  ])
  if (!compiled.success) throw new Error(`compiling the probe failed: ${compiled.stderr}`)
  return executable
}

let compiled: string | undefined

/** The probe's printed answer to `args`, run from `cwd`, in a process of its own. */
function run(args: string[], cwd?: string) {
  compiled ??= compileCliCohort()
  const result = Bun.spawnSync([compiled, ...args], { cwd })
  expect(result.stderr.toString()).toBe('')
  return JSON.parse(result.stdout.toString())
}

test('a standalone executable discovers and extracts a Domain wired through #schema', () => {
  const root = aliasDomain()

  // the extraction digest of the executable is the one of its sources on disk
  expect(run(['digest'])).toBe(extractionDigest())
  expect(run(['discover', root])).toEqual({
    isDomainDir: true,
    domain: join(root, 'domain.ts'),
    schema: join(root, 'schema/index.ts'),
  })
  // the Schema resolves its own package imports and is evaluated from the Domain's cwd
  expect(run(['extract', join(root, 'schema/index.ts'), root], root)).toMatchObject({
    ok: true,
    schemaMode: 'canonical-admitted',
    root: { origin: 'standalone.extractor.test' },
    ir: { classes: { Document: { name: 'Document' } } },
  })
}, 120_000)

test('an engine worker in a standalone executable reads its first Domain with shared packages', () => {
  const root = aliasDomain()
  // a fresh process, as a worker's first read: no build has resolved a package before it
  expect(run(['shared', join(root, 'schema/index.ts'), root])).toMatchObject({
    again: 0,
    held: 1,
    answer: {
      ok: true,
      schemaMode: 'canonical-admitted',
      root: { origin: 'standalone.extractor.test' },
      ir: { classes: { Document: { name: 'Document' } } },
    },
  })
}, 120_000)
