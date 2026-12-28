import { expect, mock, test } from 'bun:test'

const connection = await import('../../connection')
const events: string[] = []
let listed: () => unknown = () => []
mock.module('../../connection', () => ({
  ...connection,
  withAdminClientSession: (_options: unknown, action: (context: unknown) => unknown) =>
    action({
      graph: {},
      session: {
        call: async ({ target }: { target: unknown }) => {
          const creation = String(target).includes('createInstance')
          events.push(creation ? 'create' : 'list')
          return creation
            ? { id: '@created', slug: 'demo', url: '', state: 'provisioning' }
            : listed()
        },
      },
    }),
}))
const { createOwnedInstance } = await import('../admin/instances')
const create = () =>
  createOwnedInstance({ fleet: '@fleet' }, 'demo', 'operation-1', undefined, () => {
    events.push('sending')
  })

test('a creation is said to be sent after every read it starts from, and right before it is', async () => {
  await create().catch(() => undefined)
  expect(events.splice(0)).toEqual(['list', 'sending', 'create'])
  listed = () => {
    throw new Error('unreadable')
  }
  await expect(create()).rejects.toThrow('unreadable')
  expect(events).toEqual(['list'])
})
