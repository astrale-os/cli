import { describe, expect, test } from 'bun:test'

import { checksOf, type ResolutionBrief, resolutionInstruction } from './resolution'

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
  test('a merge of the default branch into its own, under its rules, its last line said in advance', () => {
    const asked = resolutionInstruction(brief)
    expect(asked).toContain('Bring the app repository (`./app`) up to date')
    expect(asked).toContain('`feature`, is 3 commits behind, 1 commit of its own')
    expect(asked).toContain('Merge `origin/main` into `feature` (a merge, not a rebase)')
    // no push, no force, nothing of the owner set aside
    expect(asked).toContain('Never push, and never force anything.')
    expect(asked).toContain("Never reset, stash, discard or otherwise set aside the owner's")
    expect(asked).toContain('`git merge --abort`')
    expect(asked).toContain('leave the push to the owner')
    expect(asked).toContain('`Checks: passed`, `Checks: failed` or `Checks: not run`')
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
})

describe('how the checks ended, as the agent said', () => {
  test('its last such line, or none when it said none', () => {
    expect(checksOf('Merged.\n\nChecks: passed')).toBe('passed')
    expect(checksOf('Checks: failed\nFixed it.\nChecks: passed')).toBe('passed')
    expect(checksOf('Checks: not run')).toBe('not-run')
    expect(checksOf('- **Checks:** failed')).toBe('failed')
    expect(checksOf('`Checks: passed`')).toBe('passed')
    expect(checksOf('')).toBeUndefined()
    expect(checksOf('The checks passed.')).toBeUndefined()
    expect(checksOf('Checks: maybe')).toBeUndefined()
  })
})
