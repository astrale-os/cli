import { afterAll, afterEach, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { InstallFailure, InstallRun } from '../../shared/contracts/dependencies'

import { createInstaller, PNPM_ENV, PNPM_FALLBACK, pnpmCommand, runInstall } from './install'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'studio-install-')))
const pnpmBefore = process.env[PNPM_ENV]

afterEach(() => {
  if (pnpmBefore === undefined) delete process.env[PNPM_ENV]
  else process.env[PNPM_ENV] = pnpmBefore
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A `pnpm` that runs `body`, in place of the real one. */
function fakePnpm(name: string, body: string): string {
  const path = join(dir, name)
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  process.env[PNPM_ENV] = path
  return path
}

const command = { cwd: dir, argv: ['pnpm', 'install', '--frozen-lockfile'] }

test('an install runs frozen at the install root, line by line, and answers no failure', async () => {
  fakePnpm(
    'pnpm-ok',
    `printf '%s\\n' "$PWD" "$@" > "${dir}/called"
printf 'Lockfile is up to date\\nProgress: resolved 1, reused 1\\r\\nDone in 1s\\n'`,
  )
  const lines: string[] = []
  expect(await runInstall(command, { onLine: (line) => lines.push(line) })).toBeNull()
  expect(lines).toEqual(['Lockfile is up to date', 'Progress: resolved 1, reused 1', 'Done in 1s'])
  expect(readFileSync(join(dir, 'called'), 'utf8')).toBe(`${dir}\ninstall\n--frozen-lockfile\n`)
})

test('a failed install says pnpm’s own error, with its output', async () => {
  fakePnpm(
    'pnpm-fails',
    `echo 'Scope: all 3 workspace projects'
echo ' ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date' >&2
exit 1`,
  )
  const failure = await runInstall(command)
  expect(failure?.message).toBe(
    'pnpm install failed: ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date',
  )
  expect(failure?.exitCode).toBe(1)
  expect(failure?.output).toContain('Scope: all 3 workspace projects')
})

test('an install past its deadline is stopped with every process it started', async () => {
  const pidFile = join(dir, 'child.pid')
  fakePnpm('pnpm-hangs', `sleep 30 &\necho $! > "${pidFile}"\necho resolving\nwait`)
  const failure = await runInstall(command, { timeoutMs: 1_500 })
  expect(failure?.timedOut).toBe(true)
  expect(failure?.message).toContain('did not finish')
  const child = Number(readFileSync(pidFile, 'utf8'))
  // the whole process group was killed: the child pnpm left behind is gone too, once reaped
  const alive = () => {
    try {
      process.kill(child, 0)
      return true
    } catch {
      return false
    }
  }
  for (let waited = 0; alive() && waited < 3_000; waited += 50) await Bun.sleep(50)
  expect(alive()).toBe(false)
})

test('a pnpm that cannot start says how to get one', async () => {
  process.env[PNPM_ENV] = join(dir, 'no-such-pnpm')
  const failure = await runInstall(command)
  expect(failure?.message).toBe(
    `${join(dir, 'no-such-pnpm')} could not run. Install pnpm (https://pnpm.io/installation), then try again.`,
  )
})

test('pnpm is the one named, else the one on PATH, else the Studio’s own Bun fetches it', () => {
  const args = ['install', '--frozen-lockfile']
  process.env[PNPM_ENV] = '/opt/pnpm'
  expect(pnpmCommand(args, () => null, '/app/astrale')).toEqual({
    argv: ['/opt/pnpm', ...args],
    env: {},
  })
  delete process.env[PNPM_ENV]
  expect(pnpmCommand(args, () => '/usr/local/bin/pnpm', '/app/astrale')).toEqual({
    argv: ['pnpm', ...args],
    env: {},
  })
  // a new Mac: no pnpm anywhere
  expect(pnpmCommand(args, () => null, '/app/astrale')).toEqual({
    argv: ['/app/astrale', 'x', PNPM_FALLBACK, ...args],
    env: { BUN_BE_BUN: '1' },
  })
})

test('requests for one install root join the run under way; another root runs beside it', async () => {
  const releases: ((failure: InstallFailure | null) => void)[] = []
  const announced: InstallRun[] = []
  const ended: { run: InstallRun; failure: InstallFailure | null }[] = []
  const started: string[] = []
  const installer = createInstaller({
    announce: (run) => announced.push(run),
    output: () => {},
    started: (root) => started.push(root),
    ended: async (run, failure) => {
      ended.push({ run, failure })
      return failure
    },
    run: async (_command, options) => {
      options?.onLine?.('Progress: resolved 1')
      return new Promise((resolve) => releases.push(resolve))
    },
  })
  const a = { cwd: '/work/a', argv: ['pnpm', 'install', '--frozen-lockfile'] }
  const first = installer.install(a, ['notes'])
  const joined = installer.install(a, ['tasks'])
  expect(joined.startedAt).toBe(first.startedAt)
  expect(releases).toHaveLength(1)
  installer.install({ ...a, cwd: '/work/b' }, ['billing'])
  expect(releases).toHaveLength(2)
  expect(started).toEqual(['/work/a', '/work/b'])

  releases[0]!(null)
  await installer.settled('/work/a')
  expect(ended[0]?.run.status).toBe('succeeded')
  expect(installer.run('/work/a')?.status).toBe('succeeded')
  expect(installer.run('/work/a')?.output).toEqual(['Progress: resolved 1'])
  expect(announced.at(-1)).toMatchObject({ root: '/work/a', status: 'succeeded' })

  // once it ended, the next request starts a new run
  installer.install(a, ['notes'])
  expect(releases).toHaveLength(3)
  const failure: InstallFailure = {
    message: 'pnpm install failed (exit 1).',
    output: '',
    exitCode: 1,
    timedOut: false,
    at: '2026-12-02T00:00:00.000Z',
  }
  releases[2]!(failure)
  releases[1]!(null)
  await Promise.all([installer.settled('/work/a'), installer.settled('/work/b')])
  expect(installer.run('/work/a')).toMatchObject({ status: 'failed', failure })
  expect(installer.runs().map((run) => run.status)).toEqual(['failed', 'succeeded'])
})
