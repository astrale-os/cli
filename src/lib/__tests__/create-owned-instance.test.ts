import { ResponseError } from '@astrale-os/sdk/client'
import { invocation } from '@astrale-os/sdk/invocation'
import { beforeEach, expect, mock, test } from 'bun:test'

const connection = await import('../../connection')
const events: string[] = []
const sent: { target: string; input: unknown }[] = []
const created = { id: '@created', slug: 'demo', url: 'https://demo.test', state: 'provisioning' }
let answer: (method: string) => unknown
mock.module('../../connection', () => ({
  ...connection,
  withAdminClientSession: (_options: unknown, action: (context: unknown) => unknown) =>
    action({
      graph: {},
      session: {
        call: async ({ target, input }: { target: unknown; input: unknown }) => {
          const method = /class\.(.*)$/u.exec(String(target))![1]!
          events.push(method)
          if (method.endsWith('createInstance')) sent.push({ target: String(target), input })
          return answer(method)
        },
      },
    }),
}))
const { createOwnedInstance } = await import('../admin/instances')

const places: unknown[] = []
const create = (options: object = {}) =>
  createOwnedInstance(
    options,
    'demo',
    'operation-1',
    (place) => places.push(place),
    () => {
      events.push('sending')
    },
  )
const workspace = {
  organizations: [
    { id: '@acme', name: 'Acme', creation: { places: [{ id: '@shared', kind: 'fleet' }] } },
  ],
  instances: [],
}
const refusal = (code: number, reason: string) =>
  new ResponseError(
    code as never,
    'Refused.',
    invocation.acceptInvocationId({ source: 'https://admin.example/api', id: 'request-1' }),
    { code: reason, details: {} },
  )
const LIST = 'Instance:list'
const MINE = 'Organization:mine'
const ORGANIZATION = 'Organization.method.createInstance'
const FLEET = 'Fleet.method.createInstance'

beforeEach(() => {
  for (const kept of [events, sent, places]) kept.length = 0
  answer = (method) => (method === LIST ? [] : method === MINE ? workspace : created)
})

test('creates in the Organization, after every read and right after saying it is sent', async () => {
  await create()
  expect(events).toEqual([LIST, MINE, 'sending', ORGANIZATION])
  expect(places).toEqual([{ organization: '@acme', on: '@shared' }])
  expect(sent).toEqual([
    {
      target: '@acme::admin.astrale.ai:class.Organization.method.createInstance',
      input: { operationId: 'operation-1', slug: 'demo', on: '@shared' },
    },
  ])
})

test('a creation that could not read what it starts from is never said to be sent', async () => {
  answer = () => {
    throw new Error('unreadable')
  }
  await expect(create()).rejects.toThrow('unreadable')
  await expect(create({ fleet: '@fleet' })).rejects.toThrow('unreadable')
  expect(events).toEqual([LIST, LIST])
})

test('a named Fleet is asked itself, and reads no Organization', async () => {
  await create({ fleet: '@fleet', organization: '@acme' })
  expect(events).toEqual([LIST, 'sending', FLEET])
  expect(sent).toEqual([
    {
      target: '@fleet::admin.astrale.ai:class.Fleet.method.createInstance',
      input: { operationId: 'operation-1', slug: 'demo', organization: '@acme' },
    },
  ])
})

test('an Instance created through its Fleet resumes there, with the same operation', async () => {
  const existing = { ...created, fleetId: '@old', fleet: '@old', operationId: 'operation-1' }
  const conflict = refusal(4001, 'OPERATION_CONFLICT')
  answer = (method) => {
    if (method === LIST) return [existing]
    if (method === MINE) return workspace
    if (method === ORGANIZATION) throw conflict
    return existing
  }
  await expect(create()).resolves.toMatchObject({ id: '@created' })
  expect(sent.map(({ target }) => target)).toEqual([
    '@acme::admin.astrale.ai:class.Organization.method.createInstance',
    '@old::admin.astrale.ai:class.Fleet.method.createInstance',
  ])

  // Without access to that Fleet, the conflict is what the person can act on.
  const denying = answer
  answer = (method) => {
    if (method === FLEET) throw refusal(2004, 'ACCESS_DENIED')
    return denying(method)
  }
  await expect(create()).rejects.toBe(conflict)
})

test('no other refusal, and no new creation, ever falls back to a Fleet', async () => {
  for (const code of ['OPERATION_CONFLICT', 'ORGANIZATION_QUOTA_REACHED']) {
    events.length = 0
    answer = (method) => {
      if (method === LIST) return []
      if (method === MINE) return workspace
      throw refusal(4001, code)
    }
    await expect(create()).rejects.toBeInstanceOf(ResponseError)
    expect(events).not.toContain(FLEET)
  }
})
