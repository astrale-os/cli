import type { Catalogue, Terminology } from '@astrale-os/visual'

import { describe, expect, test } from 'bun:test'

import { nodePath } from '../schema/__tests__/fixture'
import { typeWords } from './structure'
import {
  extendersWords,
  indefiniteArticle,
  leadSentence,
  NO_TERMS,
  opening,
  termsOf,
  withArticle,
} from './words'

test('a plain value reads in words, never as its JSON Schema type', () => {
  const plain = [{ type: 'number' }, { type: 'integer' }, { type: 'boolean' }, { type: 'array' }]
  expect([...plain, nodePath(), {}].map(typeWords)).toEqual([
    'Number',
    'Number',
    'Yes / no',
    'List',
    'Reference',
    'Value',
  ])
})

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

const HOME = 'zoo.example.com'
const node = (name: string) => ({ name, kind: 'node' as const, extends: [] })

/** A Domain whose Terminology declares the noun of one Class, and of no other. */
function catalogue(): Catalogue {
  const terminology: Terminology = {
    format: 'astrale.terminology/1',
    locale: 'en',
    origin: HOME,
    schema: '1',
    designations: {
      [`${HOME}:class.Octopus`]: { pos: 'class', noun: { one: 'octopus', other: 'octopodes' } },
    },
  }
  return {
    id: HOME,
    origin: HOME,
    words: {
      schema: {
        revision: '1',
        origin: HOME,
        locale: 'en',
        classes: {
          [`${HOME}:class.Octopus`]: node('Octopus'),
          [`${HOME}:class.Person`]: node('Person'),
          [`${HOME}:class.Settings`]: node('Settings'),
        },
        properties: {},
        actions: {},
        rules: {},
        extensions: {},
      },
      terminologies: [terminology],
    },
    entries: [],
  } as unknown as Catalogue
}

test('a Class reads in the plural as its Terminology declares it, else as English writes it', () => {
  const terms = termsOf(catalogue())
  expect(terms.plural(`${HOME}:class.Octopus`, 'Octopus')).toBe('Octopodes')
  // a noun derived from the name is no declaration: its plural is the name's with an `s`
  expect(terms.plural(`${HOME}:class.Person`, 'Person')).toBe('People')
  expect(terms.plural(`${HOME}:class.Settings`, 'Settings')).toBe('Settings')
  // a Class the Domain's words do not hold, or no words at all, reads by the rule
  expect(terms.plural(`${HOME}:class.Policy`, 'Policy')).toBe('Policies')
  expect(NO_TERMS.plural(`${HOME}:class.Person`, 'Person')).toBe('People')
})
