#!/usr/bin/env node
/**
 * Domain Studio's notices, in the CLI's (`THIRD-PARTY-NOTICES.md`): the executable embeds the
 * `@astrale-os/studio` the CLI pins, under Studio's own license, with the third-party components
 * Studio bundles. The section from the marker on is this script's, from the installed package's
 * `LICENSE` and `THIRD-PARTY-NOTICES.md`: `node scripts/studio-notices.mjs` writes it (the Studio
 * bump does, with the pin), and `--check` fails while it differs. A Studio checkout linked in its
 * place (`pnpm studio:link`) is not checked: its notices are written when it is packed.
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MARKER =
  '<!-- Domain Studio: written by scripts/studio-notices.mjs from the installed @astrale-os/studio. -->'
const NOTICES = 'THIRD-PARTY-NOTICES.md'

/** A fence that `text` cannot close: longer than any run of backticks it starts a line with. */
export function fenced(text, info = 'text') {
  const longest = Math.max(
    0,
    ...[...text.matchAll(/^ {0,3}(`+)/gmu)].map((match) => match[1].length),
  )
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${info}\n${text.trimEnd()}\n${fence}`
}

/** `markdown` with its headings `levels` deeper (at most 6), leaving fenced blocks as they are. */
export function demoteHeadings(markdown, levels) {
  let fence
  return markdown
    .split('\n')
    .map((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1]
      if (fence) {
        if (
          marker &&
          marker[0] === fence[0] &&
          marker.length >= fence.length &&
          !line.trim().slice(marker.length)
        ) {
          fence = undefined
        }
        return line
      }
      if (marker) {
        fence = marker
        return line
      }
      const heading = /^(#{1,6})(\s.*)$/u.exec(line)
      return heading ? `${'#'.repeat(Math.min(6, heading[1].length + levels))}${heading[2]}` : line
    })
    .join('\n')
}

/** The CLI's section for Studio `version`, from its `license` and its own `notices`. */
export function studioSection({ version, license, notices }) {
  const own = notices.replace(/^# [^\n]*\n+/u, '')
  return [
    MARKER,
    '',
    '## Domain Studio',
    '',
    `The executable embeds \`@astrale-os/studio\` ${version}: its server, compiled into the`,
    'executable, and its pre-built web client. Studio is licensed under its own terms, below, not',
    "under the Apache License 2.0 of the CLI's own code; the third-party components it bundles follow",
    'them, with their licenses and notices, as the Studio package ships them.',
    '',
    '### Domain Studio license',
    '',
    fenced(license),
    '',
    "### Domain Studio's third-party notices",
    '',
    demoteHeadings(own, 2).trimEnd(),
    '',
  ].join('\n')
}

/** The Studio the CLI installs: its root, and whether it is a linked checkout. */
function installedStudio(root) {
  const manifest = createRequire(join(root, 'package.json')).resolve(
    '@astrale-os/studio/package.json',
  )
  const studio = dirname(realpathSync(manifest))
  return { studio, source: existsSync(join(studio, 'vite.config.ts')) }
}

/** The CLI's notices with the installed Studio's section in place of the one they hold. */
export function noticesWithStudio(root) {
  const { studio } = installedStudio(root)
  const current = readFileSync(join(root, NOTICES), 'utf8')
  const at = current.indexOf(MARKER)
  const head = (at === -1 ? current : current.slice(0, at)).trimEnd()
  const section = studioSection({
    version: JSON.parse(readFileSync(join(studio, 'package.json'), 'utf8')).version,
    license: readFileSync(join(studio, 'LICENSE'), 'utf8'),
    notices: readFileSync(join(studio, NOTICES), 'utf8'),
  })
  return { current, next: `${head}\n\n${section}` }
}

/** Whether the CLI's notices hold the installed Studio's, or why not. */
export function checkNotices(root) {
  if (installedStudio(root).source) return { ok: true, skipped: 'a linked Studio checkout' }
  const { current, next } = noticesWithStudio(root)
  return current === next
    ? { ok: true }
    : {
        ok: false,
        reason: `${NOTICES} does not hold the installed Studio's: run node scripts/studio-notices.mjs`,
      }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  if (process.argv.includes('--check')) {
    const result = checkNotices(root)
    if (!result.ok) {
      console.error(result.reason)
      process.exit(1)
    }
    console.log(
      result.skipped ? `not checked: ${result.skipped}` : `${NOTICES} holds the installed Studio's`,
    )
  } else {
    if (installedStudio(root).source) {
      console.error('Studio is a linked checkout: run pnpm studio:unlink first')
      process.exit(1)
    }
    writeFileSync(join(root, NOTICES), noticesWithStudio(root).next)
    console.log(`wrote Domain Studio's section of ${NOTICES}`)
  }
}
