import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// `paths` resolves ASTRALE_HOME when the state module is first imported, so this file points it
// at a temporary directory before any CLI import and never writes to the real home.
const home = mkdtempSync(join(tmpdir(), 'astrale-skills-notice-'))
const previous = process.env.ASTRALE_HOME
process.env.ASTRALE_HOME = home

afterAll(() => {
  if (previous === undefined) delete process.env.ASTRALE_HOME
  else process.env.ASTRALE_HOME = previous
  rmSync(home, { recursive: true, force: true })
})

describe('declined skill maintenance', () => {
  test('a "No" holds for a day, for the same status, on the same CLI', async () => {
    const { paths } = await import('../../state')
    expect(paths.home).toBe(home)
    const { rememberSkillMaintenanceDeclined, skillMaintenanceDeclined } =
      await import('../startup-maintenance')
    expect(await skillMaintenanceDeclined('repair-needed')).toBe(false)
    await rememberSkillMaintenanceDeclined('repair-needed')
    expect(await skillMaintenanceDeclined('repair-needed')).toBe(true)
    expect(await skillMaintenanceDeclined('update-available')).toBe(false)
    expect(await skillMaintenanceDeclined('repair-needed', Date.now() + 25 * 3_600_000)).toBe(false)
  })
})
