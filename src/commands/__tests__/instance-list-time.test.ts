import { ResponseError } from '@astrale-os/sdk/client'
import { beforeEach, expect, mock, test } from 'bun:test'

const instances = await import('../../lib/admin/instances')
const bookmarks = await import('../../lib/instance/bookmarks')

/** When each read of the inventory began, and the time it was given. */
let reads: { readonly at: number; readonly timeoutMs: number }[] = []
const unavailable = new ResponseError(5001, 'Unavailable.', {
  source: 'https://admin.test',
  id: 'instance-list',
} as ConstructorParameters<typeof ResponseError>[2])
const read = async ({ timeout }: { readonly timeout?: string }) => {
  reads.push({ at: performance.now(), timeoutMs: Number(timeout) })
  throw unavailable
}
mock.module('../../lib/admin/instances', () => ({
  ...instances,
  listInstanceInventory: read,
  listInstanceInventoryWithOwnership: read,
}))
mock.module('../../lib/instance/bookmarks', () => ({
  ...bookmarks,
  readInstances: async () => ({ active: '', instances: {} }),
}))
const { default: command } = await import('../instance/list')

beforeEach(() => {
  reads = []
})

test('--timeout bounds the whole command: each read is given what is left of it', async () => {
  await expect(command.action({ adminOnly: true, json: true, timeout: '1200' })).rejects.toThrow(
    'Unavailable.',
  )
  // The pauses of 100 and 300 ms fit; the next one, of 900 ms, does not.
  expect(reads).toHaveLength(3)
  const [first] = reads
  expect(first!.timeoutMs).toBeLessThanOrEqual(1_200)
  for (const { at, timeoutMs } of reads.slice(1)) {
    // Both clocks round, so a few milliseconds of difference mean nothing.
    expect(timeoutMs).toBeLessThanOrEqual(1_200 - (at - first!.at) + 5)
  }
})
