#!/usr/bin/env bun

import { extractionSourcesModule } from '@astrale-os/studio/extraction'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildViewer } from './build-viewer'
import {
  embeddedAssetCacheIsCurrent,
  embeddedAssetInputDigest,
  withEmbeddedAssetLock,
  writeEmbeddedAssetCache,
} from './embedded-assets-cache'
import { STUDIO_PACKAGE, studioIsSource } from './studio-package'

type BuildEmbeddedAssetsOptions = {
  force?: boolean
  quiet?: boolean
}

export async function buildEmbeddedAssets(
  options: BuildEmbeddedAssetsOptions = {},
): Promise<'built' | 'current'> {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const expectedBun = (await readFile(new URL('../.bun-version', import.meta.url), 'utf8')).trim()
  if (Bun.version !== expectedBun) {
    throw new Error(
      `embedded assets require Bun ${expectedBun}; received ${Bun.version} (install the version pinned by .bun-version)`,
    )
  }

  return withEmbeddedAssetLock(root, async () => {
    await writeExtractionSources(root)
    const inputDigest = await embeddedAssetInputDigest(root)
    if (!options.force && (await embeddedAssetCacheIsCurrent(root, inputDigest))) {
      if (!options.quiet) console.log(`embedded assets current (${inputDigest.slice(0, 12)})`)
      return 'current'
    }

    await buildViewer({ quiet: options.quiet })
    if (studioIsSource()) buildStudioClient(options)
    else if (!existsSync(join(STUDIO_PACKAGE, 'client', 'dist', 'index.html'))) {
      throw new Error(`${STUDIO_PACKAGE} ships no built Studio client (client/dist/index.html)`)
    }

    const generator = fileURLToPath(new URL('./generate-embedded-assets.ts', import.meta.url))
    const generated = Bun.spawnSync([process.execPath, generator], {
      stdout: options.quiet ? 'ignore' : 'inherit',
      stderr: 'inherit',
    })
    if (generated.exitCode !== 0) throw new Error('embedded asset generation failed')
    await writeEmbeddedAssetCache(root, inputDigest)
    return 'built'
  })
}

/** Build the client of a Studio checkout linked in with `pnpm studio:link`, with its own Vite. */
function buildStudioClient(options: BuildEmbeddedAssetsOptions): void {
  const viteBin = [
    join(STUDIO_PACKAGE, 'node_modules', '.bin', 'vite'),
    join(STUDIO_PACKAGE, '..', 'node_modules', '.bin', 'vite'),
  ].find(existsSync)
  if (!viteBin) {
    throw new Error(`the Studio checkout ${STUDIO_PACKAGE} has no Vite installed (run its install)`)
  }

  if (!options.quiet) console.log(`building the Studio client of ${STUDIO_PACKAGE} (vite build)…`)
  const studio = Bun.spawnSync([viteBin, 'build'], {
    cwd: STUDIO_PACKAGE,
    stdout: options.quiet ? 'ignore' : 'inherit',
    stderr: 'inherit',
  })
  if (studio.exitCode !== 0) throw new Error('studio client build failed')
  // the cloud Studio's page for a folder (`astrale studio`), built beside the local one's
  if (existsSync(join(STUDIO_PACKAGE, 'vite.folder.config.ts'))) {
    const folder = Bun.spawnSync([viteBin, 'build', '-c', 'vite.folder.config.ts'], {
      cwd: STUDIO_PACKAGE,
      stdout: options.quiet ? 'ignore' : 'inherit',
      stderr: 'inherit',
    })
    if (folder.exitCode !== 0) throw new Error('studio folder client build failed')
  }
}

/**
 * The Studio's extraction sources, as a build carries them (`extractionSourcesModule`). Written on
 * every run, apart from the assets' cache: a source edited since moves the digest of the next
 * build, and rebuilds nothing else. Left alone when it already says the same.
 */
async function writeExtractionSources(root: string): Promise<void> {
  const output = join(root, 'src', 'generated', 'extraction-sources.ts')
  const text = extractionSourcesModule()
  if ((await readFile(output, 'utf8').catch(() => '')) === text) return
  await mkdir(dirname(output), { recursive: true })
  const staged = `${output}.${process.pid}.next`
  await writeFile(staged, text)
  await rename(staged, output)
}

if (import.meta.main) await buildEmbeddedAssets({ force: process.argv.includes('--force') })
