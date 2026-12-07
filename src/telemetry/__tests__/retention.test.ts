import { describe, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { sweepExpiredSessions } from '../retention'
import { sessionMaxAgeMs } from '../settings'
import { scanSessions, sessionsRoot } from '../store'
import { DAY, seedSession, useTelemetryHome } from './fixture'

const telemetry = useTelemetryHome()
const remaining = () =>
  scanSessions()
    .map((session) => session.id)
    .sort()

describe('session store retention', () => {
  test('scans newest first and reads closed from the last event', () => {
    seedSession('old', { ageMs: DAY })
    seedSession('new')
    seedSession('quiet', { events: false })
    mkdirSync(join(sessionsRoot(), '.hidden'))

    expect(scanSessions()).toMatchObject([
      { id: 'new', closed: false },
      { id: 'old', closed: true },
      { id: 'quiet', lastEventAt: null, closed: false },
    ])
  })

  test('every CLI start sweeps expired sessions within its cap, even with telemetry off, never eventless ones', () => {
    for (let i = 0; i < 21; i++) seedSession(`expired-${i}`, { ageMs: 31 * DAY })
    seedSession('recent', { ageMs: DAY })
    seedSession('running', { events: false })
    telemetry.configure({ enabled: false })

    process.env.ASTRALE_TELEMETRY_NO_TRIGGER = '1'
    sweepExpiredSessions(scanSessions())
    expect(remaining()).toHaveLength(23)
    delete process.env.ASTRALE_TELEMETRY_NO_TRIGGER

    sweepExpiredSessions(scanSessions())
    expect(remaining()).toHaveLength(3)
    sweepExpiredSessions(scanSessions())
    expect(remaining()).toEqual(['recent', 'running'])

    telemetry.configure({ enabled: false, maxAgeDays: 0.5 })
    sweepExpiredSessions(scanSessions())
    expect(remaining()).toEqual(['running'])
  })

  test('the age bound comes from the environment, then config, then the default; invalid values fall through', () => {
    telemetry.configure({ maxAgeDays: 0 })
    expect(sessionMaxAgeMs()).toBe(30 * DAY)
    telemetry.configure({ maxAgeDays: 7 })
    process.env.ASTRALE_TELEMETRY_MAX_AGE_DAYS = 'soon'
    expect(sessionMaxAgeMs()).toBe(7 * DAY)
    process.env.ASTRALE_TELEMETRY_MAX_AGE_DAYS = '2'
    expect(sessionMaxAgeMs()).toBe(2 * DAY)
  })
})
