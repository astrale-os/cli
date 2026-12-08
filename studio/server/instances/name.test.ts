import { expect, test } from 'bun:test'

import { liveReaderOf } from './name'

test('a request reads an instance as its root unless it names an identity by its Node id', () => {
  expect(liveReaderOf('alpha', undefined)).toEqual({ instance: 'alpha' })
  expect(liveReaderOf('alpha', null)).toEqual({ instance: 'alpha' })
  expect(liveReaderOf('alpha', 'ada_1.x-y')).toEqual({ instance: 'alpha', as: 'ada_1.x-y' })
  for (const as of ['', 'a b', '../root', 'x'.repeat(256), 7, {}, ['ada']])
    expect(liveReaderOf('alpha', as)).toHaveProperty('problem')
  // the instance is checked first, whoever reads it
  expect(liveReaderOf('-i', 'ada')).toHaveProperty('problem')
})
