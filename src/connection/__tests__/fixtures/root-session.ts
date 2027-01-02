/**
 * Subprocess fixture for root.test.ts: two commands run as the Instance's root against a Kernel and
 * a Domain that answer over a fake network, one callable of that Domain and one as root itself, then
 * one with an explicit credential to show what an ordinary session leaves on disk.
 *
 * Env: ASTRALE_HOME (required), ROOT_TOKEN_LEFT (seconds by this machine's clock, 300 by default). Stdout: every bearer each host received and every file of the home.
 */
import { issuer } from '@astrale-os/sdk/auth'
import { Path } from '@astrale-os/sdk/graph/path'
import { mock } from 'bun:test'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const KERNEL = issuer.accept('https://kernel.example')
const DOMAIN = issuer.accept('https://jobs-issuer.example')
const WORKER = 'https://jobs-worker.example/invoke'
const CALLABLE = Path.parse('/:jobs.example:function.run')
const expiresAt = Math.floor(Date.now() / 1_000) + Number(process.env.ROOT_TOKEN_LEFT ?? 300)

const segment = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (claims: object, name: string) =>
  `${segment({ alg: 'EdDSA', typ: 'JWT' })}.${segment(claims)}.${name}`
const root = jwt({ iss: KERNEL, sub: 'root-node', aud: KERNEL, exp: expiresAt }, 'root-token')
const proof = jwt(
  {
    iss: KERNEL,
    sub: 'root-node',
    aud: KERNEL,
    exp: expiresAt,
    delegation: { v: 1, expr: { kind: 'identity', id: 'root-node' } },
  },
  'root-proof',
)
const exchanged = jwt(
  {
    iss: DOMAIN,
    sub: 'jobs',
    aud: KERNEL,
    exp: expiresAt,
    grant: { v: 1, expr: { kind: 'identity', credential: proof } },
  },
  'domain-token',
)

const admin: unknown[] = []
mock.module('../../../lib/admin/instances', () => ({
  resolveInstanceOwnership: async (options: object, kernel: object) => {
    admin.push({ ownership: kernel, options })
    return { status: 'owned', instance: '@instance' }
  },
}))
const rootTokens = { ...(await import('../../../lib/admin/root-token')) }
mock.module('../../../lib/admin/root-token', () => ({
  ...rootTokens,
  retrieveInstanceRootToken: async (
    options: object,
    _kernel: string,
    instance: () => Promise<string>,
  ) => {
    admin.push({ rootToken: await instance(), options })
    return { token: root, issuer: KERNEL, expiresAt }
  },
}))

const sent: { readonly to: string; readonly bearer: string | undefined }[] = []
const named = (token: unknown) =>
  typeof token === 'string' ? (token.split('.').at(-1) ?? token) : undefined
const json = (value: object, type = 'application/json') =>
  new Response(JSON.stringify(value), {
    headers: { 'content-type': type, 'cache-control': 'no-store' },
  })

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const response = await answer(url, init)
  Object.defineProperty(response, 'url', { value: url })
  return response
}) as typeof fetch

async function answer(url: string, init?: RequestInit): Promise<Response> {
  const host = new URL(url).origin
  if (url.endsWith('/.well-known/openid-configuration')) {
    return json({
      issuer: host,
      jwks_uri: `${host}/.well-known/jwks.json`,
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['EdDSA'],
      token_exchange_endpoint: `${host}/.well-known/astrale/token`,
    })
  }
  if (url.endsWith('/.well-known/astrale/token')) {
    sent.push({ to: host, bearer: new Headers(init?.headers).get('authorization')?.slice(7) })
    return json({ token: exchanged, expiresAt }, 'application/vnd.astrale+json')
  }
  const { requestId, call, credential } = JSON.parse(
    await new Response(init?.body as never).text(),
  ) as { requestId: number; call: { target: unknown; input: object }; credential?: string }
  sent.push({ to: host, bearer: named(credential) })
  const invocation = { source: KERNEL, id: crypto.randomUUID() }
  const reply = (body: object) =>
    json({ requestId, invocation, ...body }, 'application/vnd.astrale+json')
  if (url === WORKER) return reply({ result: 'ran' })
  const target = JSON.stringify(call.target)
  if (target.includes('jobs.example')) {
    const served = { id: 'function-1', version: `sha256:${'2'.padStart(64, '0')}` }
    const via = { kind: 'via', function: served, issuer: KERNEL }
    return reply({ kind: 'redirect', redirect: { route: { endpoint: { http: WORKER }, via } } })
  }
  if (target.includes('whoami')) {
    return reply({
      result: {
        id: 'root-node',
        iss: KERNEL,
        sub: 'root-node',
        frozen: false,
        requiredClaims: [],
      },
    })
  }
  return reply({ result: 'kernel-destination-envelope' })
}

async function files(directory: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  for (const name of await readdir(directory, { recursive: true })) {
    const path = join(directory, name)
    if ((await stat(path)).isFile()) found[name] = await readFile(path, 'utf8')
  }
  return found
}

const home = process.env.ASTRALE_HOME!
const { INSTALLATION_CACHE } = await import('../../../state/installations')
const { withClientSession } = await import('../../session')
await INSTALLATION_CACHE.set(KERNEL, 'jobs.example', { issuer: DOMAIN })

const target = { url: KERNEL, json: true }
const run = (options: object, credential: Parameters<typeof withClientSession>[2]) =>
  withClientSession(
    { ...target, ...options },
    async (context) => ({
      value: await context.session.call({ target: CALLABLE.raw, input: {} } as never),
      self: (await context.self()).id,
      principal: context.credentialPrincipal(),
      identity: context.identity,
    }),
    credential,
  )

const callable = await run({ root: true, as: 'owner' }, { principal: 'callable', path: CALLABLE })
const caller = await run({ root: true, as: 'owner' }, { principal: 'caller' })
const afterRoot = { sent: sent.splice(0), admin: admin.splice(0), files: await files(home) }
await run({ creds: root }, { principal: 'caller' })
const ordinary = { admin: admin.splice(0), files: Object.keys(await files(home)) }
console.log(JSON.stringify({ callable, caller, afterRoot, ordinary }))
