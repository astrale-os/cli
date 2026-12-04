import sdk from '@astrale-os/sdk/package.json' with { type: 'json' }
import { expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  digestExtraction,
  EXTRACTION_SOURCES,
  extractionDigest,
  extractionSource,
  extractionSourcesModule,
} from './extraction-digest'

const SERVER = join(import.meta.dir, '..')

test('each digested source is the text of the module, as it is on disk', () => {
  for (const path of EXTRACTION_SOURCES)
    expect(extractionSource(path)).toBe(readFileSync(join(SERVER, path), 'utf8'))
})

test('every module that reads sources into the overlay is digested', () => {
  const readers = readdirSync(join(SERVER, 'introspect/behavior'))
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => `introspect/behavior/${name}`)
  expect(readers.length).toBeGreaterThan(0)
  expect(EXTRACTION_SOURCES).toEqual(
    expect.arrayContaining([...readers, 'introspect/spans.ts', 'introspect/syntax.ts']),
  )
})

test('no module of the program imports a TypeScript source as text', () => {
  // a bundle keeps one module per path: a source imported as text there is no longer the code
  // the program imports from it, whichever import the bundler meets first
  const root = join(SERVER, '../..')
  const textImport = /\bfrom\s+['"]([^'"]+)['"]\s+with\s*\{\s*type:\s*['"]text['"]\s*\}/gu
  const found: string[] = []
  for (const folder of ['bin', 'src', 'studio/server', 'studio/shared', 'studio/client/src'])
    for (const path of new Bun.Glob('**/*.{ts,tsx}').scanSync(join(root, folder)))
      for (const [, specifier] of readFileSync(join(root, folder, path), 'utf8').matchAll(
        textImport,
      ))
        if (!/\.(?:md|txt|css|html|svg|json)$/u.test(specifier!))
          found.push(`${folder}/${path}: ${specifier}`)
  expect(found).toEqual([])
})

test('the digest moves with a source or the runtime, and with nothing else', () => {
  const sources = { 'introspect/extractor.ts': 'read', 'introspect/overlay.ts': 'compose' }
  const digest = digestExtraction('bun 1.4.4', sources)
  // the same extraction, built again or listed in another order
  expect(digestExtraction('bun 1.4.4', { ...sources })).toBe(digest)
  expect(
    digestExtraction('bun 1.4.4', {
      'introspect/overlay.ts': 'compose',
      'introspect/extractor.ts': 'read',
    }),
  ).toBe(digest)
  // another source, another runtime
  expect(
    digestExtraction('bun 1.4.4', { ...sources, 'introspect/overlay.ts': 'composed' }),
  ).not.toBe(digest)
  expect(digestExtraction('bun 1.4.5', sources)).not.toBe(digest)
  // a source's text never runs into its neighbour's
  expect(digestExtraction('bun 1.4.4', { a: 'bc', d: '' })).not.toBe(
    digestExtraction('bun 1.4.4', { a: 'b', d: 'c' }),
  )
})

test("this program's digest is its own sources under its own runtime and SDK", () => {
  expect(extractionDigest()).toMatch(/^[0-9a-f]{64}$/u)
  expect(extractionDigest()).toBe(
    digestExtraction(
      `bun ${Bun.version}\0sdk ${sdk.version}`,
      Object.fromEntries(
        EXTRACTION_SOURCES.map((path) => [path, readFileSync(join(SERVER, path), 'utf8')]),
      ),
    ),
  )
})

test('the module a build carries holds each source as it is on disk', async () => {
  const out = mkdtempSync(join(tmpdir(), 'studio-extraction-sources-'))
  try {
    writeFileSync(join(out, 'sources.ts'), extractionSourcesModule())
    const { EXTRACTION_SOURCE_TEXTS } = (await import(join(out, 'sources.ts'))) as {
      EXTRACTION_SOURCE_TEXTS: Record<string, string>
    }
    expect(Object.keys(EXTRACTION_SOURCE_TEXTS)).toEqual([...EXTRACTION_SOURCES])
    for (const path of EXTRACTION_SOURCES)
      expect(EXTRACTION_SOURCE_TEXTS[path]).toBe(readFileSync(join(SERVER, path), 'utf8'))
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

test('a build carries the sources it digests and runs them as code: built again, elsewhere, it is the same digest', async () => {
  const out = mkdtempSync(join(tmpdir(), 'studio-extraction-build-'))
  const module = (path: string) => JSON.stringify(join(SERVER, path))
  try {
    writeFileSync(join(out, 'sources.ts'), extractionSourcesModule())
    const entry = join(out, 'entry.ts')
    // the program imports the sources it digests as code, as the CLI does
    writeFileSync(
      entry,
      `import { firstExisting } from ${module('introspect/syntax.ts')}
import { classRefKey } from ${module('../shared/schema/identity.ts')}
import { carryExtractionSources, extractionDigest } from ${module('introspect/extraction-digest.ts')}
import { EXTRACTION_SOURCE_TEXTS } from './sources.ts'
carryExtractionSources(EXTRACTION_SOURCE_TEXTS)
console.log(JSON.stringify({ digest: extractionDigest(), code: [typeof firstExisting, typeof classRefKey] }))
`,
    )
    const runs: unknown[] = []
    for (const name of ['first', 'second']) {
      const built = await Bun.build({
        entrypoints: [entry],
        outdir: join(out, name),
        target: 'bun',
      })
      expect(built.logs.map(String)).toEqual([])
      expect(built.success).toBe(true)
      // run from a folder with no source beside it
      const run = Bun.spawnSync([process.execPath, built.outputs[0]!.path], { cwd: out })
      expect(run.stderr.toString()).toBe('')
      runs.push(JSON.parse(run.stdout.toString()))
    }
    const expected = { digest: extractionDigest(), code: ['function', 'function'] }
    expect(runs).toEqual([expected, expected])
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}, 30_000)
