import { describe, expect, test } from 'bun:test'

import { needWord, repositorySignal } from './repositories'

describe("the Project's repository signal", () => {
  test('none while every repository is current', () => {
    expect(repositorySignal([])).toBeUndefined()
    expect(repositorySignal([{ name: 'app' }, { name: 'lib' }])).toBeUndefined()
  })

  test('one word per need', () => {
    expect(needWord({ need: 'behind' })).toBe('Behind')
    expect(needWord({ need: 'local-changes' })).toBe('Local changes')
    expect(needWord({ need: 'diverged' })).toBe('Diverged')
    expect(needWord({ need: 'other-branch', branch: 'feature' })).toBe('On feature')
    expect(needWord({ need: 'other-branch' })).toBe('Detached')
    expect(needWord({ need: 'offline' })).toBe('Offline')
    expect(needWord({})).toBe('Up to date')
  })

  test('the worst need says the Project, every repository that has one listed worst first', () => {
    const signal = repositorySignal([
      { name: 'web', need: 'offline' },
      { name: 'app' },
      { name: 'lib', need: 'behind' },
      { name: 'kit', need: 'diverged' },
      { name: 'docs', need: 'other-branch', branch: 'draft' },
    ])
    expect(signal).toMatchObject({ need: 'diverged', word: 'Diverged', updatable: true })
    expect(signal!.repositories.map((one) => one.name)).toEqual(['kit', 'docs', 'lib', 'web'])
  })

  test('Update only when a fast-forward brings one current', () => {
    expect(repositorySignal([{ name: 'app', need: 'local-changes' }])!.updatable).toBe(false)
    expect(repositorySignal([{ name: 'app', need: 'behind' }])).toMatchObject({
      word: 'Behind',
      updatable: true,
    })
  })
})
