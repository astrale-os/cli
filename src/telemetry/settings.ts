/**
 * The telemetry switch and the session store's age bound, read synchronously
 * from `~/.astrale/config.json` with env overrides. Recording is on by default.
 * Every read silent-fails to the default — a broken config must never break
 * the CLI, and must never leave the session store unbounded.
 */
import { readFileSync } from 'node:fs'

import { createPaths } from '../state/index'

const OFF_VALUES = new Set(['0', 'false', 'off'])
const ON_VALUES = new Set(['1', 'true', 'on'])

/** Sessions idle longer than this are dropped: a month-old session has nothing
 *  left to say. */
const DEFAULT_MAX_AGE_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

type TelemetryConfig = {
  enabled?: boolean
  maxAgeDays?: number
}

/** The `telemetry` block, or {} when the config is missing or unreadable. */
function readConfig(): TelemetryConfig {
  try {
    // Call-time path resolution — see sessionsRoot() in store.ts for why.
    const parsed = JSON.parse(readFileSync(createPaths().config, 'utf-8')) as {
      telemetry?: TelemetryConfig
    }
    const telemetry = parsed.telemetry
    return typeof telemetry === 'object' && telemetry !== null ? telemetry : {}
  } catch {
    /* missing or broken config → defaults */
    return {}
  }
}

/** Whether telemetry recording is enabled for this process. */
export function telemetryEnabled(): boolean {
  const env = process.env.ASTRALE_TELEMETRY
  const override = switchValue(env)
  if (override !== null) return override
  return readConfig().enabled !== false
}

function switchValue(raw: string | undefined): boolean | null {
  if (raw === undefined) return null
  const value = raw.trim().toLowerCase()
  if (ON_VALUES.has(value)) return true
  if (OFF_VALUES.has(value)) return false
  return null
}

/** First finite, strictly positive candidate. Zero, negatives and garbage fall
 *  through to the next candidate (ultimately the default) rather than
 *  disabling the bound, so a typo can never make the store unbounded. */
function firstPositive(candidates: (number | string | undefined)[]): number | null {
  for (const candidate of candidates) {
    if (candidate === undefined) continue
    const n = typeof candidate === 'string' ? Number(candidate.trim()) : candidate
    if (Number.isFinite(n) && n > 0) return n
  }
  return null
}

/** The session store's age bound (see retention.ts): env over config over the default. */
export function sessionMaxAgeMs(): number {
  const days =
    firstPositive([process.env.ASTRALE_TELEMETRY_MAX_AGE_DAYS, readConfig().maxAgeDays]) ??
    DEFAULT_MAX_AGE_DAYS
  return days * DAY_MS
}
