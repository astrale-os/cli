import type { WorkspaceRepository } from '@shared/contracts/repository'
import type { DomainStanding, PublicationSummary } from '@shared/contracts/versions'

import { describe, expect, test } from 'bun:test'

import {
  changedWords,
  checkedOut,
  chipLabel,
  chipSentence,
  isLinkedWorktree,
  repositoryStanding,
  sinceLine,
  upstreamWords,
  withinWords,
  worktreeRole,
} from './words'

const HEAD = '4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e'

const repository = (
  git: Partial<NonNullable<WorkspaceRepository['git']>> = {},
): WorkspaceRepository => ({
  root: '/work/shop',
  git: {
    top: '/work/shop',
    within: '',
    branch: 'main',
    head: HEAD,
    changed: 0,
    worktrees: [],
    ...git,
  },
})

describe('what is checked out', () => {
  test('a branch by its name, a detached HEAD by its commit, a new repository as having none', () => {
    expect(checkedOut({ branch: 'feat/changes', head: HEAD })).toBe('feat/changes')
    expect(checkedOut({ head: HEAD })).toBe('detached at 4a6fc01')
    expect(checkedOut({})).toBe('no commit yet')
  })
})

describe('the chip', () => {
  test('reads the branch in a repository, and says so where there is none', () => {
    expect(chipLabel(repository())).toBe('main')
    expect(chipLabel({ root: '/work/shop', git: null, absent: 'not-a-repository' })).toBe(
      'No repository',
    )
    expect(chipLabel({ root: '/work/shop', git: null, absent: 'git-unavailable' })).toBe(
      'git not found',
    )
  })

  test('stands clean, changed or with no repository', () => {
    expect(repositoryStanding(repository())).toBe('clean')
    expect(repositoryStanding(repository({ changed: 3 }))).toBe('changed')
    expect(repositoryStanding({ root: '/work/shop', git: null, absent: 'not-a-repository' })).toBe(
      'none',
    )
  })

  test('says itself in one sentence', () => {
    expect(chipSentence(repository({ changed: 1 }))).toBe(
      'git repository, main, 1 file differs from HEAD',
    )
    expect(chipSentence({ root: '/work/shop', git: null, absent: 'not-a-repository' })).toBe(
      'This folder is not a git repository',
    )
  })
})

describe('the folder in words', () => {
  test('what differs from HEAD', () => {
    expect(changedWords(0)).toBe('clean')
    expect(changedWords(1)).toBe('1 file differs from HEAD')
    expect(changedWords(12)).toBe('12 files differ from HEAD')
    // before the first commit there is no HEAD to differ from
    expect(changedWords(3, false)).toBe('3 files to commit')
    expect(changedWords(0, false)).toBe('nothing to commit')
  })

  test('against its upstream', () => {
    expect(upstreamWords({})).toBeUndefined()
    expect(upstreamWords({ upstream: { name: 'origin/main', ahead: 0, behind: 0 } })).toBe(
      'level with origin/main',
    )
    expect(upstreamWords({ upstream: { name: 'origin/main', ahead: 3, behind: 0 } })).toBe(
      '3 commits ahead of origin/main',
    )
    expect(upstreamWords({ upstream: { name: 'origin/main', ahead: 1, behind: 2 } })).toBe(
      '1 commit ahead of, 2 commits behind origin/main',
    )
  })

  test('where it is in its repository', () => {
    expect(withinWords({ top: '/work/shop', within: '' })).toBe('the top of the repository')
    expect(withinWords({ top: '/work/shop', within: 'domains/billing' })).toBe(
      'domains/billing/ in shop',
    )
  })

  test('a linked worktree is told from the main working tree', () => {
    const main = { path: '/work/shop', branch: 'main', main: true, current: false }
    const linked = { path: '/work/shop-agent', branch: 'agent/task', main: false, current: true }
    expect(isLinkedWorktree({ worktrees: [main, linked] })).toBe(true)
    expect(isLinkedWorktree({ worktrees: [{ ...main, current: true }] })).toBe(false)
    expect(worktreeRole(linked)).toBe('this folder')
    expect(worktreeRole({ ...main, current: true })).toBe('this folder · main working tree')
    expect(worktreeRole({ ...linked, current: false })).toBeUndefined()
  })
})

describe('a Domain’s line', () => {
  const latest = { version: '0.8.4' } as PublicationSummary
  const read = { status: 'ok', value: { origin: 'shop.example.dev', publications: [] } }
  const line = (since: DomainStanding['since'], published = true, index: unknown = read) =>
    sinceLine({ since, index, ...(published ? { latest } : {}) } as Pick<
      DomainStanding,
      'since' | 'latest' | 'index'
    >)

  test('is the last version, the commits since, and whether its folder differs from HEAD', () => {
    expect(line({ changed: 0, commits: 0 })).toBe('0.8.4')
    expect(line({ changed: 0, commits: 3 })).toBe('0.8.4 + 3 commits')
    expect(line({ changed: 2, commits: 1 })).toBe('0.8.4 + 1 commit · uncommitted changes')
    // a Publication that records no commit: nothing is counted
    expect(line({ changed: 1 })).toBe('0.8.4 · uncommitted changes')
  })

  test('says a Publication HEAD does not descend from, and a Domain never published', () => {
    expect(line({ changed: 0, elsewhere: true })).toBe('0.8.4 · published from another line')
    expect(line({ changed: 0 }, false)).toBe('not published')
    expect(line({ changed: 4 }, false)).toBe('not published · uncommitted changes')
  })

  test('says nothing of a version where the registry could not be read', () => {
    const failed = { status: 'failed', message: 'signed out', readAt: '2026-11-28T00:00:00Z' }
    expect(line({ changed: 2 }, false, failed)).toBe('uncommitted changes')
    expect(line({ changed: 0 }, false, failed)).toBeUndefined()
  })

  test('is none outside a repository', () => {
    expect(line(undefined)).toBeUndefined()
  })
})
