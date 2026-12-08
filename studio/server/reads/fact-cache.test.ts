import { expect, test } from 'bun:test'

import { createFactCache } from './fact-cache'

test('at most `bound` facts are kept, the least recently read dropped first, never one being read', async () => {
  const loads: string[] = []
  let hold: (() => void) | undefined
  const cache = createFactCache({ freshMs: Infinity, keeps: () => true, bound: 2 }, async (key) => {
    loads.push(key)
    if (key === 'held') await new Promise<void>((resolve) => (hold = resolve))
    return key
  })
  await cache.read('a')
  await cache.read('b')
  await cache.read('a')
  await cache.read('c')
  // b was the least recently read
  await cache.read('a')
  await cache.read('b')
  expect(loads).toEqual(['a', 'b', 'c', 'b'])

  const held = cache.read('held')
  await cache.read('d')
  await cache.read('e')
  // the read under way is not dropped: a reader who comes now joins it
  const joined = cache.read('held')
  hold!()
  expect(await held).toBe('held')
  expect(await joined).toBe('held')
  expect(loads.filter((key) => key === 'held')).toHaveLength(1)
})
