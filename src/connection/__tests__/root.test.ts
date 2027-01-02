import { issuer } from '@astrale-os/sdk/auth'
import { ResponseError } from '@astrale-os/sdk/client'
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { InstanceRootToken } from '../../admin/instance'
import type { InstanceOwnership } from '../../lib/admin/ownership'
import type { AstraleConfig } from '../../lib/config'

import { requestState } from '../reasons'
import { rootCredential } from '../root'
import { withAdminClientSession, withResolvedClientSession } from '../session'

const KERNEL = issuer.accept('https://demo.eu.astrale.ai/api')
const TARGET = { url: KERNEL, kernelIssuer: KERNEL }
const OTHER = 'https://other.eu.astrale.ai/api'

const now = () => Math.floor(Date.now() / 1_000)

function rootToken(
  expiresAt: number,
  claims: object = {},
  answer: Partial<InstanceRootToken> = {},
): InstanceRootToken {
  const segment = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const payload = { iss: KERNEL, sub: 'root', aud: KERNEL, exp: expiresAt, ...claims }
  const token = `${segment({ alg: 'EdDSA', typ: 'JWT' })}.${segment(payload)}.${crypto.randomUUID()}`
  return { token, issuer: KERNEL, expiresAt, ...answer }
}

/** What an earlier command left of the Instance's id, and what this one leaves. */
function memory(id?: string) {
  const kept: (string | undefined)[] = []
  const remembered = async () => ({ id, keep: async (next?: string) => void kept.push(next) })
  return { kept, remembered }
}

/**
 * Root access over an Admin that answers with `tokens`, in order, then with the last one. With
 * `route`, it finds the Instance by itself, as `POST /v1/root-token` does.
 */
function access(
  tokens: readonly (InstanceRootToken | Error)[],
  ownership: InstanceOwnership = { status: 'owned', instance: '@demo' },
  options: object = { as: 'owner', url: KERNEL, root: true },
  { id, route = false }: { readonly id?: string; readonly route?: boolean } = {},
) {
  const { kept, remembered } = memory(id)
  const asked = { ownership: [] as unknown[], tokens: [] as unknown[] }
  const source = rootCredential(
    TARGET,
    options,
    {
      account: async ({ as }, bookmarked) => as ?? bookmarked ?? 'default',
      ownership: async (...input) => (asked.ownership.push(input), ownership),
      rootToken: async (admin, kernel, instance) => {
        const input = route ? [admin, kernel] : [admin, kernel, await instance()]
        const answer = tokens[Math.min(asked.tokens.push(input), tokens.length) - 1]!
        if (answer instanceof Error) throw answer
        return answer
      },
      remembered,
    },
    new Map(),
  )
  const resolve = (minimumRemainingSeconds = 60) =>
    source({ minimumRemainingSeconds }, {} as AstraleConfig)
  return { asked, kept, resolve }
}

describe('root access', () => {
  /** @evidence TEST-CLI-CONNECTION-ROOT-TOKEN-RENEWED */
  test('asks Admin once as the person --as names, and again only when the token no longer covers a request', async () => {
    const [short, long] = [rootToken(now() + 120), rootToken(now() + 300)]
    const { asked, resolve } = access([short, long])
    expect(await Promise.all([resolve(), resolve()])).toEqual([short.token, short.token])
    expect(await resolve()).toBe(short.token)
    expect(asked.tokens).toHaveLength(1)
    expect(await resolve(240)).toBe(long.token)
    expect(await resolve()).toBe(long.token)
    expect(asked).toEqual({
      ownership: [[{ as: 'owner' }, { url: KERNEL, issuer: KERNEL }]],
      tokens: [
        [{ as: 'owner' }, KERNEL, '@demo'],
        [{ as: 'owner' }, KERNEL, '@demo'],
      ],
    })
  })

  /** @evidence TEST-CLI-CONNECTION-ROOT-INSTANCE-REMEMBERED */
  test('looks the Instance up once, and not at all when Admin finds it by itself', async () => {
    const token = rootToken(now() + 300)
    const first = access([token])
    await first.resolve()
    expect(first.kept).toEqual(['@demo'])

    const next = access([token], undefined, undefined, { id: '@demo' })
    expect(await next.resolve()).toBe(token.token)
    expect(next.asked).toEqual({ ownership: [], tokens: [[{ as: 'owner' }, KERNEL, '@demo']] })
    expect(next.kept).toEqual([])

    const route = access([token], undefined, undefined, { route: true })
    expect(await route.resolve()).toBe(token.token)
    expect(route.asked).toEqual({ ownership: [], tokens: [[{ as: 'owner' }, KERNEL]] })
  })

  test.each([
    ['Admin refuses', new ResponseError(2004 as never, 'permission denied', 'inv' as never)],
    [
      'serves another Kernel',
      rootToken(now() + 300, { iss: OTHER, aud: OTHER }, { issuer: OTHER }),
    ],
  ])('replaces a remembered Instance that %s, and never uses its token', async (_case, stale) => {
    const right = rootToken(now() + 300)
    const { asked, kept, resolve } = access([stale, right], undefined, undefined, { id: '@old' })
    expect(await resolve()).toBe(right.token)
    expect(asked.tokens).toEqual([
      [{ as: 'owner' }, KERNEL, '@old'],
      [{ as: 'owner' }, KERNEL, '@demo'],
    ])
    expect(kept).toEqual([undefined, '@demo'])
  })

  test.each([
    [{ status: 'not-managed' }, 'INSTANCE_NOT_OWNED'],
    [{ status: 'owned', instance: '@demo' }, 'ROOT_ACCESS_REFUSED'],
  ] as const)('explains a refusal by what Admin holds now (%o)', async (owned, code) => {
    const refusal = new ResponseError(2004 as never, 'permission denied', 'inv' as never)
    for (const from of [{ id: '@demo' }, { route: true }]) {
      const { asked, resolve } = access([refusal], owned, undefined, from)
      await expect(resolve()).rejects.toMatchObject({ code })
      expect(asked.ownership).toHaveLength(1)
      expect(asked.tokens).toHaveLength(1)
    }
  })

  test('a request Admin did not answer is not followed by a lookup', async () => {
    const { asked, resolve } = access([new TypeError('fetch failed')], undefined, undefined, {
      id: '@demo',
    })
    await expect(resolve()).rejects.toMatchObject({ code: 'ROOT_ACCESS_REFUSED' })
    expect(asked.ownership).toEqual([])
  })

  test("asks Admin as the account the Instance's bookmark names, and names it in a refusal", async () => {
    const asked: unknown[] = []
    const source = rootCredential(
      { ...TARGET, defaultIdentity: 'bob' },
      { url: KERNEL, root: true },
      {
        account: async ({ as }, bookmarked) => as ?? bookmarked ?? 'default',
        ownership: async (admin) => (asked.push(admin), { status: 'owned', instance: '@demo' }),
        remembered: memory().remembered,
        rootToken: async (admin, _kernel, instance) => {
          await instance()
          asked.push(admin)
          throw new Error('permission denied')
        },
      },
      new Map(),
    )
    await expect(source({}, {} as AstraleConfig)).rejects.toMatchObject({
      code: 'ROOT_ACCESS_REFUSED',
      hint: expect.stringContaining('Admin was asked as bob.'),
    })
    expect(asked).toEqual([{ as: 'bob' }, { as: 'bob' }])
  })

  test('refuses a request longer than a fresh token lives, and says which --timeout fits', async () => {
    const options = { as: 'owner', url: KERNEL, root: true, timeout: '600000' }
    const long = access([rootToken(now() + 300)], undefined, options)
    await expect(long.resolve(620)).rejects.toMatchObject({
      code: 'CREDENTIAL_LIFETIME_INSUFFICIENT',
      hint: expect.stringMatching(
        /^Keep --timeout at 250000 or less .*`astrale execution result --wait` can be repeated/u,
      ),
    })
    await expect(access([rootToken(now() + 300)]).resolve(605)).rejects.toMatchObject({
      code: 'CREDENTIAL_LIFETIME_INSUFFICIENT',
      hint: expect.stringContaining('token lifetime'),
    })
  })

  test("names this machine's clock when a fresh token has less left than Admin gives it", async () => {
    await expect(access([rootToken(now() + 120)]).resolve(240)).rejects.toMatchObject({
      code: 'CREDENTIAL_LIFETIME_INSUFFICIENT',
      hint: expect.stringMatching(/^(?!.*--timeout).*clock/u),
    })
  })

  /** @evidence TEST-CLI-CONNECTION-ROOT-TOKEN-VERIFIED */
  test.each([
    ['answered for another Kernel', rootToken(now() + 300, {}, { issuer: OTHER })],
    ['issued by another Kernel', rootToken(now() + 300, { iss: OTHER })],
    ['meant for another audience', rootToken(now() + 300, { aud: OTHER })],
    ['meant for several audiences', rootToken(now() + 300, { aud: [KERNEL, OTHER] })],
    ['with no audience', rootToken(now() + 300, { aud: undefined })],
    ['already expired', rootToken(now() - 1)],
    ['whose expiry is misstated', rootToken(now() + 300, { exp: now() + 9_000 })],
    ['that cannot be read', { token: 'opaque', issuer: KERNEL, expiresAt: now() + 300 }],
  ])('refuses a root token %s, and asks again at the next request', async (_case, wrong) => {
    const right = rootToken(now() + 300)
    const { resolve } = access([wrong, right])
    await expect(resolve()).rejects.toMatchObject({ code: 'ROOT_TOKEN_INVALID' })
    expect(await resolve()).toBe(right.token)
  })

  /** @evidence TEST-CLI-CONNECTION-ROOT-REFUSAL-NAMES-ADMIN */
  test('says that Admin refused, never that the instance did, and that nothing was sent', async () => {
    const refusal = new ResponseError(2004 as never, 'permission denied', 'inv-admin' as never)
    const { asked, resolve } = access([rootToken(now() + 120), refusal])
    await resolve()
    // Rights withdrawn while a command runs end it at the next token.
    const failure = await resolve(240).catch((error: unknown) => error)
    expect(failure).toMatchObject({
      code: 'ROOT_ACCESS_REFUSED',
      message: `Admin did not give root access to ${KERNEL}: permission denied`,
      hint: expect.stringContaining('--as <identity>'),
      cause: refusal,
    })
    expect(requestState(failure).kind).toBe('unsent')
    await expect(resolve()).rejects.toMatchObject({ code: 'ROOT_ACCESS_REFUSED' })
    expect(asked.ownership).toHaveLength(1)
  })

  test.each([
    [{ status: 'not-owner', instance: '@demo' }, 'does not record you as its owner'],
    [{ status: 'not-managed' }, 'a local or foreign Kernel'],
    [{ status: 'ambiguous' }, 'Several Admin instances'],
  ] as const)('asks no token for an instance the account does not own (%o)', async (owned, why) => {
    const { asked, resolve } = access([rootToken(now() + 300)], owned)
    await expect(resolve()).rejects.toMatchObject({
      code: 'INSTANCE_NOT_OWNED',
      message: expect.stringContaining(why),
      hint: expect.stringMatching(/asked as owner\. --as <identity>/u),
    })
    expect(asked.tokens).toEqual([])
  })

  /** @evidence TEST-CLI-CONNECTION-ROOT-EXCLUSIVE */
  test('is refused with --creds, with --anonymous and on Admin, before anything opens', async () => {
    for (const [options, flag] of [
      [{ root: true, creds: 'token' }, '--creds'],
      [{ root: true, anonymous: true }, '--anonymous'],
    ] as const) {
      const pending = withResolvedClientSession(
        TARGET,
        options,
        {} as AstraleConfig,
        async () => undefined,
        () => {
          throw new Error('must not open')
        },
      )
      await expect(pending).rejects.toMatchObject({
        code: 'INVALID_FLAG',
        message: `--root cannot be combined with ${flag}.`,
      })
    }
    await expect(
      withAdminClientSession({ root: true }, async () => undefined),
    ).rejects.toMatchObject({ code: 'INVALID_FLAG', hint: expect.stringContaining('-i <domain>') })
  })

  /** @evidence TEST-CLI-CONNECTION-ROOT-LEAVES-NOTHING-ON-DISK */
  test.each([
    ['', '300'],
    [', on a machine a minute ahead', '238'],
  ])(
    'runs a Domain callable through its exchange%s, and writes no token, route or exchange',
    async (_clock, left) => {
      const home = await mkdtemp(join(tmpdir(), 'astrale-root-'))
      try {
        const child = Bun.spawn(
          [process.execPath, join(import.meta.dir, 'fixtures/root-session.ts')],
          {
            env: { ...process.env, ASTRALE_HOME: home, ROOT_TOKEN_LEFT: left },
            stdout: 'pipe',
            stderr: 'pipe',
          },
        )
        const [exit, stdout, stderr] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ])
        expect(exit, stderr).toBe(0)
        const { callable, caller, afterRoot, ordinary } = JSON.parse(stdout)
        const common = { value: 'ran', self: 'root-node', identity: 'root (--root)' }
        expect(callable).toEqual({ ...common, principal: 'domain' })
        expect(caller).toEqual({ ...common, principal: 'caller' })
        // The root token reaches its own Kernel alone; the Domain's issuer gets a delegation.
        expect(afterRoot.sent).toContainEqual({
          to: 'https://jobs-issuer.example',
          bearer: 'kernel-destination-envelope',
        })
        expect(afterRoot.sent).toContainEqual({
          to: 'https://kernel.example',
          bearer: 'domain-token',
        })
        expect(
          new Set(
            afterRoot.sent
              .filter(({ bearer }: { bearer?: string }) => bearer === 'root-token')
              .map(({ to }: { to: string }) => to),
          ),
        ).toEqual(new Set(['https://kernel.example']))
        // Every session of the process shares one ownership check and one token.
        expect(afterRoot.admin).toEqual([
          {
            ownership: { url: 'https://kernel.example', issuer: 'https://kernel.example' },
            options: { as: 'owner' },
          },
          { rootToken: '@instance', options: { as: 'owner' } },
        ])
        // Only where the Domain is installed, which the fixture itself recorded.
        // And the Instance's id, which is no credential.
        expect(Object.keys(afterRoot.files).sort()).toEqual([
          'session/admin-instances.json',
          'session/installations.json',
        ])
        expect(JSON.stringify(afterRoot.files)).not.toMatch(/token|proof|envelope|owner/)
        // The same command with another credential does leave a route.
        expect(ordinary.files).toContain('session/routes.json')
        expect(ordinary.admin).toEqual([])
      } finally {
        await rm(home, { recursive: true, force: true })
      }
    },
  )
})
