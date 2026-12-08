import { expect, test } from 'bun:test'

import { pluralOf } from './plural'

test('a name reads in the plural as English writes it, irregulars included', () => {
  const plurals = {
    Role: 'Roles',
    Product: 'Products',
    Person: 'People',
    Child: 'Children',
    Company: 'Companies',
    Policy: 'Policies',
    Address: 'Addresses',
    Status: 'Statuses',
    Box: 'Boxes',
    Leaf: 'Leaves',
    Analysis: 'Analyses',
    Criterion: 'Criteria',
    Quiz: 'Quizzes',
  }
  for (const [name, plural] of Object.entries(plurals)) expect(pluralOf(name)).toBe(plural)
})

test('a name already plural, or uncountable, stays as it is', () => {
  for (const name of ['Settings', 'Data', 'Media', 'Metadata', 'News', 'Series', 'Feedback'])
    expect(pluralOf(name)).toBe(name)
})

test('only the last word of a name takes the plural, its case kept', () => {
  expect(pluralOf('ApiKey')).toBe('ApiKeys')
  expect(pluralOf('HTTPRoute')).toBe('HTTPRoutes')
  expect(pluralOf('OAuthClient')).toBe('OAuthClients')
  expect(pluralOf('SalesPerson')).toBe('SalesPeople')
  expect(pluralOf('UserSettings')).toBe('UserSettings')
  expect(pluralOf('user_policy')).toBe('user_policies')
  expect(pluralOf('fleet-resource')).toBe('fleet-resources')
  expect(pluralOf('billing address')).toBe('billing addresses')
  expect(pluralOf('person')).toBe('people')
})

test('an initialism takes a bare s', () => {
  expect(pluralOf('URL')).toBe('URLs')
  expect(pluralOf('ShortURL')).toBe('ShortURLs')
})

test('the words a Schema names read as software writes them', () => {
  expect(pluralOf('Schema')).toBe('Schemas')
  expect(pluralOf('SearchIndex')).toBe('SearchIndexes')
  expect(pluralOf('Lens')).toBe('Lenses')
  expect(pluralOf('Canvas')).toBe('Canvases')
  expect(pluralOf('Virus')).toBe('Viruses')
})

test('a name that ends on no letter takes an s', () => {
  expect(pluralOf('Tier2')).toBe('Tier2s')
})
