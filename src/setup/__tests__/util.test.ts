import { describe, expect, test } from 'bun:test'

import { guiOrigin, newDomainError, urlError } from '../util'

describe('guiOrigin — the clickable instance URL', () => {
  test('strips the /api path bookmarks carry', () => {
    expect(guiOrigin('https://my-app.eu.astrale.ai/api')).toBe('https://my-app.eu.astrale.ai')
  })

  test('leaves a bare origin untouched', () => {
    expect(guiOrigin('https://my-app.eu.astrale.ai')).toBe('https://my-app.eu.astrale.ai')
  })

  test('returns the input verbatim when it is not a URL', () => {
    expect(guiOrigin('not a url')).toBe('not a url')
  })
})

describe('inquirer validators', () => {
  test('newDomainError accepts an alias, with or without its domain, and rejects the rest', () => {
    expect(newDomainError('my-app.on.astrale.cloud')).toBe(true)
    expect(newDomainError('my-app')).toBe(true)
    for (const refused of ['Not A Domain', 'app.example.com', 'my-app.eu.astrale.ai', 'host'])
      expect(typeof newDomainError(refused)).toBe('string')
  })

  test('urlError accepts http(s) and rejects junk', () => {
    expect(urlError('https://admin.eu.astrale.ai/api')).toBe(true)
    expect(typeof urlError('ftp://nope')).toBe('string')
  })
})
