import { describe, expect, test } from 'bun:test'

import { releaseUpdateArgs, shouldRunStartupMaintenance } from '../startup-maintenance'

describe('startup maintenance admission', () => {
  test('runs only for ordinary interactive commands', () => {
    expect(shouldRunStartupMaintenance(['astrale', 'bin', 'get'], {}, true)).toBe(true)
    expect(shouldRunStartupMaintenance(['astrale', 'bin'], {}, true)).toBe(false)
    expect(shouldRunStartupMaintenance(['astrale', 'bin', 'get'], {}, false)).toBe(false)
  })

  test('never interferes with explicit maintenance, help, or machine mode', () => {
    for (const args of [
      ['update'],
      ['skills', 'status'],
      ['setup'],
      ['get', '--json'],
      ['get', '--no-prompt'],
      ['--help'],
      ['--version'],
    ]) {
      expect(shouldRunStartupMaintenance(['astrale', 'bin', ...args], {}, true)).toBe(false)
    }
    expect(shouldRunStartupMaintenance(['astrale', 'bin', 'get'], { CI: '1' }, true)).toBe(false)
    expect(
      shouldRunStartupMaintenance(['astrale', 'bin', 'get'], { ASTRALE_UPDATE_REEXEC: '1' }, true),
    ).toBe(false)
  })
})

describe('startup release update', () => {
  test('applies the offered release from the channel it was read on', () => {
    expect(releaseUpdateArgs({ channel: 'beta' })).toEqual([
      'update',
      '--no-deps',
      '--channel',
      'beta',
    ])
  })
})

describe('declined skill maintenance', () => {
  test('a "No" holds for a day, for the same status, on the same CLI', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const home = await mkdtemp(join(tmpdir(), 'astrale-skills-notice-'))
    const previous = process.env.ASTRALE_HOME
    process.env.ASTRALE_HOME = home
    try {
      const { rememberSkillMaintenanceDeclined, skillMaintenanceDeclined } =
        await import('../startup-maintenance')
      expect(await skillMaintenanceDeclined('repair-needed')).toBe(false)
      await rememberSkillMaintenanceDeclined('repair-needed')
      expect(await skillMaintenanceDeclined('repair-needed')).toBe(true)
      expect(await skillMaintenanceDeclined('update-available')).toBe(false)
      expect(await skillMaintenanceDeclined('repair-needed', Date.now() + 25 * 3_600_000)).toBe(
        false,
      )
    } finally {
      if (previous === undefined) delete process.env.ASTRALE_HOME
      else process.env.ASTRALE_HOME = previous
      await rm(home, { recursive: true, force: true })
    }
  })
})
