import { describe, expect, test } from 'bun:test'

import { displayPath } from './folders'

describe('a folder as a reader writes it', () => {
  test('their home folder is ~, and nothing else is shortened', () => {
    expect(displayPath('/Users/ann/work/shop', '/Users/ann')).toBe('~/work/shop')
    expect(displayPath('/Users/ann', '/Users/ann')).toBe('~')
    expect(displayPath('/Users/annabel/shop', '/Users/ann')).toBe('/Users/annabel/shop')
    expect(displayPath('/srv/shop', '/Users/ann')).toBe('/srv/shop')
  })
})
