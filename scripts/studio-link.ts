#!/usr/bin/env bun
/**
 * Link a Studio checkout in place of the `@astrale-os/studio` the CLI installs, for local work on
 * both at once: `pnpm studio:link <checkout>`, and `pnpm studio:unlink` to go back to the installed
 * package. The CLI then runs the checkout's sources, and `assets:ensure` builds and embeds its client.
 * The checkout must be installed (its own `pnpm install`), for its sources import its dependencies.
 *
 * The link replaces pnpm's own (`node_modules/@astrale-os/studio`); the target it replaced is kept
 * beside it, so that unlinking restores it. An install over a link restores the package too.
 */
import { existsSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const installed = join(root, 'node_modules', '@astrale-os', 'studio')
const record = join(root, 'node_modules', '.astrale-studio-link.json')

type LinkRecord = { installed: string; linked: string }

function readRecord(): LinkRecord | undefined {
  try {
    return JSON.parse(readFileSync(record, 'utf8')) as LinkRecord
  } catch {
    return undefined
  }
}

function replaceLink(target: string): void {
  rmSync(installed, { force: true })
  symlinkSync(target, installed)
}

async function link(checkout: string): Promise<void> {
  const studio = realpathSync(resolve(checkout))
  const manifest = JSON.parse(readFileSync(join(studio, 'package.json'), 'utf8')) as {
    name?: string
  }
  if (manifest.name !== '@astrale-os/studio') {
    throw new Error(`${studio} is not a Studio checkout (its package is ${manifest.name})`)
  }
  if (!existsSync(join(studio, 'vite.config.ts'))) {
    throw new Error(`${studio} is a built Studio package, not a checkout`)
  }
  if (!existsSync(join(studio, 'node_modules'))) {
    throw new Error(`${studio} is not installed: run \`pnpm install\` there first`)
  }
  // A link over a link keeps the package the first one replaced.
  const current = readRecord()
  const original =
    current && readlinkSync(installed) === current.linked
      ? current.installed
      : readlinkSync(installed)
  replaceLink(studio)
  await writeFile(record, `${JSON.stringify({ installed: original, linked: studio }, null, 2)}\n`)
  console.log(`@astrale-os/studio -> ${studio}`)
}

function unlink(): void {
  const current = readRecord()
  if (!current || readlinkSync(installed) !== current.linked) {
    rmSync(record, { force: true })
    console.log('@astrale-os/studio is the installed package')
    return
  }
  if (!existsSync(resolve(join(installed, '..'), current.installed))) {
    throw new Error('the package the link replaced is gone: run `pnpm install --force`')
  }
  replaceLink(current.installed)
  rmSync(record, { force: true })
  console.log(`@astrale-os/studio -> ${current.installed}`)
}

const [argument] = process.argv.slice(2)
if (argument === '--unlink') unlink()
else if (argument) await link(argument)
else {
  console.error('usage: pnpm studio:link <studio checkout> | pnpm studio:unlink')
  process.exit(2)
}
