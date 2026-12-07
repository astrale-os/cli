import { describe, expect, test } from 'bun:test'

import {
  checksOf,
  type ResolutionBrief,
  resolutionInstruction,
  resolutionTitle,
} from './resolution'

const brief: ResolutionBrief = {
  name: 'app',
  path: './app',
  branch: 'feature',
  remote: 'origin',
  defaultBranch: 'main',
  behind: 3,
  ahead: 1,
  changed: false,
  domains: ['./app/shop', './app/billing'],
}

describe('what the agent is asked', () => {
  test('a merge of the default branch into its own, both sides kept', () => {
    const asked = resolutionInstruction(brief)
    expect(resolutionTitle('app')).toBe('Bring app up to date')
    expect(asked).toContain('Bring the app repository (`./app`) up to date')
    expect(asked).toContain('`feature`, is 3 commits behind, 1 commit of its own')
    expect(asked).toContain('Merge `origin/main` into `feature` (a merge, not a rebase)')
    expect(asked).toContain('the intent of both sides is kept')
  })

  test('its rules: no push, no force, nothing of the owner set aside', () => {
    const asked = resolutionInstruction(brief)
    expect(asked).toContain('Never push, and never force anything.')
    expect(asked).toContain("Never reset, stash, discard or otherwise set aside the owner's")
    expect(asked).toContain('`git merge --abort`')
    expect(asked).toContain('leave the push to the owner')
  })

  test('uncommitted work: commit it first, or stop and say so', () => {
    expect(resolutionInstruction({ ...brief, changed: true })).toContain(
      'The working tree holds uncommitted changes. Commit them first, on `feature`',
    )
    expect(resolutionInstruction(brief)).toContain('commit them first, or stop and say so')
  })

  test("the checks of the Domains it holds, or the repository's own", () => {
    expect(resolutionInstruction(brief)).toContain('(`./app/shop`, `./app/billing`)')
    expect(resolutionInstruction({ ...brief, domains: [], path: '.' })).toContain(
      "run the repository's checks",
    )
    expect(resolutionInstruction({ ...brief, path: '.' })).toContain('(the working directory)')
  })

  test('its last line, said in advance', () => {
    expect(resolutionInstruction(brief)).toContain(
      '`Checks: passed`, `Checks: failed` or `Checks: not run`',
    )
  })
})

describe('how the checks ended, as the agent said', () => {
  test('its last such line', () => {
    expect(checksOf('Merged.\n\nChecks: passed')).toBe('passed')
    expect(checksOf('Checks: failed\nFixed it.\nChecks: passed')).toBe('passed')
    expect(checksOf('Checks: not run')).toBe('not-run')
    expect(checksOf('- **Checks:** failed')).toBe('failed')
    expect(checksOf('`Checks: passed`')).toBe('passed')
  })

  test('none when it said none', () => {
    expect(checksOf('')).toBeUndefined()
    expect(checksOf('The checks passed.')).toBeUndefined()
    expect(checksOf('Checks: maybe')).toBeUndefined()
  })
})
