import { expect, test } from 'bun:test'

import { formatElapsed, mailbox } from '../terminal/format'

test('formatElapsed rounds to milliseconds under one second, then to centiseconds', () => {
  for (const [ms, shown] of [
    [0, '0ms'],
    [50.7, '51ms'],
    [999, '999ms'],
    [1000, '1.00s'],
    [12345, '12.35s'],
  ] as const) {
    expect(formatElapsed(ms)).toBe(shown)
  }
})

test('mailbox shows an account as a mail client does, from whichever of name and email is known', () => {
  expect(mailbox({ name: 'Ada Lovelace', email: 'ada@example.com' })).toBe(
    'Ada Lovelace <ada@example.com>',
  )
  expect(mailbox({ name: 'ada@example.com', email: 'ada@example.com' })).toBe('ada@example.com')
  expect(mailbox({ email: 'ada@example.com' })).toBe('ada@example.com')
  expect(mailbox({ name: 'Ada Lovelace' })).toBe('Ada Lovelace')
})
