#!/usr/bin/env node
/**
 * The Studio the CLI should pin (studio-bump.yml): a version of `@astrale-os/studio` on npm, against
 * the exact one `package.json` pins.
 *
 *   node scripts/studio-bump.mjs [--version <v>] [--released <v>] [--write] [--out <dir>]
 *
 * `--version` names the version to pin, which a person chose: older than the pin too (a rollback).
 * `--released` names one a `studio-released` dispatch announced, and nothing names the newest of
 * its dist-tags (`latest`, `beta`): either is proposed only when newer than the pin. `--write` pins
 * it in `package.json` (the lock follows with `pnpm install --lockfile-only`), and `--out` receives
 * the pull request's body. The outcome goes to `$GITHUB_OUTPUT`: `moved`, `version`, `title`.
 *
 * `0.0.0` is never pinned: it is the placeholder published by hand so npm would take Studio's
 * Trusted Publisher, and `latest` holds it until Studio's first release.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

export const STUDIO = '@astrale-os/studio'
/** Published by hand before Studio's first release, and no Studio */
export const PLACEHOLDER = '0.0.0'
const EXACT = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/u

/** Semver precedence of two exact versions: negative when `left` comes first. */
export function compareVersions(left, right) {
  const [, ...a] = EXACT.exec(left) ?? []
  const [, ...b] = EXACT.exec(right) ?? []
  if (a.length === 0 || b.length === 0) throw new Error(`not an exact version: ${left} or ${right}`)
  for (let index = 0; index < 3; index++) {
    const difference = Number(a[index]) - Number(b[index])
    if (difference !== 0) return difference
  }
  // a release follows its prereleases
  if (a[3] === undefined || b[3] === undefined) return (a[3] === undefined) - (b[3] === undefined)
  const leftParts = a[3].split('.')
  const rightParts = b[3].split('.')
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const l = leftParts[index]
    const r = rightParts[index]
    if (l === undefined || r === undefined) return l === undefined ? -1 : 1
    const ln = /^\d+$/u.test(l)
    const rn = /^\d+$/u.test(r)
    if (ln && rn && Number(l) !== Number(r)) return Number(l) - Number(r)
    if (ln !== rn) return ln ? -1 : 1
    if (l !== r) return l < r ? -1 : 1
  }
  return 0
}

/**
 * What to propose, from the pin and what npm holds. `tags` are the package's dist-tags, undefined
 * when it is not on npm. A pin that is no exact version (the archive packed before Studio's first
 * publication) is older than any published version.
 */
export function proposal({ pin, version, released, tags }) {
  const pinned = EXACT.test(pin ?? '') ? pin : undefined
  const newer = (candidate) => !pinned || compareVersions(candidate, pinned) > 0
  if (version) {
    if (!EXACT.test(version)) throw new Error(`not an exact version: ${version}`)
    if (version === PLACEHOLDER) throw new Error(`${STUDIO} ${PLACEHOLDER} is a placeholder`)
    return version === pinned
      ? { moved: false, reason: `${STUDIO} ${version} is the pin already` }
      : { moved: true, version }
  }
  const candidates = [released, ...Object.values(tags ?? {})].filter(
    (value) => EXACT.test(value ?? '') && value !== PLACEHOLDER,
  )
  if (candidates.length === 0) return { moved: false, reason: `${STUDIO} is not on npm yet` }
  const newest = candidates.sort(compareVersions).at(-1)
  return newer(newest)
    ? { moved: true, version: newest }
    : { moved: false, reason: `the pin ${pin} is ${STUDIO}'s newest` }
}

function npmView(spec, field) {
  try {
    const out = execFileSync('npm', ['view', spec, field, '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return out.trim() ? JSON.parse(out) : undefined
  } catch (cause) {
    if (/E404|404 Not Found/u.test(String(cause.stderr))) return undefined
    throw cause
  }
}

/** Whether npm serves `version`: just published, its metadata can lag a little. */
function published(version) {
  for (let attempt = 0; attempt < 6; attempt++) {
    if (npmView(`${STUDIO}@${version}`, 'version') === version) return true
    execFileSync('sleep', ['10'])
  }
  return false
}

function main() {
  const { values } = parseArgs({
    options: {
      version: { type: 'string' },
      released: { type: 'string' },
      write: { type: 'boolean', default: false },
      out: { type: 'string' },
    },
  })
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
  const pin = manifest.dependencies?.[STUDIO]
  const tags = npmView(STUDIO, 'dist-tags')
  const outcome = proposal({ pin, version: values.version, released: values.released, tags })
  if (outcome.moved && !published(outcome.version)) {
    throw new Error(`${STUDIO}@${outcome.version} is not on npm`)
  }

  const title = outcome.moved ? `fix(studio): embed Studio ${outcome.version}` : ''
  if (outcome.moved && values.write) {
    manifest.dependencies[STUDIO] = outcome.version
    writeFileSync('package.json', `${JSON.stringify(manifest, null, 2)}\n`)
  }
  if (outcome.moved && values.out) {
    mkdirSync(values.out, { recursive: true })
    writeFileSync(
      join(values.out, 'body.md'),
      [
        `Pins \`${STUDIO}\` [${outcome.version}](https://www.npmjs.com/package/${STUDIO}/v/${outcome.version}) (from \`${pin}\`), which the CLI embeds: its server, compiled into the executable, and the client it ships built. Its changes are in the package's \`CHANGELOG.md\`.`,
        '',
        'CI runs on this branch, dispatched by the bump: its verdict shows on the commit as the status **CI (dispatched)**. If this Studio qualifies another `@astrale-os/sdk` or `@astrale-os/shell` publication than the CLI, the dependency check fails until the CLI moves with it.',
        '',
        'Nothing merges by itself. A newer Studio replaces this proposal on the same branch.',
        '',
      ].join('\n'),
    )
  }
  console.log(outcome.moved ? `propose ${STUDIO} ${outcome.version} (pin: ${pin})` : outcome.reason)
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `moved=${outcome.moved}\nversion=${outcome.version ?? ''}\ntitle=${title}\n`,
    )
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
