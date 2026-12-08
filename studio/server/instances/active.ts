import type { InstanceState } from '../../../src/admin/instance'
import type { InstanceInfo, InstancesState, RootAccess } from '../../shared/contracts/project'

import { studioActiveInstanceName } from '../../../src/commands/studio-views'
import { matchAdminInstance, ownershipReason } from '../../../src/lib/admin/ownership'
import { readInstances, resetInstancesMemo } from '../../../src/lib/instance/bookmarks'
import { asJsonRecord, decodeEach, type JsonRecord } from '../../shared/json'
import { runStudioCliJson, runStudioCliText } from '../cli'
import { operandProblem } from '../process'
import { mapLimit, withDeadline } from '../reads/limits'
import { instanceTargetOf } from './live'
import { rootAccessOf } from './root'

/** How long Admin's listing of the instances may take; past it, the listing says it failed. */
const LIST_TIMEOUT_MS = 20_000
/** How long a listing waits on the proof of each instance's root. */
const ROOT_PROOF_DEADLINE_MS = 3_000
/** How many instances listed with no issuer are resolved at once, as Live resolves them. */
const RESOLVES = 4
/** How long `instance use` may take. */
const USE_TIMEOUT_MS = 30_000

function records(value: unknown): JsonRecord[] {
  return decodeEach(value, asJsonRecord) ?? []
}

/** One Admin Instance as `instance list --admin-only --json` reports it, ownership included. */
interface AdminRecord {
  slug: string
  url: string
  issuer?: string
  state: InstanceState
  /** Absent from an output that did not decide it: never read as ownership. */
  owned?: boolean
}

function adminRecord(value: JsonRecord): AdminRecord | undefined {
  if (typeof value.slug !== 'string' || typeof value.state !== 'string') return undefined
  return {
    slug: value.slug,
    url: typeof value.url === 'string' ? value.url : '',
    ...(typeof value.issuer === 'string' ? { issuer: value.issuer } : {}),
    state: value.state as InstanceState,
    ...(typeof value.owned === 'boolean' ? { owned: value.owned } : {}),
  }
}

const UNKNOWN = 'Ownership unknown'

/** What a listing of the instances reads, each part apart, so a test can stand in for it. */
export interface InstanceListing {
  /** the bookmarks the CLI keeps, as `instance list --bookmarked --json` shapes them */
  bookmarks(): Promise<JsonRecord | undefined>
  /** Admin's Instances and which the user owns (`instance list --admin-only --json`), or why not */
  admin(): Promise<{ ok: true; value: JsonRecord } | { ok: false; detail: string }>
  /** the instance the CLI uses, where its bookmarks name none */
  active(): Promise<string | null>
  /** an instance's address and issuer as Live resolves them, for one the listings name no issuer of */
  target(name: string): Promise<{ url: string; issuer: string }>
  /** which issuers the user holds the root of, each proven within `deadlineMs` */
  root(
    instances: readonly { url: string; issuer: string | null }[],
    deadlineMs: number,
  ): Promise<Map<string, RootAccess>>
}

/**
 * The bookmarks the CLI keeps, read in this process as the CLI reads them: no CLI is started for
 * them. Read again each time, so a bookmark another terminal adds is listed.
 */
async function readBookmarks(): Promise<JsonRecord | undefined> {
  try {
    resetInstancesMemo()
    const store = await readInstances()
    return {
      active: store.active || null,
      bookmarks: Object.entries(store.instances).map(([name, entry]) => ({
        name,
        url: entry.url ?? null,
        issuer: entry.issuer ?? null,
        active: name === store.active,
      })),
    }
  } catch {
    return undefined
  }
}

const CLI_LISTING: InstanceListing = {
  bookmarks: readBookmarks,
  admin: async () => {
    const result = await runStudioCliJson(
      ['instance', 'list', '--admin-only', '--json'],
      asJsonRecord,
      { timeoutMs: LIST_TIMEOUT_MS },
    )
    return result.ok && result.data
      ? { ok: true, value: result.data }
      : { ok: false, detail: result.detail || 'Admin did not answer.' }
  },
  active: () => studioActiveInstanceName(),
  target: instanceTargetOf,
  root: rootAccessOf,
}

/**
 * Every instance the user can reach, and whether they hold its root. The CLI is started once, for
 * Admin's listing, which also decides ownership; the bookmarks are read in this process. When
 * Admin's listing fails or times out, the bookmarks are still listed and the failure is said
 * (`unlisted`). An instance neither listing names an issuer of is resolved as Live resolves it, so
 * its root is proven all the same.
 */
export async function listInstances(
  listing: InstanceListing = CLI_LISTING,
): Promise<InstancesState> {
  const [local, admin] = await Promise.all([listing.bookmarks(), listing.admin()])
  const managed = admin.ok ? admin.value : undefined
  const active =
    typeof local?.active === 'string' && local.active ? local.active : await listing.active()
  const state = instancesState(local, managed, active)
  // which of them the user holds the root of, by each one's issuer
  const issuers = new Map<string, { url: string; issuer: string | null }>()
  for (const item of [...records(managed?.instances), ...records(local?.bookmarks)]) {
    const name = typeof item.name === 'string' ? item.name : item.slug
    if (typeof name !== 'string') continue
    const issuer = typeof item.issuer === 'string' ? item.issuer : null
    // a bookmark that names no issuer does not hide the one Admin names
    if (issuer === null && issuers.get(name)?.issuer) continue
    issuers.set(name, { url: typeof item.url === 'string' ? item.url : '', issuer })
  }
  const unresolved = state.instances.filter((instance) => !issuers.get(instance.name)?.issuer)
  const resolved = await mapLimit(unresolved, RESOLVES, async ({ name }) => {
    const target = await withDeadline(
      listing.target(name).catch(() => undefined),
      ROOT_PROOF_DEADLINE_MS,
      () => undefined,
    )
    return [name, target] as const
  })
  for (const [name, target] of resolved) if (target) issuers.set(name, target)
  // a listing waits on no instance's keys for long: a slow one is checked for the next listing
  const access = await listing.root([...issuers.values()], ROOT_PROOF_DEADLINE_MS)
  return {
    ...state,
    ...(admin.ok ? {} : { unlisted: admin.detail }),
    instances: state.instances.map((instance) => {
      // an instance whose issuer is not known has a root not known, which is not "none"
      const issuer = issuers.get(instance.name)?.issuer
      if (!issuer) return instance
      return { ...instance, root: access.get(issuer) ?? { status: 'none' } }
    }),
  }
}

/**
 * Every instance the CLI knows, each flagged with whether its user owns it in Admin. A bookmark is
 * owned only through the Admin Instance serving the same Kernel; when Admin could not be read,
 * nothing is owned, and the entry says so.
 */
export function instancesState(
  local: JsonRecord | undefined,
  managed: JsonRecord | undefined,
  active: string | null,
): InstancesState {
  const admin =
    managed === undefined
      ? undefined
      : records(managed.instances).flatMap((item) => adminRecord(item) ?? [])
  const merged = new Set<AdminRecord>()
  const instances: InstanceInfo[] = []
  for (const bookmark of records(local?.bookmarks)) {
    if (typeof bookmark.name !== 'string') continue
    const url = typeof bookmark.url === 'string' ? bookmark.url : ''
    const issuer = typeof bookmark.issuer === 'string' ? bookmark.issuer : null
    const match = admin === undefined ? undefined : matchAdminInstance({ url, issuer }, admin)
    if (match !== undefined && match !== 'ambiguous') merged.add(match)
    instances.push({
      name: bookmark.name,
      url,
      active: bookmark.active === true || bookmark.name === active,
      kind: 'bookmark',
      ...ownership(admin, match),
    })
  }
  for (const item of admin ?? []) {
    if (merged.has(item) || instances.some((instance) => instance.name === item.slug)) continue
    instances.push({
      name: item.slug,
      url: item.url,
      active: item.slug === active,
      kind: 'managed',
      ...ownership(admin, item),
    })
  }
  if (active && !instances.some((instance) => instance.name === active)) {
    instances.unshift({
      name: active,
      url: '',
      active: true,
      kind: 'bookmark',
      owned: false,
      reason: UNKNOWN,
    })
  }
  return { active, instances }
}

function ownership(
  admin: readonly AdminRecord[] | undefined,
  match: AdminRecord | 'ambiguous' | undefined,
): Pick<InstanceInfo, 'owned' | 'reason'> {
  if (admin === undefined) return { owned: false, reason: `${UNKNOWN}: Admin unavailable` }
  if (match === undefined) return { owned: false, reason: ownershipReason('not-managed') }
  if (match === 'ambiguous') return { owned: false, reason: ownershipReason('ambiguous') }
  if (match.owned === undefined) return { owned: false, reason: UNKNOWN }
  return match.owned ? { owned: true } : { owned: false, reason: ownershipReason('not-owner') }
}

export async function setActiveInstance(
  name: string,
): Promise<{ ok: boolean; active: string | null; output: string }> {
  const problem = operandProblem(name, 'the instance name')
  if (problem) return { ok: false, active: await studioActiveInstanceName(), output: problem }
  const result = await runStudioCliText(
    ['instance', 'use', name, '--adopt-default', '--skip-jwks-check'],
    { timeoutMs: USE_TIMEOUT_MS },
  )
  const combined = `${result.stdout}\n${result.stderr}`.trim()
  return {
    ok: result.ok,
    active: await studioActiveInstanceName(),
    output: (combined || result.detail).slice(-1000),
  }
}
