import { expect, test } from 'bun:test'

import type { HostAdminSession } from '../../../../host'

import { installTestHost } from '../../../test-host'
import { publication, revision } from '../test-fixtures'
import { createCliSessionRegistry } from './cli-session'

const document = (origin: string, versions: string[]) => ({
  format: 'astrale.registry-index',
  version: 1,
  origin,
  publications: versions.map((version) => publication(version, revision(version))),
})

/** The host's Admin sessions, each running its work against `session`; and how many opened. */
function opener(session: Partial<HostAdminSession>): { sessions: () => number } {
  let sessions = 0
  installTestHost({
    registry: {
      withSession: (work) => {
        sessions += 1
        return work({ admin: 'admin', ...session } as HostAdminSession)
      },
    },
  })
  return { sessions: () => sessions }
}

/** A refusal as the CLI throws one: coded, with its details. */
const refused = (code: string, message: string, details?: Record<string, unknown>) =>
  Object.assign(new Error(message), { code, details })

test('one session answers every origin asked; a refusal is its own origin alone', async () => {
  const { sessions } = opener({
    index: async (origin) => {
      if (origin === 'absent.astrale.ai')
        throw refused('REGISTRY_DOMAIN_NOT_FOUND', 'absent.astrale.ai is not readable.', {
          origin,
        })
      if (origin === 'other.astrale.ai') return document('elsewhere.astrale.ai', [])
      if (origin === 'broken.astrale.ai')
        return { ...document(origin, ['1.0.0']), publications: [{ version: '1.0.0' }] }
      return document(origin, ['1.0.0'])
    },
  })
  const registry = createCliSessionRegistry()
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
  opener({
    index: async (origin) => {
      most = Math.max(most, ++reading)
      await Bun.sleep(2)
      reading -= 1
      return document(origin, [])
    },
  })
  const origins = Array.from({ length: 10 }, (_, index) => `d${index}.astrale.ai`)
  const answers = await createCliSessionRegistry().indexes(origins)
  expect([...answers.values()].every((answer) => answer.status === 'ok')).toBe(true)
  expect(most).toBe(4)
})

test('a read that outlives its deadline answers offline; the rest of its question stands', async () => {
  opener({
    index: (origin) =>
      origin === 'slow.astrale.ai'
        ? new Promise(() => undefined)
        : Promise.resolve(document(origin, [])),
  })
  const registry = createCliSessionRegistry({ limits: { index: 20, bundle: 20 } })
  const answers = await registry.indexes(['slow.astrale.ai', 'quick.astrale.ai'])
  expect(answers.get('quick.astrale.ai')?.status).toBe('ok')
  expect(answers.get('slow.astrale.ai')).toMatchObject({
    status: 'offline',
    message: expect.stringContaining('no answer in time'),
  })
  installTestHost({ registry: { withSession: () => new Promise(() => undefined) } })
  const bundle = await createCliSessionRegistry({ limits: { index: 20, bundle: 20 } }).bundle(
    'slow.astrale.ai',
    '1.0.0',
    '/tmp/never',
  )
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
  opener({
    bundle: async (_origin, version, output) => {
      written.push(output)
      return receipt(version === '0.9.1' ? version : '0.0.1')
    },
  })
  const registry = createCliSessionRegistry()
  expect(await registry.bundle('shell.astrale.ai', '0.9.1', '/scratch/a.bundle')).toMatchObject({
    status: 'ok',
    value: { digest: `sha256:${'c'.repeat(64)}`, size: 3 },
  })
  expect((await registry.bundle('shell.astrale.ai', '1.0.0', '/scratch/b.bundle')).status).toBe(
    'failed',
  )
  expect(written).toEqual(['/scratch/a.bundle', '/scratch/b.bundle'])
})

test("the registry Domains are the caller's own, read page by page from the Admin instance named", async () => {
  const pages = [
    { domains: [{ origin: 'shell.astrale.ai', name: 'Shell' }], next: 'c1' },
    { domains: [{ origin: 'admin.astrale.ai', name: 'Admin' }] },
  ]
  const cursors: Array<string | undefined> = []
  opener({
    admin: 'admin',
    domains: async (page) => {
      cursors.push(page.after)
      return pages.shift()!
    },
  })
  const listing = await createCliSessionRegistry().domains()
  expect(listing).toMatchObject({
    status: 'ok',
    value: {
      admin: 'admin',
      complete: true,
      domains: [
        { origin: 'admin.astrale.ai', name: 'Admin' },
        { origin: 'shell.astrale.ai', name: 'Shell' },
      ],
    },
  })
  expect(cursors).toEqual([undefined, 'c1'])

  opener({
    admin: 'https://admin.example.test',
    domains: async () => ({ domains: [], next: 'more' }),
  })
  const bounded = await createCliSessionRegistry().domains()
  expect(bounded.status === 'ok' && bounded.value).toMatchObject({
    complete: false,
    admin: 'https://admin.example.test',
  })

  opener({ domains: async () => ({ domains: undefined }) })
  expect((await createCliSessionRegistry().domains()).status).toBe('failed')
})
