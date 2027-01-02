import type { SessionAuth } from '@astrale-os/sdk/client/session'

import { issuer } from '@astrale-os/sdk/auth'
import { afterAll, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { AdminRegistryApi } from '../../admin/registry'

import { AdminContract } from '../../admin/contract'
import { publishedRelease } from '../../admin/registry/deployment'

// The bookmarks are read under the home the process starts with: here, one of the test's own.
const priorHome = process.env.ASTRALE_HOME
const home = mkdtempSync(join(tmpdir(), 'cli-studio-host-'))
process.env.ASTRALE_HOME = home

// The sessions the CLI opens, as whom, and with what credential; each module keeps what the test
// does not replace.
const opened: unknown[] = []
const target = {
  url: 'https://beta.example.test',
  kernelIssuer: issuer.accept('https://beta.example.test'),
}
let adminRegistry: Partial<AdminRegistryApi> = {}
let adminTarget: { url: string; slug?: string } = { url: 'https://admin.example.test' }
const connection = await import('../../connection')
mock.module('../../connection', () => ({
  ...connection,
  withClientSession: async (
    options: unknown,
    action: (context: unknown) => Promise<unknown>,
    credential: unknown,
  ) => {
    opened.push({ options, credential })
    return action({
      target,
      session: 'session',
      graph: 'graph',
      auth: 'auth',
      self: async () => ({ id: 'root' }),
      credentialPrincipal: () => 'caller',
      identity: 'root',
    })
  },
  withAdminClientSession: async (
    _options: unknown,
    action: (context: unknown) => Promise<unknown>,
  ) => action({ target: adminTarget }),
}))
const registryModule = await import('../../admin/registry')
mock.module('../../admin/registry', () => ({
  ...registryModule,
  connectAdminRegistry: () => adminRegistry,
}))
const { cliStudioHost } = await import('..')
afterAll(() => {
  if (priorHome === undefined) delete process.env.ASTRALE_HOME
  else process.env.ASTRALE_HOME = priorHome
  rmSync(home, { recursive: true, force: true })
})

const bookmark = (
  instances: Record<string, { url: string; issuer?: string }>,
  active = 'staging',
) => writeFileSync(join(home, 'instances.json'), JSON.stringify({ version: 1, active, instances }))

test("Studio reads the CLI's bookmarks afresh: one another terminal adds is listed, one it switches to is used", async () => {
  bookmark({ staging: { url: 'https://staging.example' } })
  expect(await cliStudioHost.instances.bookmarks()).toEqual({
    active: 'staging',
    instances: { staging: { url: 'https://staging.example' } },
  })
  bookmark({
    staging: { url: 'https://staging.example' },
    team: { url: 'https://team.example', issuer: 'https://team.example' },
  })
  expect((await cliStudioHost.instances.bookmarks()).instances).toEqual({
    staging: { url: 'https://staging.example' },
    team: { url: 'https://team.example', issuer: 'https://team.example' },
  })
  expect(await cliStudioHost.instances.active()).toBe('staging')
  bookmark(
    { staging: { url: 'https://staging.example' }, team: { url: 'https://team.example' } },
    'team',
  )
  expect(await cliStudioHost.instances.active()).toBe('team')
})

test("a Kernel session presents the identity's own credential, outliving each one it mints by the margin asked", async () => {
  const handed = await cliStudioHost.sessions.withSession(
    { instance: 'beta', as: 'root', nestedTtlSeconds: 120 },
    async (session) => session,
  )
  expect(opened).toEqual([
    {
      options: { instance: 'beta', as: 'root' },
      credential: { principal: 'caller', nestedTtlSeconds: 120 },
    },
  ])
  // Studio is handed the session, its graph and auth, and where it reaches: nothing else of the CLI's
  expect(handed).toEqual({ target, session: 'session', graph: 'graph', auth: 'auth' } as never)
})

test("a root session is the instance's root, which the account named asks Admin for: no local identity signs it", async () => {
  opened.length = 0
  const handed = await cliStudioHost.sessions.withRootSession(
    { instance: 'beta', as: 'owner', nestedTtlSeconds: 120 },
    async (session) => session,
  )
  expect(opened).toEqual([
    {
      options: { instance: 'beta', as: 'owner', root: true },
      credential: { principal: 'caller', nestedTtlSeconds: 120 },
    },
  ])
  expect(handed).toEqual({ target, session: 'session', graph: 'graph', auth: 'auth' } as never)
})

test("a session Studio serves holds its routes in memory: nothing of it reaches the CLI's state on disk", () => {
  const auth = { ttlSeconds: 60, resolve: async () => ({ kind: 'anonymous' }) } as SessionAuth
  const options = cliStudioHost.sessions.ephemeralOptions(target, auth)
  expect('routeStore' in options).toBe(false)
  expect(options.auth).toBe(auth)
  expect(options.url).toBe(target.kernelIssuer)
})

test("Admin's Domains are read by Admin's contract, whole or not at all, from the Admin instance named", async () => {
  const keys = AdminContract.properties.domain
  const node = (props: Record<string, unknown>) => ({ id: 'n', props })
  const pages = [
    { nodes: [node({ [keys.origin]: 'shell.astrale.ai', [keys.name]: 'Shell' })], next: 'c1' },
    { nodes: [node({ [keys.name]: 'No origin' })] },
  ]
  const asked: unknown[] = []
  adminRegistry = {
    domains: async (page) => {
      asked.push(page)
      return pages.shift() as never
    },
  }
  const read = await cliStudioHost.registry.withSession(async (admin) => [
    admin.admin,
    await admin.domains({ size: 2 }),
    await admin.domains({ size: 2, after: 'c1' }),
  ])
  expect(read).toEqual([
    // a bookmark's slug when it has one, else its URL
    'https://admin.example.test',
    { domains: [{ origin: 'shell.astrale.ai', name: 'Shell' }], next: 'c1' },
    { domains: undefined },
  ])
  expect(asked).toEqual([{ size: 2 }, { size: 2, after: 'c1' }])
  adminTarget = { url: 'https://admin.example.test', slug: 'admin' }
  expect(await cliStudioHost.registry.withSession(async (admin) => admin.admin)).toBe('admin')
})

test('a registry read is refused as `astrale domain versions --json` refuses it', () => {
  const { RegistryError } = registryModule
  const missing = new RegistryError(
    'REGISTRY_DOMAIN_NOT_FOUND',
    'absent.astrale.ai is not readable.',
    {
      origin: 'absent.astrale.ai',
    },
  )
  expect(cliStudioHost.registry.refusal(missing)).toEqual({
    code: 'REGISTRY_DOMAIN_NOT_FOUND',
    message: 'absent.astrale.ai is not readable.',
    details: { origin: 'absent.astrale.ai' },
  })
  expect(cliStudioHost.registry.refusal(new Error('boom'))).toMatchObject({
    code: 'REGISTRY_UNAVAILABLE',
    details: { reason: 'client' },
  })
})

test('a release is read as Admin reads it when it publishes; only a deployment that did not answer now is read again', () => {
  const { RegistryError } = registryModule
  expect(cliStudioHost.releases.published).toBe(publishedRelease)
  const { retryable } = cliStudioHost.releases
  expect(
    retryable(
      new RegistryError('PUBLICATION_RELEASE_UNREACHABLE', 'The deployment cannot answer now.', {
        reason: 'http-503',
        retryable: true,
      }),
    ),
  ).toBe(true)
  expect(
    retryable(
      new RegistryError('PUBLICATION_RELEASE_UNREACHABLE', 'The deployment serves no release.', {
        reason: 'release-absent',
      }),
    ),
  ).toBe(false)
  // only the CLI's own refusal says so
  expect(retryable(Object.assign(new Error('busy'), { details: { retryable: true } }))).toBe(false)
})

test("a View is named by the Kernel's Path grammar, by any name a Schema may declare, and refused in the CLI's words", () => {
  const { views } = cliStudioHost
  expect(
    ['issues', 'issueBoard', 'issue_board'].map((name) => views.path('issues.example.dev', name)),
  ).toEqual([
    '/:issues.example.dev:view.issues',
    '/:issues.example.dev:view.issueBoard',
    '/:issues.example.dev:view.issue_board',
  ])
  expect(() => views.path('issues.example.dev', 'two words')).toThrow('is not a valid ViewPath')
  expect(views.refusal({ status: 'not-owner', instance: '@admin-instance' })).toBe(
    'You are not the owner of this instance in Admin: Admin does not record you as its owner.',
  )
})
