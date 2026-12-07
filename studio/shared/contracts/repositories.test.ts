import { describe, expect, test } from 'bun:test'

import { repositoryLabel, standingWords, stateWord, worstFirst } from './repositories'

describe("the Project's repository label", () => {
  test('none while the Project holds no repository', () => {
    expect(repositoryLabel([])).toBeUndefined()
  })

  test('one repository: its branch and how it stands, whatever it is', () => {
    expect(repositoryLabel([{ name: 'app', branch: 'main', state: 'current' }])).toEqual({
      repository: { name: 'app', branch: 'main', state: 'current' },
      resolving: false,
      updatable: false,
    })
  })

  test('several: the worst says the Project, the ones needing the person first among equals', () => {
    const label = repositoryLabel([
      { name: 'web', branch: 'main', state: 'offline', need: 'offline' },
      { name: 'app', branch: 'main', state: 'current' },
      { name: 'lib', branch: 'main', state: 'behind', behind: 2, need: 'behind' },
      { name: 'kit', branch: 'feature', state: 'diverged', need: 'other-branch' },
      { name: 'docs', branch: 'main', state: 'local-changes' },
    ])
    expect(label).toMatchObject({ repository: { name: 'kit' }, updatable: true })
    expect(
      worstFirst([
        { name: 'b', state: 'behind' },
        { name: 'a', state: 'behind' },
        { name: 'c', state: 'behind', need: 'other-branch' },
        { name: 'none' },
        { name: 'ok', state: 'current' },
        { name: 'cut', state: 'local-changes' },
      ]).map((one) => one.name),
    ).toEqual(['cut', 'c', 'a', 'b', 'ok', 'none'])
  })

  test('resolving while the agent brings any of them current', () => {
    expect(
      repositoryLabel([
        { name: 'app', branch: 'main', state: 'current' },
        {
          name: 'lib',
          branch: 'main',
          state: 'diverged',
          resolution: { status: 'running', chatId: 'c' },
        },
      ])?.resolving,
    ).toBe(true)
    expect(
      repositoryLabel([
        {
          name: 'lib',
          branch: 'main',
          state: 'current',
          resolution: { status: 'resolved', chatId: 'c' },
        },
      ])?.resolving,
    ).toBe(false)
  })
})

describe('a repository in words', () => {
  test('a word where a glyph does not say it', () => {
    expect(stateWord('diverged')).toBe('diverged')
    expect(stateWord('local-changes')).toBe('local changes')
    expect(stateWord('offline')).toBe('offline')
    expect(stateWord('current')).toBeUndefined()
    expect(stateWord('behind')).toBeUndefined()
    expect(stateWord(undefined)).toBeUndefined()
  })

  test('its branch and how it stands, never a commit', () => {
    expect(standingWords({ name: 'app', branch: 'main', state: 'current' })).toBe(
      'main, up to date',
    )
    expect(standingWords({ name: 'app', branch: 'main', state: 'behind', behind: 3 })).toBe(
      'main, 3 behind',
    )
    expect(standingWords({ name: 'app', branch: 'feature', state: 'diverged' })).toBe(
      'feature, diverged',
    )
    expect(standingWords({ name: 'app', state: 'local-changes' })).toBe('detached, local changes')
    expect(standingWords({ name: 'app', branch: 'main' })).toBe('main')
  })
})
