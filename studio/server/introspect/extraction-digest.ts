/**
 * What reads a Domain into a Schema bundle, as one digest: the sources of the extraction and of
 * the overlay, and the runtime that runs them. Each source is imported as text, so the digest is
 * the same whether the sources are on disk (`bun`, `astrale studio --dev`) or bundled into the
 * standalone executable. It moves only when one of them does: another build of the same sources,
 * a new desktop sidecar say, reads every bundle it has read before from the cache.
 *
 * A module that reads sources into the bundle belongs here; the test holds every module of
 * `source-overlay/` to it.
 */
import { createHash } from 'node:crypto'

import * as dependenciesContract from '../../shared/contracts/dependencies' with { type: 'text' }
import * as schemaContract from '../../shared/contracts/schema' with { type: 'text' }
import * as schemaIdentity from '../../shared/schema/identity' with { type: 'text' }
import * as dependencies from '../domain/dependencies' with { type: 'text' }
import * as registry from '../domain/registry' with { type: 'text' }
import * as baseline from '../state/baseline' with { type: 'text' }
import * as bundle from './bundle' with { type: 'text' }
import * as cache from './cache' with { type: 'text' }
import * as canonicalSchema from './canonical-schema' with { type: 'text' }
import * as dependencyFootprint from './dependency-footprint' with { type: 'text' }
import * as extractor from './extractor' with { type: 'text' }
import * as hash from './hash' with { type: 'text' }
import * as island from './island' with { type: 'text' }
import * as overlay from './overlay' with { type: 'text' }
import * as readFailure from './read-failure' with { type: 'text' }
import * as runtime from './runtime' with { type: 'text' }
import * as overlayDefinitions from './source-overlay/definitions' with { type: 'text' }
import * as overlayFlow from './source-overlay/flow' with { type: 'text' }
import * as overlayHandlers from './source-overlay/handlers' with { type: 'text' }
import * as overlayInputs from './source-overlay/inputs' with { type: 'text' }
import * as overlayIntegrations from './source-overlay/integrations' with { type: 'text' }
import * as overlayKernelCalls from './source-overlay/kernel-calls' with { type: 'text' }
import * as overlayProject from './source-overlay/project' with { type: 'text' }
import * as overlaySpans from './source-overlay/spans' with { type: 'text' }

/** Each source, by its path from `studio/server`, as the namespace its text import gives. */
const SOURCES: Readonly<Record<string, unknown>> = {
  'introspect/cache.ts': cache,
  'domain/registry.ts': registry,
  'domain/dependencies.ts': dependencies,
  'introspect/read-failure.ts': readFailure,
  'introspect/bundle.ts': bundle,
  'introspect/runtime.ts': runtime,
  'introspect/extractor.ts': extractor,
  'introspect/island.ts': island,
  'introspect/canonical-schema.ts': canonicalSchema,
  'introspect/dependency-footprint.ts': dependencyFootprint,
  'introspect/overlay.ts': overlay,
  'introspect/hash.ts': hash,
  'state/baseline.ts': baseline,
  '../shared/contracts/schema.ts': schemaContract,
  '../shared/contracts/dependencies.ts': dependenciesContract,
  '../shared/schema/identity.ts': schemaIdentity,
  'introspect/source-overlay/definitions.ts': overlayDefinitions,
  'introspect/source-overlay/flow.ts': overlayFlow,
  'introspect/source-overlay/handlers.ts': overlayHandlers,
  'introspect/source-overlay/inputs.ts': overlayInputs,
  'introspect/source-overlay/integrations.ts': overlayIntegrations,
  'introspect/source-overlay/kernel-calls.ts': overlayKernelCalls,
  'introspect/source-overlay/project.ts': overlayProject,
  'introspect/source-overlay/spans.ts': overlaySpans,
}

/** The sources digested, by their path from `studio/server`. */
export const EXTRACTION_SOURCES: readonly string[] = Object.keys(SOURCES)

/** The text of one digested source, as this program carries it. */
export function extractionSource(path: string): string {
  const text = (SOURCES[path] as { default?: unknown } | undefined)?.default
  if (typeof text !== 'string') throw new Error(`${path} is not an extraction source read as text`)
  return text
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

let own: string | undefined

/** This program's extraction: its sources and the runtime running it. */
export function extractionDigest(): string {
  own ??= digestExtraction(
    process.versions.bun === undefined ? `node ${process.version}` : `bun ${process.versions.bun}`,
    Object.fromEntries(EXTRACTION_SOURCES.map((path) => [path, extractionSource(path)])),
  )
  return own
}
