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
const refusal = (code: number, reason: string, details = {}) =>
  new ResponseError(
    code as never,
    'Refused.',
    invocation.acceptInvocationId({ source: 'https://admin.example/api', id: 'request-1' }),
    { code: reason, details },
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

const existing = { ...created, fleetId: '@old', operationId: 'operation-1' }
const targets = () => sent.map(({ target }) => target.split('::')[0])

test('an Instance created through its Fleet resumes there, at every repeat', async () => {
  answer = (method) => (method === LIST ? [existing] : existing)
  await create()
  await create()
  expect(events).toEqual([LIST, 'sending', FLEET, LIST, 'sending', FLEET])
  expect(places).toEqual([])
  expect(sent[1]).toEqual({
    target: '@old::admin.astrale.ai:class.Fleet.method.createInstance',
    input: { operationId: 'operation-1', slug: 'demo' },
  })
})

test('an Instance created through its Organization resumes there', async () => {
  for (const refused of [refusal(4001, 'OPERATION_CONFLICT'), refusal(2004, 'ACCESS_DENIED')]) {
    sent.length = 0
    answer = (method) => {
      if (method === FLEET) throw refused
      return method === LIST ? [existing] : method === MINE ? workspace : existing
    }
    await create()
    expect(targets()).toEqual(['@old', '@acme'])
  }
  // A repeat names the place the first one selected, and asks nothing else.
  sent.length = 0
  await create(places[0]!)
  expect(targets()).toEqual(['@acme'])
})

test('any other refusal of the Fleet is the answer', async () => {
  for (const failed of [
    refusal(4001, 'INSTANCE_CAPACITY_UNAVAILABLE'),
    refusal(4001, 'OPERATION_CONFLICT', { reason: 'Failed.', rejection: 'Shell install failed' }),
  ]) {
    sent.length = 0
    answer = (method) => {
      if (method === LIST) return [existing]
      throw failed
    }
    await expect(create()).rejects.toBe(failed)
    expect(targets()).toEqual(['@old'])
  }
})

test('a new creation never reaches a Fleet that was not named', async () => {
  for (const code of ['OPERATION_CONFLICT', 'ORGANIZATION_QUOTA_REACHED']) {
    answer = (method) => {
      if (method === LIST) return []
      if (method === MINE) return workspace
      throw refusal(4001, code)
    }
    await expect(create()).rejects.toBeInstanceOf(ResponseError)
  }
  expect(events).not.toContain(FLEET)
})
