import { describe, expect, test } from 'bun:test'

import { extendersWords, indefiniteArticle, leadSentence, opening, withArticle } from './words'

test('the Classes that extend another agree with their count', () => {
  expect(extendersWords(1)).toBe('the Class that extends it')
  expect(extendersWords(3)).toBe('the 3 Classes that extend it')
})

describe('the indefinite article', () => {
  test('follows the sound a word opens with, not its letter', () => {
    expect(withArticle('action')).toBe('an action')
    expect(withArticle('Identity')).toBe('an Identity')
    expect(withArticle('Integration')).toBe('an Integration')
    expect(withArticle('Host link')).toBe('a Host link')
    expect(withArticle('User')).toBe('a User')
    expect(withArticle('unique key')).toBe('a unique key')
    expect(withArticle('upgrade')).toBe('an upgrade')
    expect(withArticle('hour')).toBe('an hour')
    expect(withArticle('one-time code')).toBe('a one-time code')
  })

  test('an initialism reads by its letters', () => {
    expect(indefiniteArticle('MCP')).toBe('an')
    expect(indefiniteArticle('SDK')).toBe('an')
    expect(indefiniteArticle('KV')).toBe('a')
    expect(indefiniteArticle('URL')).toBe('a')
  })

  test('a phrase opening a sentence takes a capital', () => {
    expect(opening(withArticle('action'))).toBe('An action')
    expect(opening('a workflow')).toBe('A workflow')
  })
})

test('the lead sentence of a description is its first, where another follows it', () => {
  expect(
    leadSentence(
      'A language model asked for the caller. The contract names no service: a Provider asks each one.',
    ),
  ).toBe('A language model asked for the caller.')
  // one sentence, or none that ends before the rest, is said whole
  expect(leadSentence('The ledger every Payment is recorded in.')).toBe(
    'The ledger every Payment is recorded in.',
  )
  expect(leadSentence('  Records payments  ')).toBe('Records payments')
  // a stop inside a sentence does not end it
  expect(leadSentence('Calls v1.2 of the API. Then waits.')).toBe('Calls v1.2 of the API.')
})
