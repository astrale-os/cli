/**
 * What reads a Domain into a Schema bundle, as one digest: the sources of the extraction and of
 * the overlay, and the runtime that runs them. The digest is of each source's text, so it is the
 * same whether the sources are on disk (`bun`, `astrale studio --dev`) or carried by a build of
 * the CLI. It moves only when one of them does: another build of the same sources, a new desktop
 * sidecar say, reads every bundle it has read before from the cache.
 *
 * A program run from source reads the sources from disk. A build has none on disk: it carries
 * their text in a module of its own (`extractionSourcesModule`, which the embedded-assets step
 * writes to `src/generated/extraction-sources.ts`), and its entry hands them over
 * (`carryExtractionSources`) before anything asks for the digest. The text is never imported from
 * the sources themselves: a bundle keeps one module per path, so a source imported as text there
 * stops being the code the program imports from it.
 *
 * A module that reads sources into the bundle belongs here; the test holds every module of
 * `behavior/` to it. The SDK that reads a Domain's code (`@astrale-os/sdk/analysis`) is digested
 * by its version, with the runtime. The version is read from the SDK's manifest, never from the
 * analysis: every start of the CLI imports this module, and the analysis loads TypeScript.
 */
import sdk from '@astrale-os/sdk/package.json' with { type: 'json' }
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

/** The sources digested, by their path from `studio/server`. */
export const EXTRACTION_SOURCES: readonly string[] = [
  'introspect/cache.ts',
  'introspect/inputs.ts',
  'domain/registry.ts',
  'domain/dependencies.ts',
  'introspect/read-failure.ts',
  'introspect/bundle.ts',
  'introspect/runtime.ts',
  'introspect/extractor.ts',
  'introspect/schema-read.ts',
  'introspect/island.ts',
  'engine/pool.ts',
  'engine/worker.ts',
  'introspect/canonical-schema.ts',
  'introspect/dependency-footprint.ts',
  'introspect/overlay.ts',
  'introspect/environment.ts',
  'introspect/requirements.ts',
  'introspect/hash.ts',
  'state/baseline.ts',
  '../shared/contracts/schema.ts',
  '../shared/contracts/dependencies.ts',
  '../shared/schema/identity.ts',
  'introspect/behavior/classes.ts',
  'introspect/behavior/overlay.ts',
  'introspect/behavior/quotes.ts',
  'introspect/behavior/read.ts',
  'introspect/behavior/words.ts',
  'introspect/spans.ts',
  'introspect/syntax.ts',
  'source/release.ts',
]

/** The sources a build carries, once its entry handed them over. */
let carried: Readonly<Record<string, string>> | undefined
let own: string | undefined

/** Hand over the sources a build carries: this program then reads them, and never the disk. */
export function carryExtractionSources(sources: Readonly<Record<string, string>>): void {
  carried = sources
  own = undefined
}

/** The text of one digested source, as this program has it. */
export function extractionSource(path: string): string {
  if (!EXTRACTION_SOURCES.includes(path)) throw new Error(`${path} is not an extraction source`)
  if (carried === undefined) return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const text = carried[path]
  if (typeof text !== 'string') throw new Error(`this build does not carry ${path}`)
  return text
}

/** The module a build carries the sources in, each as it is on disk now. */
export function extractionSourcesModule(): string {
  const texts = EXTRACTION_SOURCES.map(
    (path) =>
      `  ${JSON.stringify(path)}: ${JSON.stringify(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'))},`,
  )
  return [
    '// Generated from studio/server/introspect/extraction-digest.ts. Do not edit.',
    'export const EXTRACTION_SOURCE_TEXTS: Readonly<Record<string, string>> = {',
    ...texts,
    '}',
    '',
  ].join('\n')
}

/** The digest of `sources` run by `runtime`. */
export function digestExtraction(
  runtime: string,
  sources: Readonly<Record<string, string>>,
): string {
  const digest = createHash('sha256')
  digest.update(`domain-studio-extraction\0${runtime}\0`)
  for (const [path, text] of Object.entries(sources).sort(([a], [b]) => a.localeCompare(b)))
    digest.update(`${path}\0${text.length}\0${text}\0`)
  return digest.digest('hex')
}

/** This program's extraction: its sources and the runtime running it, with the SDK's reading. */
export function extractionDigest(): string {
  own ??= digestExtraction(
    `${process.versions.bun === undefined ? `node ${process.version}` : `bun ${process.versions.bun}`}\0sdk ${sdk.version}`,
    Object.fromEntries(EXTRACTION_SOURCES.map((path) => [path, extractionSource(path)])),
  )
  return own
}
