import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { cliRuns, runCli } from '../../commands/__tests__/fixtures/process'
import { tokenEndpoint, unsignedJwt, writeIdp } from '../../lib/__tests__/idp.fixture'

let tmp: string
let server: ReturnType<typeof tokenEndpoint>

const run = (...args: string[]) => runCli(tmp, args, { env: { TEST_CLIENT_SECRET: 'secret_123' } })
const signIn = (...args: string[]) =>
  run('auth', 'login', '--idp', 'test', '--client-credentials', '--json', ...args)
const store = async () => JSON.parse(await readFile(join(tmp, 'identities.json'), 'utf8'))
const session = async (name: string) =>
  JSON.parse(await readFile(join(tmp, 'idp-sessions', `${name}.json`), 'utf8'))

const LEA = { sub: 'user_lea', email: 'lea@acme.com' }
const MARC = { sub: 'user_marc', email: 'marc@acme.com' }
let account = LEA

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'astrale-auth-accounts-'))
  account = LEA
  server = tokenEndpoint({
    mint: () => unsignedJwt({ iss: 'http://127.0.0.1', exp: 1893456000, ...account }),
  })
  await writeIdp(tmp, server.url, {
    client_id: 'client_123',
    client_secret_env: 'TEST_CLIENT_SECRET',
  })
})

afterEach(async () => {
  await server.stop()
  await rm(tmp, { recursive: true, force: true })
})

/** @evidence TEST-CLI-IDENTITY-ACCOUNT-KEPT */
describe('several accounts on one machine', () => {
  test(
    'a name keeps the account it holds, unless --replace gives it another',
    async () => {
      expect((await signIn('--name', 'work')).exitCode).toBe(0)
      const before = await session('work')

      account = MARC
      const refused = await signIn('--name', 'work')
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('IDENTITY_ACCOUNT_CONFLICT')
      expect(refused.stderr).toContain('marc@acme.com signed in, but \\"work\\" holds lea@acme.com')
      expect(await session('work')).toEqual(before)
      expect((await store()).identities.work.subject).toBe('user_lea')

      expect((await signIn('--name', 'work', '--replace')).exitCode).toBe(0)
      expect((await session('work')).subject).toBe('user_marc')
      expect((await store()).identities.work.claims).toEqual({ email: 'marc@acme.com' })
    },
    cliRuns(3),
  )

  test(
    'adding an account or signing in again never changes the default, and finds the name the account has',
    async () => {
      await signIn('--name', 'work')
      account = MARC
      await signIn('--name', 'second')
      expect((await store()).default).toBe('work')

      await signIn('--name', 'second')
      expect((await store()).default).toBe('work')

      const renewed = await signIn('--email', 'marc@acme.com')
      expect(JSON.parse(renewed.stdout).identity).toBe('second')
      expect(Object.keys((await store()).identities)).toEqual(['work', 'second'])
      expect((await store()).default).toBe('work')

      await signIn('--name', 'second', '--use')
      expect((await store()).default).toBe('second')
    },
    cliRuns(5),
  )

  test(
    'where nobody can be asked, a second account must be named before the browser takes one',
    async () => {
      await signIn('--name', 'work')
      const asked = server.forms.length
      const refused = await run('auth', 'login', '--idp', 'test', '--name', 'second', '--json')
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('IDP_ACCOUNT_REQUIRED')
      expect(refused.stderr).toContain('--email')
      expect(server.forms.length).toBe(asked)
    },
    cliRuns(2),
  )

  test(
    'an email designates the account in `identity use` and `--as`, unless several names hold it',
    async () => {
      await signIn('--name', 'work')
      account = MARC
      await signIn('--name', 'second')
      expect((await run('identity', 'use', 'Lea@acme.com', '--json')).exitCode).toBe(0)
      expect((await store()).default).toBe('work')
      expect((await run('use', 'marc@acme.com')).exitCode).toBe(0)
      expect((await store()).default).toBe('second')

      const bookmark = await run(
        'instance',
        'bookmark',
        'demo',
        '--url',
        'http://127.0.0.1:9',
        '--as',
        'lea@acme.com',
        '--skip-probe',
      )
      expect(bookmark.exitCode).toBe(0)
      expect(await readFile(join(tmp, 'instances.json'), 'utf8')).toContain(
        '"defaultIdentity": "work"',
      )

      expect((await run('use', 'nobody@acme.com')).stderr).toContain('not found')
      await signIn('--name', 'third')
      const ambiguous = await run('use', 'marc@acme.com')
      expect(ambiguous.exitCode).toBe(1)
      expect(ambiguous.stderr).toContain('second, third')
    },
    cliRuns(8),
  )
})
