import type { ProjectFolder } from '@shared/contracts/repository'

import { describe, expect, test } from 'bun:test'

import { tabTitle, trimPath } from './words'

const shop: ProjectFolder = { root: '/work/shop', display: '/work/shop', name: 'shop' }

describe('the browser tab', () => {
  test('says what is read, then the Project', () => {
    expect(tabTitle(shop, 'issues.example.dev')).toBe('issues.example.dev — shop')
    expect(tabTitle(shop)).toBe('shop')
    // before the folder is read
    expect(tabTitle(undefined)).toBe('Domain Studio')
    expect(tabTitle(undefined, 'issues.example.dev')).toBe('issues.example.dev')
  })
})

describe('the folder in words', () => {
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
})
