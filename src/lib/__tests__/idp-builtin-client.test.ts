import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { tokenEndpoint } from './idp.fixture'

/** The environment's default application, which the CLI used before it had its own. */
const RETIRED = 'client_01KC29HET5F3QAQ8GNTPZ7F320'
/** The CLI's own WorkOS application. */
const CLI = 'client_01M9T693EA51X8V0WJA855VWWY'

let tmp: string

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'astrale-idp-builtin-'))
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

describe('the built-in WorkOS IdP client', () => {
  test('a fresh CLI signs in with its own application', async () => {
    expect(await runDriver('config')).toEqual({ clientId: CLI })
  })

  test('ASTRALE_WORKOS_CLIENT_ID overrides it, and the Admin WORKOS_CLIENT_ID does not', async () => {
    expect(await runDriver('config', { ASTRALE_WORKOS_CLIENT_ID: 'client_other' })).toEqual({
      clientId: 'client_other',
    })
    expect(await runDriver('config', { WORKOS_CLIENT_ID: RETIRED })).toEqual({ clientId: CLI })
  })

  test('the built-in IdP an earlier CLI saved with the default application moves to the CLI', async () => {
    await writeBuiltin('https://api.workos.com', RETIRED)
    expect(await runDriver('config')).toEqual({ clientId: CLI })
  })

  test('a client chosen for the IdP is kept', async () => {
    await writeBuiltin('https://api.workos.com', 'client_chosen')
    expect(await runDriver('config')).toEqual({ clientId: 'client_chosen' })
  })

  describe('a session refreshes with the client that signed it in', () => {
    let server: ReturnType<typeof tokenEndpoint>

    beforeEach(async () => {
      // WorkOS names the user in every answer, whichever application asked.
      server = tokenEndpoint({ user: { id: 'user_alice' } })
      await writeBuiltin(server.url, CLI)
    })

    afterEach(() => server.stop())

    test('the client the session names', async () => {
      await writeSession({ clientId: 'client_chosen' })
      expect(await runDriver('refresh')).toEqual({ clientId: 'client_chosen' })
      expect(server.forms.at(-1)?.get('client_id')).toBe('client_chosen')
    })

    test.each([
      ['names the retired application', { clientId: RETIRED }],
      ['was saved before sessions named theirs', {}],
    ])('a session that %s asks for a new login and sends nothing', async (_, session) => {
      await writeSession(session)
      expect(await runDriver('refresh')).toEqual({
        code: 'IDP_SESSION_RETIRED',
        hint: 'Run: astrale auth login --name alice',
        classification: 'session-ended',
      })
      expect(server.forms).toHaveLength(0)
    })

    test('a new login under its name moves to the CLI, another client is kept', async () => {
      await writeSession({ clientId: RETIRED })
      expect(await runDriver('login')).toEqual({ clientId: CLI })
      expect(server.forms.at(-1)?.get('client_id')).toBe(CLI)

      await writeSession({ clientId: 'client_chosen' })
      expect(await runDriver('login')).toEqual({ clientId: 'client_chosen' })
    })
  })
})

/** The built-in IdP `workos` as `astrale auth login` saves it, at `issuer`, with `clientId`. */
async function writeBuiltin(issuer: string, clientId: string): Promise<void> {
  const directory = join(tmp, 'idps', 'workos')
  const at = '2026-01-01T00:00:00.000Z'
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(tmp, 'idps', 'index.json'),
    JSON.stringify({ idps: { workos: { issuer, builtIn: true, createdAt: at, updatedAt: at } } }),
  )
  await writeFile(
    join(directory, 'metadata.json'),
    JSON.stringify({ issuer, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` }),
  )
  await writeFile(
    join(directory, 'client.json'),
    JSON.stringify({
      client_id: clientId,
      public: true,
      token_response: 'workos-authkit',
      token_request_format: 'form',
    }),
  )
}

async function writeSession(overrides: Record<string, unknown>): Promise<void> {
  await mkdir(join(tmp, 'idp-sessions'), { recursive: true })
  await writeFile(
    join(tmp, 'idp-sessions', 'alice.json'),
    JSON.stringify({
      identity: 'alice',
      idp: 'workos',
      issuer: 'https://api.workos.com',
      subject: 'user_123',
      access_token: 'access-0',
      refresh_token: 'rt-0',
      expires_at: '2000-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      ...overrides,
    }),
  )
}

async function runDriver(
  scenario: string,
  env: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  const base: Record<string, string | undefined> = { ...process.env }
  delete base.ASTRALE_WORKOS_CLIENT_ID
  delete base.WORKOS_CLIENT_ID
  const proc = Bun.spawn({
    cmd: ['bun', join(import.meta.dir, 'idp-builtin-client.driver.ts'), scenario],
    env: { ...base, ASTRALE_HOME: tmp, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (exitCode !== 0) throw new Error(`driver exited ${exitCode}: ${stderr}`)
  return JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')
}
