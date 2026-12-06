import { expect, test } from 'bun:test'

import { BUILD_SOURCE, liveSource, sourceKey, sourceOfQuery, sourceQuery } from './source'

test('a Live read names its instance, and the identity it views it as, in its query', () => {
  for (const source of [BUILD_SOURCE, liveSource('alpha'), liveSource('alpha', 'ada.1')]) {
    const query = sourceQuery(source)
    expect(sourceOfQuery(new URLSearchParams(query))).toEqual(source)
  }
  expect(sourceQuery(liveSource('alpha'))).toBe('live=alpha')
  expect(sourceQuery(liveSource('alpha', 'a b'))).toBe('live=alpha&as=a%20b')
  // an identity named without an instance names no Live read
  expect(sourceOfQuery(new URLSearchParams('as=ada'))).toEqual(BUILD_SOURCE)
})

test('each reader of an instance is its own source', () => {
  const keys = [BUILD_SOURCE, liveSource('alpha'), liveSource('alpha', 'ada'), liveSource('beta')]
  expect(new Set(keys.map(sourceKey)).size).toBe(keys.length)
  expect(sourceKey(liveSource('alpha', 'ada'))).toBe('live:alpha:ada')
})
