import { expect, test } from 'bun:test'

import { IndexPace } from './index-pace'

/** Domains landing in rounds of `width`, one round every `everyMs` after the first at `firstMs`. */
function rounds(pace: IndexPace, width: number, firstMs: number, everyMs: number, count: number) {
  const heard = []
  for (let round = 0; round < count; round++)
    for (let reader = 0; reader < width; reader++)
      heard.push(pace.landed(firstMs + round * everyMs + reader))
  return heard
}

test('a steady pace gives the time left once it holds, then none in the last round', () => {
  const pace = new IndexPace(24, 4)
  const heard = rounds(pace, 4, 2_000, 1_000, 6)
  // the readers warm up, then the pace is measured over whole rounds and must agree three times
  expect(heard.slice(0, 7).every((progress) => progress.remainingMs === undefined)).toBe(true)
  const given = heard.filter((progress) => progress.remainingMs !== undefined)
  expect(given.length).toBeGreaterThan(0)
  // after the fourth round (16 of 24), two rounds are left at a second each
  const sixteenth = heard[15]!
  expect(sixteenth).toMatchObject({ done: 16, total: 24 })
  expect(sixteenth.remainingMs).toBeGreaterThanOrEqual(1_800)
  expect(sixteenth.remainingMs).toBeLessThanOrEqual(2_200)
  // in the last round every Domain left is being read already: no estimate
  expect(heard.slice(20).every((progress) => progress.remainingMs === undefined)).toBe(true)
  expect(heard.at(-1)).toEqual({ done: 24, total: 24 })
})

test('the estimate counts down, and is taken back when the next Domain is late', () => {
  const pace = new IndexPace(40, 4)
  const heard = rounds(pace, 4, 2_000, 1_000, 6)
  const last = heard.at(-1)!
  expect(last.remainingMs).toBeDefined()
  const landedAt = 2_000 + 5 * 1_000 + 3
  expect(pace.at(landedAt + 500).remainingMs).toBe(last.remainingMs! - 500)
  // two rounds at the pace measured pass with nothing landed: the estimate lapses
  expect(pace.holdsUntil()).toBeLessThanOrEqual(landedAt + 2 * 1_000 + 50)
  expect(pace.at(pace.holdsUntil()).remainingMs).toBeUndefined()
  expect(pace.at(pace.holdsUntil())).toEqual({ done: 24, total: 40 })
})

test('a pace that changes starts the agreement again, and the estimate follows the new one', () => {
  const pace = new IndexPace(60, 4)
  expect(rounds(pace, 4, 2_000, 1_000, 6).at(-1)!.remainingMs).toBeDefined()
  // the readers slow to a round every three seconds: the first estimates disagree with the last
  const slower = Array.from({ length: 4 }, (_, reader) => pace.landed(10_000 + reader))
  expect(slower[0]!.remainingMs).toBeUndefined()
  expect(slower[1]!.remainingMs).toBeUndefined()
  // three readers measured the same slower round: 32 Domains left, 8 rounds of 3 s
  expect(slower[3]).toMatchObject({ done: 28, remainingMs: 24_000 })
})

test('Domains that land all at once, from their cache, give no estimate', () => {
  const pace = new IndexPace(24, 4)
  const heard = Array.from({ length: 24 }, () => pace.landed(1_000))
  expect(heard.every((progress) => progress.remainingMs === undefined)).toBe(true)
  expect(pace.holdsUntil()).toBe(Number.NEGATIVE_INFINITY)
})

test('one reader at a time: each Domain is a round', () => {
  const pace = new IndexPace(10, 1)
  const heard = Array.from({ length: 10 }, (_, i) => pace.landed(1_000 + i * 2_000))
  const sixth = heard[5]!
  expect(sixth.remainingMs).toBeDefined()
  expect(Math.abs(sixth.remainingMs! - 4 * 2_000)).toBeLessThanOrEqual(1)
  expect(heard.at(-1)).toEqual({ done: 10, total: 10 })
})
