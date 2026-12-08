import { expect, test } from 'bun:test'

import { standingWords, worstFirst } from './repositories'

test('among equal states, the ones needing the person go first, then by name; none read, last', () => {
  expect(
    worstFirst([
      { name: 'b', state: 'behind' },
      { name: 'a', state: 'behind' },
      { name: 'c', state: 'behind', need: 'other-branch' },
      { name: 'none' },
      { name: 'ok', state: 'current' },
      { name: 'cut', state: 'local-changes' },
    ]).map((one) => one.name),
  ).toEqual(['cut', 'c', 'a', 'b', 'ok', 'none'])
})

test('a repository whose state is not read is said by its branch alone', () => {
  expect(standingWords({ name: 'app', branch: 'main' })).toBe('main')
})
