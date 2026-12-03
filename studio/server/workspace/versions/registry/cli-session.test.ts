import { expect, test } from 'bun:test'

import type { AdminRegistryApi } from '../../../../../src/admin/registry'
import type { ConnectionContext } from '../../../../../src/connection'
import type { AdminSessionOpener } from './cli-session'

import { AdminContract } from '../../../../../src/admin/contract'
import { RegistryError } from '../../../../../src/admin/registry'
import { AstraleError } from '../../../../../src/errors'
import { publication, revision } from '../test-fixtures'
import { createCliSessionRegistry } from './cli-session'

const document = (origin: string, versions: string[]) => ({
  format: 'astrale.registry-index',
  version: 1,
  origin,
  publications: versions.map((version) => publication(version, revision(version))),
})

/** Sessions opened, each running its work against `registry` and `session`. */
function opener(
  registry: Partial<AdminRegistryApi>,
  session: Partial<ConnectionContext> = {},
): { open: AdminSessionOpener; sessions: () => number } {
  let sessions = 0
  return {
    open: (work) => {
      sessions += 1
      return work(registry as AdminRegistryApi, session as ConnectionContext)
    },
    sessions: () => sessions,
  }
}

test('one session answers every origin asked; a refusal is its own origin alone', async () => {
  const { open, sessions } = opener({
    index: async (origin) => {
      if (origin === 'absent.astrale.ai')
        throw new RegistryError('REGISTRY_DOMAIN_NOT_FOUND', 'absent.astrale.ai is not readable.', {
          origin,
        })
      if (origin === 'other.astrale.ai') return document('elsewhere.astrale.ai', []) as never
      if (origin === 'broken.astrale.ai')
        return { ...document(origin, ['1.0.0']), publications: [{ version: '1.0.0' }] } as never
      return document(origin, ['1.0.0']) as never
    },
  })
  const registry = createCliSessionRegistry({ open })
  const answers = await registry.indexes([
    'issues.astrale.ai',
    'absent.astrale.ai',
    'other.astrale.ai',
    'broken.astrale.ai',
  ])
  expect(sessions()).toBe(1)
  expect(answers.get('issues.astrale.ai')).toMatchObject({
    status: 'ok',
    value: { origin: 'issues.astrale.ai', publications: [{ version: '1.0.0' }] },
  })
  // not readable and absent are one answer, the CLI's
  expect(answers.get('absent.astrale.ai')).toMatchObject({
    status: 'not-found',
    code: 'REGISTRY_DOMAIN_NOT_FOUND',
    message: 'absent.astrale.ai is not readable.',
  })
  // an index is admitted whole, and only for the origin asked
  expect(answers.get('other.astrale.ai')?.status).toBe('failed')
  expect(answers.get('broken.astrale.ai')?.status).toBe('failed')
})

test('a session reads at most four origins at once', async () => {
  let reading = 0
  let most = 0
  const { open } = opener({
    index: async (origin) => {
      most = Math.max(most, ++reading)
      await Bun.sleep(2)
      reading -= 1
      return document(origin, []) as never
    },
  })
  const origins = Array.from({ length: 10 }, (_, index) => `d${index}.astrale.ai`)
  const answers = await createCliSessionRegistry({ open }).indexes(origins)
  expect([...answers.values()].every((answer) => answer.status === 'ok')).toBe(true)
  expect(most).toBe(4)
})

test("without a session every origin answers the CLI's refusal, under the status it stands for", async () => {
  const cases: Array<[AstraleError, string]> = [
    [new AstraleError('IDP_SESSION_MISSING', 'Not signed in.', 'Run astrale login.'), 'signed-out'],
    [
      new RegistryError('REGISTRY_UNAVAILABLE', 'Admin did not answer.', {
        reason: 'transport',
        retryable: true,
      }),
      'offline',
    ],
    [new RegistryError('REGISTRY_UNAVAILABLE', 'Unreadable.', { reason: 'client' }), 'failed'],
    [new AstraleError('ADMIN_FORBIDDEN', 'Refused.'), 'refused'],
  ]
  for (const [error, status] of cases) {
    const registry = createCliSessionRegistry({
      open: () => Promise.reject(error),
    })
    const answers = await registry.indexes(['a.astrale.ai', 'b.astrale.ai'])
    for (const origin of ['a.astrale.ai', 'b.astrale.ai'])
      expect(answers.get(origin)).toMatchObject({
        status,
        code: error.code,
        message: error.message,
      })
  }
})

test('a read that outlives its deadline answers offline; the rest of its question stands', async () => {
  const { open } = opener({
    index: (origin) =>
      origin === 'slow.astrale.ai'
        ? new Promise(() => undefined)
        : Promise.resolve(document(origin, []) as never),
  })
  const registry = createCliSessionRegistry({ open, limits: { index: 20, bundle: 20 } })
  const answers = await registry.indexes(['slow.astrale.ai', 'quick.astrale.ai'])
  expect(answers.get('quick.astrale.ai')?.status).toBe('ok')
  expect(answers.get('slow.astrale.ai')).toMatchObject({
    status: 'offline',
    message: expect.stringContaining('no answer in time'),
  })
  const bundle = await createCliSessionRegistry({
    open: () => new Promise(() => undefined),
    limits: { index: 20, bundle: 20 },
  }).bundle('slow.astrale.ai', '1.0.0', '/tmp/never')
  expect(bundle.status).toBe('offline')
})

test('a bundle is taken only as the verified receipt of the Publication asked', async () => {
  const receipt = (version: string) => ({
    format: 'astrale.registry-bundle',
    version: 1,
    publication: { origin: 'shell.astrale.ai', version },
    bundle: { digest: `sha256:${'c'.repeat(64)}`, mediaType: 'application/json', size: 3 },
  })
  const written: string[] = []
  const { open } = opener({
    bundle: async (_origin, version, output) => {
      written.push(output)
      return receipt(version === '0.9.1' ? version : '0.0.1') as never
    },
  })
  const registry = createCliSessionRegistry({ open })
  expect(await registry.bundle('shell.astrale.ai', '0.9.1', '/scratch/a.bundle')).toMatchObject({
    status: 'ok',
    value: { digest: `sha256:${'c'.repeat(64)}`, size: 3 },
  })
  expect((await registry.bundle('shell.astrale.ai', '1.0.0', '/scratch/b.bundle')).status).toBe(
    'failed',
  )
  expect(written).toEqual(['/scratch/a.bundle', '/scratch/b.bundle'])
})

test("the registry Domains are the caller's own Query of Admin Domain Nodes, page by page", async () => {
  const keys = AdminContract.properties.domain
  const node = (origin: string, name: string) => ({
    kind: 'value',
    value: { id: origin, props: { [keys.origin]: origin, [keys.name]: name } },
  })
  const pages = [
    { result: { kind: 'nodes', nodes: [node('shell.astrale.ai', 'Shell')] }, page: { next: 'c1' } },
    { result: { kind: 'nodes', nodes: [node('admin.astrale.ai', 'Admin')] }, page: {} },
  ]
  const cursors: Array<string | undefined> = []
  const { open } = opener(
    {},
    {
      target: { slug: 'admin', url: 'https://admin.example.test' } as never,
      graph: {
        query: async (_query: unknown, options: { page: { after?: string } }) => {
          cursors.push(options.page.after)
          return pages.shift()
        },
      } as never,
    },
  )
  const listing = await createCliSessionRegistry({ open }).domains()
  expect(listing).toMatchObject({
    status: 'ok',
    value: {
      source: 'admin-graph-query',
      admin: 'admin',
      complete: true,
      domains: [
        { origin: 'admin.astrale.ai', name: 'Admin' },
        { origin: 'shell.astrale.ai', name: 'Shell' },
      ],
    },
  })
  expect(cursors).toEqual([undefined, 'c1'])

  const endless = opener(
    {},
    {
      target: { url: 'https://admin.example.test' } as never,
      graph: {
        query: async () => ({ result: { kind: 'nodes', nodes: [] }, page: { next: 'more' } }),
      } as never,
    },
  )
  const bounded = await createCliSessionRegistry({ open: endless.open }).domains()
  expect(bounded.status === 'ok' && bounded.value).toMatchObject({
    complete: false,
    admin: 'https://admin.example.test',
  })
})
