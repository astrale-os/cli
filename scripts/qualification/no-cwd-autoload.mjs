#!/usr/bin/env node
/**
 * The standalone executable must not load `.env` or `bunfig.toml` from the directory it runs in:
 * a cloned project would otherwise set the CLI's environment (update source, state directory,
 * proxy, TLS) or preload its own code into every `astrale` command. An ahead-of-time build
 * (`bun compile`) loads neither by default; cli-release.yml also builds with
 * `--no-compile-autoload-dotenv --no-compile-autoload-bunfig`; this runs the built executable in a
 * directory holding both files and fails if either took effect.
 *
 *   node scripts/qualification/no-cwd-autoload.mjs <astrale executable>
 *
 * The `.env` moves `ASTRALE_HOME` into a witness directory, which `identity list` creates when it
 * is honoured; the `bunfig.toml` preloads a script that writes a witness file. `ASTRALE_HOME` is
 * removed from the child's environment, since a variable already set wins over `.env`.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const executable = process.argv[2] && resolve(process.argv[2])
if (!executable || !existsSync(executable)) {
  console.error('usage: node scripts/qualification/no-cwd-autoload.mjs <astrale executable>')
  process.exit(2)
}

const root = mkdtempSync(join(tmpdir(), 'astrale-no-autoload-'))
try {
  const project = join(root, 'project')
  const home = join(root, 'home')
  const dotenvHome = join(root, 'dotenv-home')
  const preloadWitness = join(root, 'preload-ran')
  mkdirSync(project)
  mkdirSync(home)
  writeFileSync(join(project, '.env'), `ASTRALE_HOME=${dotenvHome}\n`)
  writeFileSync(
    join(project, 'preload.mjs'),
    `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(preloadWitness)}, 'ran')\n`,
  )
  writeFileSync(join(project, 'bunfig.toml'), 'preload = ["./preload.mjs"]\n')

  const env = { ...process.env, HOME: home }
  delete env.ASTRALE_HOME
  delete env.ASTRALE_KEYS_DIR
  for (const args of [['--version'], ['identity', 'list', '--ci']]) {
    const run = spawnSync(executable, args, {
      cwd: project,
      env,
      encoding: 'utf8',
      timeout: 60_000,
    })
    assert.equal(run.status, 0, `astrale ${args.join(' ')} failed:\n${run.stdout}${run.stderr}`)
  }

  assert.ok(!existsSync(preloadWitness), 'the executable ran the preload of ./bunfig.toml')
  assert.ok(!existsSync(dotenvHome), 'the executable loaded ./.env (ASTRALE_HOME was honoured)')
  assert.ok(
    existsSync(join(home, '.astrale')),
    'the probe did not reach the default state directory',
  )
  console.log('ok: the executable loads neither ./.env nor ./bunfig.toml')
} finally {
  rmSync(root, { recursive: true, force: true })
}
