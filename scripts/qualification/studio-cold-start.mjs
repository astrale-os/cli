#!/usr/bin/env node
/**
 * A user's first `astrale studio legacy`: the executable the release builds (cli-release.yml), with the
 * `@astrale-os/studio` this repository pins embedded, started on a Domain with every cache cold.
 * It must come up and read the Domain: its revision, and the classes of its Schema.
 *
 *   node scripts/qualification/studio-cold-start.mjs <astrale executable>
 *
 * The Domain is `studio-fixture/`, a package of this workspace, so its SDK is the one the lock
 * pins. The home is new and empty (`ASTRALE_HOME`: the CLI's embedded assets, Studio's caches)
 * and the Domain's own Studio state (`.domain-studio/`) is removed first. Publish is off.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const READY_MS = 180_000
const STOP_MS = 15_000

const executable = process.argv[2] && resolve(process.argv[2])
if (!executable || !existsSync(executable)) {
  console.error('usage: node scripts/qualification/studio-cold-start.mjs <astrale executable>')
  process.exit(2)
}
const fixture = fileURLToPath(new URL('./studio-fixture/', import.meta.url))
assert.ok(
  existsSync(join(fixture, 'node_modules', '@astrale-os', 'sdk')),
  `${fixture} is not installed: run pnpm install at the repository root`,
)

const home = mkdtempSync(join(tmpdir(), 'astrale-studio-cold-'))
const studioState = join(fixture, '.domain-studio')
rmSync(studioState, { recursive: true, force: true })

const child = spawn(executable, ['studio', 'legacy', '--json', fixture], {
  env: { ...process.env, ASTRALE_HOME: home, ASTRALE_STUDIO_PUBLISH: 'off' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let stdout = ''
let stderr = ''
child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
const exited = new Promise((done) => child.once('exit', (code, signal) => done({ code, signal })))

try {
  const descriptor = await ready()
  const url = descriptor.url
  assert.match(url, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/u, 'the descriptor names the Studio')

  const { domainId, local } = await settled(url)
  assert.equal(
    local.state,
    'known',
    `the Domain is read, not ${JSON.stringify(local).slice(0, 400)}`,
  )
  assert.equal(local.value.revisionError, undefined, `no revision: ${local.value.revisionError}`)
  assert.match(local.value.revision, /^sha256:[0-9a-f]{64}$/u, 'the Domain has its revision')

  const bundle = await json(`${url}/api/domain/${encodeURIComponent(domainId)}/bundle`)
  const classes = JSON.stringify(bundle.ir?.classes ?? null)
  assert.match(classes, /"Note"/u, `the Schema's classes are read: ${classes.slice(0, 400)}`)

  console.log(
    `Studio started from the package on a cold cache and read ${domainId} at ${local.value.revision}`,
  )
} catch (error) {
  console.error(`--- astrale studio legacy stderr ---\n${stderr}\n--- stdout ---\n${stdout}`)
  throw error
} finally {
  await stop()
  rmSync(home, { recursive: true, force: true })
  rmSync(studioState, { recursive: true, force: true })
}

/** The descriptor `--json` prints once the Studio is ready, or the reason it never was. */
async function ready() {
  const deadline = Date.now() + READY_MS
  for (;;) {
    const start = stdout.indexOf('{')
    if (start >= 0) {
      try {
        return JSON.parse(stdout.slice(start))
      } catch {
        // not whole yet
      }
    }
    const ended = await Promise.race([exited, sleep(250)])
    if (ended)
      throw new Error(`astrale studio legacy exited before it was ready (${JSON.stringify(ended)})`)
    if (Date.now() > deadline)
      throw new Error(`astrale studio legacy was not ready in ${READY_MS} ms`)
  }
}

/** The fixture's one Domain once the Studio has read it: the Project reads it after the start. */
async function settled(url) {
  const deadline = Date.now() + READY_MS
  for (;;) {
    const project = await json(`${url}/api/project`)
    assert.equal(project.domains?.length, 1, 'the Studio reads the one Domain of the fixture')
    const [domain] = project.domains
    if (domain.local?.state !== 'reading') return domain
    if (Date.now() > deadline)
      throw new Error(`the Domain was still being read after ${READY_MS} ms`)
    await sleep(250)
  }
}

async function json(url) {
  const response = await fetch(url)
  assert.equal(response.status, 200, `GET ${url} answers ${response.status}`)
  return response.json()
}

/** Stop the Studio as a terminal would, and wait for it: what it started goes down with it. */
async function stop() {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill('SIGTERM')
  if (await Promise.race([exited, sleep(STOP_MS)])) return
  child.kill('SIGKILL')
  await exited
}

function sleep(ms) {
  return new Promise((done) => setTimeout(() => done(undefined), ms))
}
