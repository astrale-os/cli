/**
 * Publish, for several Domains at once. Each Domain goes through the one real path a single
 * Domain takes (`../workspace/publish`): a fresh look, its own guards, the Studio server's
 * refusals, the platform's stream. The batch only chooses, orders and stops:
 *
 * - what another chosen Domain needs publishes before it (`publishOrder`);
 * - one Environment, one acknowledgement of uncommitted changes and one typed confirmation cover
 *   every chosen Domain; what only one Domain lacks is said on its row (`batchGate`);
 * - the first Domain that does not publish stops the run: the rest are said not to have run;
 * - a look older than `RENEW_LOOK_MS` when its Domain's turn comes is taken again, and the run
 *   stops if what it would publish changed since it was reviewed (`publishInOrder`).
 */

import type {
  ChangeReport,
  DomainLocal,
  PublicationRelation,
  PublishRequest,
} from '@shared/contracts/versions'

import { create } from 'zustand'

import type { Candidate } from './draft'

import { confirmGate, type PublishState, requestOf } from '../workspace/publish'
import { domainName } from '../workspace/words'

/**
 * A look older than this is taken again before its Domain publishes: the Studio server refuses a
 * look of 15 minutes, and the Domains before it may take that long.
 */
export const RENEW_LOOK_MS = 10 * 60_000

// ─── Order ───────────────────────────────────────────────────────────────────

/**
 * The chosen Domains in the order they publish: each after every chosen Domain it requires, and
 * otherwise in the Project's order. A cycle, which a Project cannot hold, keeps the Project's order.
 */
export function publishOrder(
  candidates: readonly Candidate[],
  chosen: ReadonlySet<string>,
): Candidate[] {
  const byId = new Map(candidates.map((one) => [one.id, one]))
  const order: Candidate[] = []
  const placed = new Set<string>()
  const visiting = new Set<string>()
  const place = (id: string) => {
    const one = byId.get(id)
    if (!one || !chosen.has(id) || placed.has(id) || visiting.has(id)) return
    visiting.add(id)
    for (const required of one.requires) place(required)
    visiting.delete(id)
    placed.add(id)
    order.push(one)
  }
  for (const one of candidates) place(one.id)
  return order
}

// ─── The confirmation ────────────────────────────────────────────────────────

/** One chosen Domain as the confirmation reads it. */
export interface BatchRow {
  id: string
  origin: string
  /** its fresh look, once taken */
  report?: ChangeReport
  /** why there is no look: one is being taken, or what refused it */
  unlooked?: { looking: true } | { failed: string }
  local: DomainLocal | undefined
  relation: PublicationRelation | undefined
}

export interface BatchChoice {
  environment?: string
  /** the reader acknowledged publishing uncommitted changes, or without a commit */
  allowDirty: boolean
  typed: string
}

export const NO_BATCH_CHOICE: BatchChoice = { allowDirty: false, typed: '' }

export interface BatchGate {
  ready: boolean
  /** what the whole confirmation lacks, in the order to address it */
  missing: string[]
  /** what only one Domain lacks, by id */
  problems: Record<string, string[]>
  /** the Domains whose uncommitted changes, or missing commit, would be published */
  dirty: string[]
  /** the Environments every chosen Domain declares */
  environments: string[]
  /** what the reader types to confirm */
  word: string
}

/** What still lacks while the confirming phrase is not typed: said by the field's own label. */
export const typeToConfirm = (word: string): string => `Type ${word} to confirm.`

/** What the reader types to confirm: one Domain's version, or how many Domains go. */
export function confirmWord(rows: readonly Pick<BatchRow, 'report'>[]): string {
  if (rows.length === 1) return rows[0]!.report?.declared ?? ''
  return `publish ${rows.length}`
}

/** Stands for the chosen Environment while only the Domain's own guards are asked. */
const ANY_ENVIRONMENT = '\u0000'

/** Whether the reader may confirm the chosen Domains, and what each still lacks. */
export function batchGate(rows: readonly BatchRow[], choice: BatchChoice): BatchGate {
  const problems: Record<string, string[]> = {}
  const dirty: string[] = []
  let looking = false
  for (const row of rows) {
    if (!row.report) {
      if (row.unlooked && 'failed' in row.unlooked)
        problems[row.id] = [`No change report: ${row.unlooked.failed}`]
      else looking = true
      continue
    }
    // the Domain's own guards: the shared choices stand answered here, and are asked once below
    const own = confirmGate(row.report, row.local, row.relation, {
      environment: ANY_ENVIRONMENT,
      typed: row.report.declared,
      allowDirty: true,
    })
    if (own.missing.length > 0) problems[row.id] = own.missing
    if (own.needsAllowDirty) dirty.push(row.id)
  }

  const declared = rows.map((row) => row.local?.environments)
  const environments = (declared[0]?.environments ?? [])
    .map((environment) => environment.name)
    .filter((name) =>
      declared.every(
        (each) =>
          each !== undefined &&
          each.declared &&
          (!each.complete || each.environments.some((environment) => environment.name === name)),
      ),
    )

  const word = confirmWord(rows)
  const missing: string[] = []
  if (rows.length === 0) missing.push('Choose a Domain to publish.')
  if (looking) missing.push('Still checking the chosen Domains.')
  if (rows.length > 0 && environments.length === 0 && declared.some((each) => each?.declared))
    missing.push(
      rows.length === 1
        ? 'This Domain declares no Environment.'
        : 'The chosen Domains declare no Environment in common.',
    )
  else if (environments.length > 0 && !environments.includes(choice.environment ?? ''))
    missing.push('Choose an Environment.')
  if (dirty.length > 0 && !choice.allowDirty)
    missing.push(
      `Acknowledge that ${rows.length === 1 ? 'its' : 'their'} uncommitted changes will be published.`,
    )
  if (rows.length > 0 && word !== '' && choice.typed.trim() !== word)
    missing.push(typeToConfirm(word))
  const ready = missing.length === 0 && Object.keys(problems).length === 0 && rows.length > 0
  return { ready, missing, problems, dirty, environments, word }
}

/** The request one confirmed Domain sends: its own look, the shared choices. */
export function batchRequest(
  row: BatchRow & { report: ChangeReport },
  choice: BatchChoice,
): PublishRequest {
  const own = { environment: choice.environment, typed: row.report.declared, allowDirty: true }
  const gate = confirmGate(row.report, row.local, row.relation, own)
  return requestOf(row.report, { ...own, allowDirty: choice.allowDirty }, gate)
}

// ─── The run ─────────────────────────────────────────────────────────────────

/** Why a run stopped before its end, at which Domain. */
export type BatchStop =
  /** it ran, or the Studio refused it, and it was not published: its own state says how */
  | { id: string; why: 'not-published' }
  /** its look had to be taken again, and none came */
  | { id: string; why: 'look-failed' }
  /** its look was taken again, and it would publish something else than was reviewed */
  | { id: string; why: 'changed' }

export interface BatchDriver {
  /** runs one Domain's Publish to its end, and answers the phase it ended in */
  publish(id: string): Promise<PublishState['phase']>
  /** takes the Domain's look again; answers it, or nothing when none came */
  relook(id: string): Promise<ChangeReport | undefined>
  /** when the Domain's current look was taken */
  lookedAt(id: string): number
  now(): number
  /** the Domain whose turn it is */
  turn(id: string): void
}

/** Whether a look taken again would publish what the reviewed one did. */
export function sameRelease(reviewed: ChangeReport, fresh: ChangeReport): boolean {
  return (
    reviewed.declared === fresh.declared &&
    reviewed.revision === fresh.revision &&
    reviewed.baseline === fresh.baseline &&
    reviewed.origin === fresh.origin
  )
}

/** Publishes each Domain in turn; the first that is not published stops the run. */
export async function publishInOrder(
  order: readonly string[],
  reviewed: Readonly<Record<string, ChangeReport>>,
  driver: BatchDriver,
): Promise<{ published: string[]; stop?: BatchStop }> {
  const published: string[] = []
  for (const id of order) {
    driver.turn(id)
    if (driver.now() - driver.lookedAt(id) >= RENEW_LOOK_MS) {
      const fresh = await driver.relook(id)
      if (!fresh) return { published, stop: { id, why: 'look-failed' } }
      const before = reviewed[id]
      if (before && !sameRelease(before, fresh)) return { published, stop: { id, why: 'changed' } }
    }
    const phase = await driver.publish(id)
    if (phase !== 'published') return { published, stop: { id, why: 'not-published' } }
    published.push(id)
  }
  return { published }
}

/** Why the run stopped, as the dialog says it under the list. */
export function stopSentence(stop: BatchStop, origin: string, left: number): string {
  const name = domainName(origin)
  const after =
    left === 0
      ? ''
      : ` ${left === 1 ? 'The Domain after it was' : `The ${left} Domains after it were`} not published.`
  switch (stop.why) {
    case 'not-published':
      return `Stopped at ${name}: it was not published.${after}`
    case 'look-failed':
      return `Stopped at ${name}: its change report could not be taken again before publishing.${after}`
    case 'changed':
      return `Stopped at ${name}: its sources changed since you reviewed them. Review it again.${after}`
  }
}

// ─── One run at a time, kept while the dialog is closed ──────────────────────

export type BatchPhase = 'review' | 'running' | 'done'

interface PublishBatch {
  phase: BatchPhase
  /** the run's Domains in the order they publish, as they stood when it started */
  rows: Candidate[]
  /** the Domain publishing now */
  current?: string
  stop?: BatchStop
  /** when each Domain's look was taken, since the dialog opened */
  lookedAt: Record<string, number>
  looked: (id: string, at: number) => void
  start: (rows: Candidate[]) => void
  turn: (id: string) => void
  finish: (stop: BatchStop | undefined) => void
  /** back to a review: the dialog opened again after a run, or for the first time */
  reset: () => void
}

export const usePublishBatch = create<PublishBatch>((set) => ({
  phase: 'review',
  rows: [],
  lookedAt: {},
  looked: (id, at) => set((state) => ({ lookedAt: { ...state.lookedAt, [id]: at } })),
  start: (rows) => set({ phase: 'running', rows, current: undefined, stop: undefined }),
  turn: (current) => set({ current }),
  finish: (stop) => set({ phase: 'done', current: undefined, ...(stop ? { stop } : {}) }),
  reset: () =>
    set((state) =>
      state.phase === 'running'
        ? {}
        : { phase: 'review', rows: [], current: undefined, stop: undefined, lookedAt: {} },
    ),
}))
