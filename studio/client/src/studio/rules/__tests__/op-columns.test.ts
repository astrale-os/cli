import { expect, test } from 'bun:test'

import { columnsFrom, opColumns } from '../rule-mark'

test('the marks of a list stand in one column per operation it decides, in one order', () => {
  const columns = opColumns([['call'], ['traverse', 'read'], []])
  expect(columns).toEqual(['read', 'traverse', 'call'])
  // a row holds the columns from its first mark on: the last stands at the edge on every row
  expect(columnsFrom(columns, ['read'])).toEqual(['read', 'traverse', 'call'])
  expect(columnsFrom(columns, ['traverse', 'call'])).toEqual(['traverse', 'call'])
  expect(columnsFrom(columns, ['call'])).toEqual(['call'])
})
