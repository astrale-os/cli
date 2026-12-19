#!/usr/bin/env bun

declare const __ASTRALE_BUNDLED__: true | undefined

import { installClientHeaders } from '../src/lib/client-headers'

// First, before any module captures it: every request names this CLI and its version.
installClientHeaders()

// The CLI's own child processes (`internal-modes.ts`) skip the asset check and the command program.
const { internalMode } = await import('./internal-modes')
const internal = internalMode()

// Source checkouts do not version the generated archive. Ensure it exists before
// loading any CLI module that imports embedded Skills, Studio, or Viewer assets.
// Bundled development artifacts and standalone releases define this constant
// after generating the archive during their build, so they skip this source-only path.
if (typeof __ASTRALE_BUNDLED__ === 'undefined') {
  if (!internal) {
    const { buildEmbeddedAssets } = await import('../scripts/build-embedded-assets')
    await buildEmbeddedAssets({ quiet: true })
  }
} else {
  // A build has no Studio sources on disk: it reads the ones it carries into its extraction digest.
  const [{ carryExtractionSources }, { EXTRACTION_SOURCE_TEXTS }] = await Promise.all([
    import('@astrale-os/studio/extraction'),
    import('../src/generated/extraction-sources'),
  ])
  carryExtractionSources(EXTRACTION_SOURCE_TEXTS)
}

if (typeof __ASTRALE_BUNDLED__ !== 'undefined' && !internal) {
  // A release updated by an older CLI never wrote git-remote-astrale: write it beside this binary
  // once, so `git clone astrale::...` works without a second update.
  const { ensureHelperBesideExecutable } = await import('../src/git-remote/install')
  await ensureHelperBesideExecutable(process.execPath).catch(() => undefined)
}

if (internal) await internal()
else await import('./run')
