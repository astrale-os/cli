#!/usr/bin/env bun

declare const __ASTRALE_BUNDLED__: true | undefined

export {}

// Source checkouts do not version the generated archive. Ensure it exists before
// loading any CLI module that imports embedded Skills, Studio, or Viewer assets.
// Bundled development artifacts and standalone releases define this constant
// after generating the archive during their build, so they skip this source-only path.
if (typeof __ASTRALE_BUNDLED__ === 'undefined') {
  const { buildEmbeddedAssets } = await import('../scripts/build-embedded-assets')
  await buildEmbeddedAssets({ quiet: true })
} else {
  // A build has no Studio sources on disk: it reads the ones it carries into its extraction digest.
  const [{ carryExtractionSources }, { EXTRACTION_SOURCE_TEXTS }] = await Promise.all([
    import('../studio/server/introspect/extraction-digest'),
    import('../src/generated/extraction-sources'),
  ])
  carryExtractionSources(EXTRACTION_SOURCE_TEXTS)
}

await import('./run')
