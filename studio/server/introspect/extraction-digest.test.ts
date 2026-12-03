import { expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  digestExtraction,
  EXTRACTION_SOURCES,
  extractionDigest,
  extractionSource,
} from './extraction-digest'

const SERVER = join(import.meta.dir, '..')

test('each digested source is the text of the module, as it is on disk', () => {
  for (const path of EXTRACTION_SOURCES)
    expect(extractionSource(path)).toBe(readFileSync(join(SERVER, path), 'utf8'))
})

test('every module that reads sources into the overlay is digested', () => {
  const readers = readdirSync(join(SERVER, 'introspect/source-overlay'))
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => `introspect/source-overlay/${name}`)
  expect(readers.length).toBeGreaterThan(0)
  expect(EXTRACTION_SOURCES).toEqual(expect.arrayContaining(readers))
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

test("this program's digest is its own sources under its own runtime", () => {
  expect(extractionDigest()).toMatch(/^[0-9a-f]{64}$/u)
  expect(extractionDigest()).toBe(
    digestExtraction(
      `bun ${Bun.version}`,
      Object.fromEntries(
        EXTRACTION_SOURCES.map((path) => [path, readFileSync(join(SERVER, path), 'utf8')]),
      ),
    ),
  )
})

test('a build carries the sources it digests: built again, elsewhere, it is the same digest', async () => {
  const out = mkdtempSync(join(tmpdir(), 'studio-extraction-build-'))
  try {
    const entry = join(out, 'entry.ts')
    writeFileSync(
      entry,
      `import { extractionDigest } from ${JSON.stringify(join(import.meta.dir, 'extraction-digest.ts'))}\nconsole.log(extractionDigest())\n`,
    )
    const digests: string[] = []
    for (const name of ['first', 'second']) {
      const built = await Bun.build({
        entrypoints: [entry],
        outdir: join(out, name),
        target: 'bun',
      })
      expect(built.success).toBe(true)
      // run from a folder with no source beside it
      const run = Bun.spawnSync([process.execPath, built.outputs[0]!.path], { cwd: out })
      digests.push(run.stdout.toString().trim())
    }
    expect(digests).toEqual([extractionDigest(), extractionDigest()])
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}, 30_000)
