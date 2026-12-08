/**
 * Session store layout under `~/.astrale/sessions/<id>/`:
 *   events.jsonl   append-only CLI events; its mtime IS the session's last-activity
 *   meta.json      SessionMeta, written once at creation
 * A session is CLOSED when events.jsonl's mtime is older than IDLE_WINDOW_MS.
 *
 * Two ways to read it, deliberately kept apart. scanSessions() answers the
 * questions the CLI's start path asks — how old, open or closed — from one stat
 * per session and no file reads. listSessions() adds the parsed meta.json, which
 * only `session list` needs. The start path runs before EVERY command, so the
 * difference is not academic.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import type { SessionMeta } from './types'

import { createPaths } from '../state/index'

export const IDLE_WINDOW_MS = 30 * 60 * 1000

// Resolved at CALL time (not import time) so ASTRALE_HOME set late — notably
// by tests whose module-load order is out of their control — always applies.
// The env can't change mid-process in real CLI runs, so behavior is identical.
export function sessionsRoot(): string {
  return join(createPaths().home, 'sessions')
}

export function sessionDir(id: string): string {
  return join(sessionsRoot(), id)
}

export function eventsPath(id: string): string {
  return join(sessionDir(id), 'events.jsonl')
}

export function metaPath(id: string): string {
  return join(sessionDir(id), 'meta.json')
}

/** The cheap facts about one session: enough to bucket an invocation and sweep the store. */
export type SessionScan = {
  id: string
  lastEventAt: Date | null
  closed: boolean
}

/** Session directory names, newest-first ordering applied by the callers. */
function sessionIds(): string[] {
  try {
    return readdirSync(sessionsRoot()).filter((name) => !name.startsWith('.'))
  } catch {
    return []
  }
}

function lastActivity(id: string, now: number): { lastEventAt: Date | null; closed: boolean } {
  const lastEventAt = statSync(eventsPath(id), { throwIfNoEntry: false })?.mtime ?? null
  return {
    lastEventAt,
    closed: lastEventAt !== null && now - lastEventAt.getTime() > IDLE_WINDOW_MS,
  }
}

function newestFirst<T extends { lastEventAt: Date | null }>(sessions: T[]): T[] {
  return sessions.sort((a, b) => (b.lastEventAt?.getTime() ?? 0) - (a.lastEventAt?.getTime() ?? 0))
}

/** Newest activity first. One stat per session, no file reads, no parsing. */
export function scanSessions(now = Date.now()): SessionScan[] {
  return newestFirst(sessionIds().map((id) => ({ id, ...lastActivity(id, now) })))
}

export type SessionInfo = SessionScan & { meta: SessionMeta | null }

/** One session's meta.json, or null when absent or unparseable. */
export function readMeta(id: string): SessionMeta | null {
  try {
    return JSON.parse(readFileSync(metaPath(id), 'utf-8')) as SessionMeta
  } catch {
    return null
  }
}

function inspectSession(id: string, now: number): SessionInfo | null {
  if (!existsSync(sessionDir(id))) return null
  return { id, meta: readMeta(id), ...lastActivity(id, now) }
}

/** All sessions, newest activity first, fully parsed. Missing store dir → empty
 *  list. Prefer scanSessions() anywhere latency matters — see the file header. */
export function listSessions(now = Date.now()): SessionInfo[] {
  return newestFirst(
    sessionIds().flatMap((id) => {
      const session = inspectSession(id, now)
      return session ? [session] : []
    }),
  )
}
