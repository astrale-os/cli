import type { WorkspaceRepository } from '@shared/contracts/repository'
import type { DomainStanding, PublicationSummary } from '@shared/contracts/versions'

import { describe, expect, test } from 'bun:test'

import {
  changedWords,
  checkedOut,
  checkoutLabel,
  checkoutSentence,
  folderIn,
  isLinkedWorktree,
  repositoryName,
  repositoryStanding,
  sinceLine,
  tabTitle,
  trimPath,
  upstreamWords,
} from './words'

const HEAD = '4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e'

const repository = (
  git: Partial<NonNullable<WorkspaceRepository['git']>> = {},
): WorkspaceRepository => ({
  root: '/work/shop',
  display: '/work/shop',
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

const none: WorkspaceRepository = {
  root: '/work/shop',
  display: '/work/shop',
  git: null,
  absent: 'not-a-repository',
}

describe('what is checked out', () => {
  test('a branch by its name, a detached HEAD by its commit, a new repository as having none', () => {
    expect(checkedOut({ branch: 'feat/changes', head: HEAD })).toBe('feat/changes')
    expect(checkedOut({ head: HEAD })).toBe('detached at 4a6fc01')
    expect(checkedOut({})).toBe('no commit yet')
  })
})

describe('the checkout crumb', () => {
  test('reads the branch in a repository, and says so where there is none', () => {
    expect(checkoutLabel(repository())).toBe('main')
    expect(
      checkoutLabel({
        root: '/work/shop',
        display: '/work/shop',
        git: null,
        absent: 'not-a-repository',
      }),
    ).toBe('no repository')
    expect(
      checkoutLabel({
        root: '/work/shop',
        display: '/work/shop',
        git: null,
        absent: 'git-unavailable',
      }),
    ).toBe('git not found')
  })

  test('stands clean, changed or with no repository', () => {
    expect(repositoryStanding(repository())).toBe('clean')
    expect(repositoryStanding(repository({ changed: 3 }))).toBe('changed')
    expect(
      repositoryStanding({
        root: '/work/shop',
        display: '/work/shop',
        git: null,
        absent: 'not-a-repository',
      }),
    ).toBe('none')
  })

  test('says itself in one sentence', () => {
    expect(checkoutSentence(repository({ changed: 1 }))).toBe(
      'Checked out: main, 1 uncommitted file',
    )
    expect(checkoutSentence(none)).toBe('Not a git repository')
  })
})

describe('the browser tab', () => {
  test('says what is read, in which checkout, of which repository', () => {
    expect(tabTitle(repository(), 'issues.example.dev')).toBe('issues.example.dev · main — shop')
    expect(tabTitle(repository())).toBe('shop · main')
    // no repository: there is no checkout to say
    expect(tabTitle(none, 'issues.example.dev')).toBe('issues.example.dev — shop')
    expect(tabTitle(none)).toBe('shop')
    // before the folder is read
    expect(tabTitle(undefined)).toBe('Domain Studio')
    expect(tabTitle(undefined, 'issues.example.dev')).toBe('issues.example.dev')
  })
})

describe('the folder in words', () => {
  test('what is uncommitted', () => {
    expect(changedWords(0)).toBe('clean')
    expect(changedWords(1)).toBe('1 uncommitted file')
    expect(changedWords(12)).toBe('12 uncommitted files')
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

  test('is called by its repository, else by itself', () => {
    expect(repositoryName(repository({ top: '/work/shop', within: 'domains/billing' }))).toBe(
      'shop',
    )
    // a linked worktree is called by its repository, not by its own folder
    expect(
      repositoryName(
        repository({
          top: '/work/shop-agent',
          worktrees: [
            { path: '/work/shop', branch: 'main', main: true, current: false },
            { path: '/work/shop-agent', branch: 'agent/task', main: false, current: true },
          ],
        }),
      ),
    ).toBe('shop')
    expect(
      repositoryName({
        root: '/work/desk',
        display: '/work/desk',
        git: null,
        absent: 'not-a-repository',
      }),
    ).toBe('desk')
  })

  test('its path fits one line: its start, then as many of its last folders as fit', () => {
    expect(trimPath('~/work/shop')).toBe('~/work/shop')
    expect(trimPath('~/Documents/astrale/cli/.worktrees/studio-v2/studio/e2e/fixture')).toBe(
      '~/…/studio-v2/studio/e2e/fixture',
    )
    expect(trimPath('/private/tmp/claude/scratchpad/sessions/fixtures', 24)).toBe(
      '/…/sessions/fixtures',
    )
    // the last folder always reads, whatever its length
    expect(trimPath('/srv/a-very-long-folder-name-that-fits-nowhere', 12)).toBe(
      '/…/a-very-long-folder-name-that-fits-nowhere',
    )
  })

  test('the same folder in another working tree', () => {
    expect(folderIn({ path: '/work/shop-agent' }, { within: '' })).toBe('/work/shop-agent')
    expect(folderIn({ path: '/work/shop-agent' }, { within: 'domains/billing' })).toBe(
      '/work/shop-agent/domains/billing',
    )
  })

  test('a linked worktree is told from the main working tree', () => {
    const main = { path: '/work/shop', branch: 'main', main: true, current: false }
    const linked = { path: '/work/shop-agent', branch: 'agent/task', main: false, current: true }
    expect(isLinkedWorktree({ worktrees: [main, linked] })).toBe(true)
    expect(isLinkedWorktree({ worktrees: [{ ...main, current: true }] })).toBe(false)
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
