import { afterEach, describe, expect, mock, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { requestRootToken } from '../admin/root-token'
import { unsignedJwt } from './idp.fixture'

const KERNEL = 'https://demo.eu.astrale.ai/api'
const ADMIN_KERNEL = 'https://admin.eu.astrale.ai/api'
const inFiveMinutes = () => Math.floor(Date.now() / 1_000) + 300
const granted = () => ({ token: 'root-token', issuer: KERNEL, expiresAt: inFiveMinutes() })
const BY_METHOD = { token: 'by-method', issuer: KERNEL, expiresAt: 1 }

const servers: ReturnType<typeof Bun.serve>[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true)
})

/** A loopback Admin that gives `answers` in order, and keeps what each request sent. */
function adminWorker(...answers: Response[]) {
  const requests: object[] = []
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      requests.push({
        method: request.method,
        path: new URL(request.url).pathname,
        bearer: request.headers.get('authorization'),
        body: await request.text(),
      })
      return answers.shift() ?? new Response('unexpected', { status: 500 })
    },
  })
  servers.push(server)
  return { requests, url: `http://127.0.0.1:${server.port}` }
}

const PERSON = { name: 'alice', source: 'idp', subject: 'user_01' }

async function ask(
  domainIssuer: string,
  identity: { readonly name: string; readonly source?: string; readonly subject: string } = PERSON,
  kernel = KERNEL,
) {
  const byMethod = mock(async () => BY_METHOD)
  let signedIn = 0
  const signIn = mock(async (_minimum: number) =>
    unsignedJwt({ sub: identity.subject, exp: inFiveMinutes(), jti: String(++signedIn) }),
  )
  const answer = await requestRootToken({}, kernel, byMethod, async () => ({
    domainIssuer,
    adminKernel: ADMIN_KERNEL,
    identity,
    signIn,
    fetch: globalThis.fetch,
  })).catch((error: unknown) => error)
  return { answer, byMethod, signIn }
}

const refusal = (status: number, code?: string) =>
  Response.json(code === undefined ? {} : { code, retryable: false }, { status })

describe('the root token of an Instance', () => {
  test("is asked of Admin's origin with the person's sign-in", async () => {
    const answer = granted()
    const admin = adminWorker(Response.json(answer))
    const asked = await ask(`${admin.url}/issuer`)
    expect(asked.answer).toEqual(answer)
    expect(asked.byMethod).not.toHaveBeenCalled()
    expect(admin.requests).toEqual([
      {
        method: 'POST',
        path: '/v1/root-token',
        bearer: `Bearer ${await asked.signIn.mock.results[0]!.value}`,
        body: '{"instanceOrigin":"https://demo.eu.astrale.ai"}',
      },
    ])
  })

  test.each([['NO_GATE'], [undefined]])(
    'is asked by the Admin call when Admin does not serve the route (404 %s)',
    async (code) => {
      const { answer, byMethod } = await ask(adminWorker(refusal(404, code)).url)
      expect(answer).toEqual(BY_METHOD)
      expect(byMethod).toHaveBeenCalledTimes(1)
    },
  )

  test.each([
    [403, 'NOT_INSTANCE_OWNER', 'does not own the instance', '--as <identity>'],
    [403, 'LIMIT_REACHED', 'too many root tokens', 'Wait'],
    [403, 'SOMETHING_NEW', 'refused the request', '--as <identity>'],
    [401, 'PERSON_UNKNOWN', 'does not accept this sign-in', 'astrale auth login'],
    [503, 'ROOT_TOKEN_UNAVAILABLE', 'right now', 'Retry'],
  ])('a refusal %i %s is said with its code, and stands', async (status, code, why, hint) => {
    const admin = adminWorker(refusal(status, code))
    const { answer, byMethod } = await ask(admin.url)
    expect(answer).toMatchObject({
      code: 'ROOT_ACCESS_REFUSED',
      message: expect.stringContaining(`(${code})`),
      hint: expect.stringContaining(hint),
      details: { status, code },
    })
    expect((answer as Error).message).toContain(why)
    expect((answer as { hint?: string }).hint).toContain('asked as alice')
    expect(byMethod).not.toHaveBeenCalled()
    expect(admin.requests).toHaveLength(1)
  })

  test('a redirect is refused: the sign-in goes nowhere else', async () => {
    const elsewhere = adminWorker(Response.json(granted()))
    const admin = adminWorker(
      new Response(null, { status: 307, headers: { location: `${elsewhere.url}/v1/root-token` } }),
    )
    const { answer, byMethod } = await ask(admin.url)
    expect(answer).toMatchObject({
      code: 'ROOT_ACCESS_REFUSED',
      message: expect.stringContaining('redirect'),
    })
    expect(byMethod).not.toHaveBeenCalled()
    expect(elsewhere.requests).toEqual([])
  })

  test('a sign-in used too many times is renewed once', async () => {
    const answer = granted()
    const admin = adminWorker(refusal(403, 'PROOF_USED'), Response.json(answer))
    const asked = await ask(admin.url)
    expect(asked.answer).toEqual(answer)
    // The second asks for more than the first token has left, so it is another one.
    expect(asked.signIn.mock.calls[0]).toEqual([150])
    expect(asked.signIn.mock.calls[1]![0]).toBeGreaterThan(290)

    const again = adminWorker(refusal(403, 'PROOF_USED'), refusal(403, 'PROOF_USED'))
    expect((await ask(again.url)).answer).toMatchObject({ details: { code: 'PROOF_USED' } })
    expect(again.requests).toHaveLength(2)
  })

  test.each([
    ['a key', { name: 'ci', subject: 'ci' }, KERNEL],
    ['a service account', { name: 'robot', source: 'idp', subject: 'client_01' }, KERNEL],
    ['a Kernel the route cannot name', PERSON, 'https://host.test/kernel/demo'],
    // Its operators are not its owners, and the route knows owners alone.
    ["Admin's own Instance", PERSON, ADMIN_KERNEL],
  ])(
    'is asked by the Admin call for %s, and nothing is sent to the route',
    async (_, who, kernel) => {
      const admin = adminWorker()
      const { answer, signIn } = await ask(admin.url, who, kernel)
      expect(answer).toEqual(BY_METHOD)
      expect(signIn).not.toHaveBeenCalled()
      expect(admin.requests).toEqual([])
    },
  )

  test('sends no sign-in over http beyond this machine', async () => {
    const { answer, signIn } = await ask('http://admin.example')
    expect(answer).toMatchObject({ code: 'ROOT_ACCESS_REFUSED' })
    expect(signIn).not.toHaveBeenCalled()
  })

  test.each([
    ['the one --as names', 'carol', 'bob', 'carol'],
    ["the signed-in one the Instance's bookmark names", undefined, 'bob', 'bob'],
    ['the default one when the bookmark names a key', undefined, 'demo-root', 'alice'],
    ['the default one when the bookmark names a lost account', undefined, 'gone', 'alice'],
    ['the default one', undefined, undefined, 'alice'],
  ])('the account is %s', async (_case, as, bookmarked, expected) => {
    const home = await mkdtemp(join(tmpdir(), 'astrale-root-account-'))
    try {
      const createdAt = '2026-01-01T00:00:00.000Z'
      const person = (subject: string) => ({ subject, createdAt, source: 'idp', idp: 'workos' })
      await writeFile(
        join(home, 'identities.json'),
        JSON.stringify({
          version: 1,
          default: 'alice',
          identities: {
            alice: person('user_01'),
            bob: person('user_02'),
            'demo-root': { subject: 'root', createdAt, source: 'key' },
          },
        }),
      )
      const child = Bun.spawn(
        [
          process.execPath,
          '-e',
          `const { rootAccount } = await import(${JSON.stringify(join(import.meta.dir, '../admin/root-token.ts'))})
           process.stdout.write(await rootAccount(${JSON.stringify({ as })}, ${JSON.stringify(bookmarked)}))`,
        ],
        { env: { ...process.env, ASTRALE_HOME: home }, stdout: 'pipe', stderr: 'pipe' },
      )
      const [exit, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      expect(exit, stderr).toBe(0)
      expect(stdout).toBe(expected)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  test("uses the sign-in the CLI home holds for Admin's Kernel, never another", async () => {
    const home = await mkdtemp(join(tmpdir(), 'astrale-root-token-'))
    try {
      const admin = adminWorker(Response.json(granted()))
      const exp = inFiveMinutes()
      const token = (aud: string) => unsignedJwt({ sub: 'user_01', aud, exp })
      const at = '2026-01-01T00:00:00.000Z'
      const expires_at = new Date(Date.now() + 300_000).toISOString()
      await mkdir(join(home, 'idp-sessions'), { recursive: true })
      await writeFile(
        join(home, 'identities.json'),
        JSON.stringify({
          version: 1,
          default: 'alice',
          identities: {
            alice: { subject: 'user_01', createdAt: at, source: 'idp', idp: 'workos' },
          },
        }),
      )
      await writeFile(
        join(home, 'idp-sessions', 'alice.json'),
        JSON.stringify({
          identity: 'alice',
          idp: 'workos',
          issuer: 'https://idp.example.com',
          subject: 'user_01',
          access_token: token(KERNEL),
          expires_at,
          tokens: { [ADMIN_KERNEL]: { access_token: token(ADMIN_KERNEL), expires_at } },
          updatedAt: at,
        }),
      )
      const child = Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, 'root-token.driver.ts'),
          ADMIN_KERNEL,
          admin.url,
          KERNEL,
        ],
        { env: { ...process.env, ASTRALE_HOME: home }, stdout: 'pipe', stderr: 'pipe' },
      )
      const [exit, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      expect(exit, stderr).toBe(0)
      expect(stdout).toBe('root-token')
      expect(admin.requests).toEqual([
        expect.objectContaining({ bearer: `Bearer ${token(ADMIN_KERNEL)}` }),
      ])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
