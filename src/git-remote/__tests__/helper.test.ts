import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { exchangeCredentialTtlSeconds } from '../../connection/lifetime'
import {
  accountFor,
  connectionFor,
  GIT_SESSION_TIMEOUT,
  runGitRemoteHelper,
  sessionRelay,
} from '../helper'

const URL_PATH = '/:repositories.astrale.ai~"repositories.astrale.ai:class.repository"(domains)'
const GIT_URL = `astrale::https://marc.eu.astrale.ai${URL_PATH}`
const hasGit = spawnSync('git', ['--version']).status === 0

describe.skipIf(!hasGit)('git through git-remote-astrale, against a local repository', () => {
  let root: string
  let env: NodeJS.ProcessEnv

  function git(args: string[], cwd = root, extra: NodeJS.ProcessEnv = {}) {
    const result = spawnSync('git', args, { cwd, env: { ...env, ...extra }, encoding: 'utf8' })
    return { status: result.status, out: `${result.stdout}${result.stderr}` }
  }

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'astrale-git-remote-'))
    const bin = join(root, 'bin')
    spawnSync('mkdir', ['-p', bin])
    const driver = join(import.meta.dir, 'local-helper.driver.ts')
    writeFileSync(
      join(bin, 'git-remote-astrale'),
      `#!/bin/sh\nexec '${process.execPath}' '${driver}' "$@"\n`,
    )
    chmodSync(join(bin, 'git-remote-astrale'), 0o755)
    env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      LOCAL_GIT_REPOSITORY: join(root, 'remote.git'),
      GIT_CONFIG_GLOBAL: join(root, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    }
    writeFileSync(join(root, 'gitconfig'), '[init]\n\tdefaultBranch = main\n')
    git(['init', '-q', '--bare', 'remote.git'])
    git(['init', '-q', 'seed'])
    writeFileSync(join(root, 'seed', 'README.md'), 'hello\n')
    git(['add', '.'], join(root, 'seed'))
    git(['commit', '-qm', 'seed'], join(root, 'seed'))
    git(['push', '-q', '../remote.git', 'main'], join(root, 'seed'))
  })

  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test('clones, pushes and fetches over protocol v2 and v0', () => {
    const clone = git(['clone', GIT_URL, 'work'])
    expect(clone.status).toBe(0)
    const work = join(root, 'work')
    writeFileSync(join(work, 'app.ts'), 'export {}\n')
    git(['add', '.'], work)
    git(['commit', '-qm', 'app'], work)
    const push = git(['push', 'origin', 'main'], work)
    expect(push.status).toBe(0)
    expect(push.out).toContain('git-remote-astrale: pushing as default@acme.com')
    expect(git(['--git-dir', 'remote.git', 'log', '--format=%s']).out).toBe('app\nseed\n')
    expect(git(['-c', 'protocol.version=0', 'fetch', 'origin'], work).status).toBe(0)
    expect(git(['-c', 'protocol.version=0', 'ls-remote', 'origin'], work).out).toContain(
      'refs/heads/main',
    )
  }, 60_000)

  test('a clone uses the identity its git configuration names, and says so at each push', () => {
    expect(git(['clone', '--config', 'astrale.identity=lea', GIT_URL, 'as-lea']).status).toBe(0)
    const work = join(root, 'as-lea')
    git(['checkout', '-qb', 'lea'], work)
    const push = git(['push', 'origin', 'lea'], work)
    expect(push.status).toBe(0)
    expect(push.out.match(/pushing as lea\n/gu)).toHaveLength(1)
    const other = git(['-c', 'astrale.identity=tom', 'push', 'origin', 'lea:tom'], work)
    expect(other.out).toContain('pushing as tom')
    // A fetch reads only: it says nothing.
    expect(git(['fetch', 'origin'], work).out).not.toContain('git-remote-astrale')
  }, 60_000)

  test('clones an empty repository and pushes to it, every answer streamed as the Kernel does', () => {
    const stream = { LOCAL_GIT_STREAM: '1', LOCAL_GIT_REPOSITORY: join(root, 'empty.git') }
    git(['init', '-q', '--bare', 'empty.git'])
    const clone = git(['clone', GIT_URL, 'fresh'], root, stream)
    expect(clone.status).toBe(0)
    expect(clone.out).toContain('cloned an empty repository')
    const fresh = join(root, 'fresh')
    writeFileSync(join(fresh, 'first.ts'), 'export {}\n')
    git(['add', '.'], fresh)
    git(['commit', '-qm', 'first'], fresh)
    expect(git(['push', 'origin', 'main'], fresh, stream).status).toBe(0)
    expect(git(['clone', GIT_URL, 'again'], root, stream).status).toBe(0)
    expect(git(['log', '--format=%s'], join(root, 'again')).out).toBe('first\n')
  }, 60_000)

  test.each([
    [
      'denied',
      'fatal: remote error: Your account (default@acme.com) cannot read this repository on marc.eu.astrale.ai',
    ],
    [
      'missing',
      `fatal: remote error: Repository not found, or your account (default@acme.com) cannot see it: ${URL_PATH} on marc.eu.astrale.ai`,
    ],
  ])(
    'a %s repository stops git with one clear line',
    (failure, message) => {
      const result = git(['ls-remote', GIT_URL], root, { LOCAL_GIT_FAIL: failure })
      expect(result.status).not.toBe(0)
      expect(result.out).toContain(message)
    },
    30_000,
  )

  test('a push the instance refuses says why: signed out, or too large', () => {
    const work = join(root, 'work')
    writeFileSync(join(work, 'more.ts'), 'export const more = 1\n')
    git(['add', '.'], work)
    git(['commit', '-qm', 'more'], work)
    const signedOut = git(['push', 'origin', 'main'], work, { LOCAL_GIT_FAIL: 'signed-out-push' })
    expect(signedOut.status).not.toBe(0)
    expect(signedOut.out).toContain(
      'You are not signed in to marc.eu.astrale.ai. Run `astrale auth login`, then try again.',
    )
    const large = git(['push', 'origin', 'main'], work, { LOCAL_GIT_LIMIT: '100' })
    expect(large.status).not.toBe(0)
    expect(large.out).toContain('This push is too large: one request carries at most 64 MB.')
  }, 60_000)

  test('only a push whose pack was sent is said to have maybe arrived', () => {
    const work = join(root, 'work')
    writeFileSync(join(work, 'unknown.ts'), 'export const unknown = 1\n')
    git(['add', '.'], work)
    git(['commit', '-qm', 'unknown'], work)
    const unknown = (phase: string) => {
      const push = git(['push', 'origin', 'main'], work, { LOCAL_GIT_FAIL: `unknown-${phase}` })
      expect(push.status).not.toBe(0)
      return push.out
    }
    const refs = unknown('advertise')
    expect(refs).toContain('could not reach the repository on marc.eu.astrale.ai')
    expect(refs).not.toContain('may have arrived')
    expect(unknown('exchange')).toContain(
      'marc.eu.astrale.ai did not confirm this push, which may have arrived.',
    )
  }, 60_000)

  test('an invalid URL is refused before any request', () => {
    const result = git(['ls-remote', 'astrale::https://marc.eu.astrale.ai/'])
    expect(result.out).toContain(
      'is not an Astrale Git URL: it names no repository after the instance',
    )
  })
})

test('the helper reads the URL of a configured remote when git passes only its name', async () => {
  const errors: string[] = []
  const code = await runGitRemoteHelper(['origin'], {
    connection: async () => ({}),
    configuredIdentity: async () => undefined,
    account: async () => undefined,
    withRelay: async () => 0 as never,
    runGitHttp: async () => 0,
    remoteUrl: async () => 'astrale::ftp://nowhere',
    stderr: (text) => errors.push(text),
  })
  expect(code).toBe(128)
  expect(errors.join('')).toContain('"astrale::ftp://nowhere" is not an Astrale Git URL')
})

test('a session failure before git starts is worded too', async () => {
  const errors: string[] = []
  const code = await runGitRemoteHelper(['origin', GIT_URL], {
    connection: async () => ({}),
    configuredIdentity: async () => undefined,
    account: async () => undefined,
    withRelay: async () => {
      throw new Error('No default identity. Run astrale login')
    },
    runGitHttp: async () => 0,
    remoteUrl: async () => undefined,
    stderr: (text) => errors.push(text),
  })
  expect(code).toBe(128)
  expect(errors.join('')).toBe(
    'fatal: You are not signed in to marc.eu.astrale.ai. Run `astrale auth login`, then try again.\n',
  )
})

test('connectionFor selects the bookmark of the instance, else its Kernel URL', async () => {
  const store = async () => ({
    active: 'marc',
    instances: { marc: { url: 'https://marc.eu.astrale.ai/api' } },
  })
  expect(await connectionFor('https://marc.eu.astrale.ai', store as never)).toEqual({
    instance: 'marc',
    timeout: '120000',
  })
  expect(await connectionFor('https://anna.eu.astrale.ai', store as never)).toEqual({
    url: 'https://anna.eu.astrale.ai/api',
    timeout: '120000',
  })
})

test('a session asks no more of a credential than the five minutes it lives', () => {
  expect(exchangeCredentialTtlSeconds(Number(GIT_SESSION_TIMEOUT))).toBeLessThan(5 * 60)
})

test('a request has the five minutes its credential lives, whatever the session has', async () => {
  const sent: unknown[] = []
  const relay = sessionRelay(
    {
      graph: { getOrThrow: async () => ({ id: 'repository-1' }) },
      session: {
        dispatch: async (_call: unknown, options: { timeoutMs?: number }) => {
          sent.push(options.timeoutMs)
          return { kind: 'binary', value: { mediaType: 'text/plain', body: null } }
        },
      },
    } as never,
    {
      instanceUrl: 'https://marc.eu.astrale.ai',
      origin: 'repositories.astrale.ai',
      path: URL_PATH,
    } as never,
  )
  await relay({
    service: 'receive-pack',
    phase: 'exchange',
    body: new Uint8Array(),
  } as never)
  expect(sent).toEqual([300_000])
})

test('accountFor words the identity named, before the one the instance records', async () => {
  const store = async () => ({
    active: 'marc',
    instances: { marc: { url: 'https://marc.eu.astrale.ai/api', defaultIdentity: 'nobody-here' } },
  })
  // Neither identity exists here: nothing is claimed about an account that cannot be read.
  expect(await accountFor({ instance: 'marc' }, store as never)).toBeUndefined()
  expect(await accountFor({ as: 'nobody-here' }, store as never)).toBeUndefined()
})
