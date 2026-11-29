import { expect, test } from 'bun:test'

import { kindLabel } from './model'

test('a kind reads by the Scene’s words for it, one and several, else by its own word', () => {
  const words = {
    part: { one: 'Spare Part', many: 'Spare Parts' },
    depot: { one: 'Depot', many: 'Depot' },
  }
  expect(kindLabel('part', 1, words)).toBe('Spare Part')
  expect(kindLabel('part', 3, words)).toBe('Spare Parts')
  expect(kindLabel('depot', 2, words)).toBe('Depot')
  // a kind the Scene has no word for, and a Scene with none
  expect(kindLabel('route', 2, words)).toBe('Routes')
  expect(kindLabel('part', 2)).toBe('Parts')
  expect(kindLabel('policy', 2)).toBe('Policies')
  expect(kindLabel('class', 1)).toBe('Class')
})
