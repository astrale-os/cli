import type { ChangeReport } from '@shared/contracts/versions'

import { describe, expect, test } from 'bun:test'

import type { Candidate } from './draft'
import type { PublishState } from './publish-machine'

import { candidatesOf, withRequired, without } from './draft'
import { ready } from './facts'
import {
  type BatchDriver,
  type BatchRow,
  NO_BATCH_CHOICE,
  RENEW_LOOK_MS,
  batchGate,
  batchRequest,
  publishInOrder,
  publishOrder,
  stopSentence,
} from './publish-batch'
import { ADMIN_LOCAL, ISSUES_LOCAL, adminFacts, issuesFacts, ok, report } from './test-fixtures'

const candidate = (id: string, requires: string[] = []): Candidate => ({
  id,
  origin: `${id}.example.test`,
  draft: { kind: 'new', next: '0.1.0' },
  next: '0.1.0',
  requires,
})

describe('what Publish takes', () => {
  test('a Domain built against another Draft cannot go without it', () => {
    // Admin is built against Issues' sources, which are not published yet
    const candidates = candidatesOf([adminFacts(), issuesFacts()])
    expect(candidates.map((one) => [one.id, one.requires])).toEqual([
      ['admin', ['issues']],
      ['issues', []],
    ])
    expect([...withRequired(candidates, ['admin'])].sort()).toEqual(['admin', 'issues'])
    // leaving Issues out leaves out what cannot go without it
    expect([...without(candidates, new Set(['admin', 'issues']), 'issues')]).toEqual([])
    expect([...without(candidates, new Set(['admin', 'issues']), 'admin')]).toEqual(['issues'])
  })

  test('nothing equal to what is published is offered', () => {
    const same = issuesFacts({ changes: ready(ok(report({ baseline: '0.9.1' }))) })
    expect(candidatesOf([same])).toEqual([])
  })
})

describe('the order of a Publish', () => {
  test('what a Domain requires publishes before it, else the Project’s order', () => {
    const candidates = [
      candidate('app', ['ui', 'data']),
      candidate('ui', ['data']),
      candidate('data'),
    ]
    const order = (chosen: string[]) =>
      publishOrder(candidates, new Set(chosen)).map((one) => one.id)
    expect(order(['app', 'ui', 'data'])).toEqual(['data', 'ui', 'app'])
    // what is not chosen is not taken, even when another needs it
    expect(order(['app', 'ui'])).toEqual(['ui', 'app'])
    expect(order([])).toEqual([])
  })

  test('a cycle, which a Project cannot hold, keeps every Domain once', () => {
    const order = publishOrder(
      [candidate('a', ['b']), candidate('b', ['a'])],
      new Set(['a', 'b']),
    ).map((one) => one.id)
    expect(order).toEqual(['b', 'a'])
  })
})

const ISSUES_REPORT = report({ look: 'look-issues', declared: '0.8.8' })
const SERVICES_REPORT = report({
  look: 'look-services',
  origin: 'services.example.test',
  declared: '1.2.0',
})

const row = (overrides: Partial<BatchRow> = {}): BatchRow => ({
  id: 'issues',
  origin: 'issues.astrale.ai',
  report: ISSUES_REPORT,
  local: { ...ISSUES_LOCAL, git: { dirty: false, commit: 'c'.repeat(40) } },
  relation: { kind: 'ahead', latest: '0.8.7' },
  ...overrides,
})

const services = row({
  id: 'services',
  origin: 'services.example.test',
  report: SERVICES_REPORT,
  local: {
    ...ISSUES_LOCAL,
    domainId: 'services',
    origin: 'services.example.test',
    declared: '1.2.0',
    git: { dirty: false, commit: 'c'.repeat(40) },
    environments: { declared: true, environments: [{ name: 'production' }], complete: true },
  },
})

describe('the confirmation of a Publish', () => {
  test('one Domain is confirmed by its version, several by how many go', () => {
    const one = batchGate([row()], { ...NO_BATCH_CHOICE, environment: 'production' })
    expect(one.word).toBe('0.8.8')
    expect(one.missing).toEqual(['Type 0.8.8 to confirm.'])
    expect(
      batchGate([row()], { environment: 'production', allowDirty: false, typed: '0.8.8' }),
    ).toMatchObject({ ready: true, missing: [] })
    const two = batchGate([row(), services], {
      environment: 'production',
      allowDirty: false,
      typed: 'publish 2',
    })
    expect(two).toMatchObject({ ready: true, word: 'publish 2' })
  })

  test('one Environment for all: only those every chosen Domain declares are offered', () => {
    const gate = batchGate([row(), services], { ...NO_BATCH_CHOICE, typed: 'publish 2' })
    expect(gate.environments).toEqual(['production'])
    expect(gate.missing).toEqual(['Choose an Environment.'])
    const admin = row({
      id: 'admin',
      origin: 'admin.astrale.ai',
      local: { ...ADMIN_LOCAL, git: null },
    })
    // a Domain whose Project declares none cannot go, and says so on its own row
    const none = batchGate([admin], { environment: 'production', allowDirty: true, typed: '0.8.8' })
    expect(none.ready).toBe(false)
    expect(none.problems.admin).toEqual([
      'The Project declares no Environment: declare one in astrale.config.ts.',
    ])
  })

  test('nothing is confirmed before every chosen Domain is checked', () => {
    const looking = batchGate(
      [row(), { ...services, report: undefined, unlooked: { looking: true } }],
      {
        environment: 'production',
        allowDirty: false,
        typed: 'publish 2',
      },
    )
    expect(looking.ready).toBe(false)
    expect(looking.missing).toContain('Still checking the chosen Domains.')
    const failed = batchGate(
      [row(), { ...services, report: undefined, unlooked: { failed: 'the registry is offline' } }],
      { environment: 'production', allowDirty: false, typed: 'publish 2' },
    )
    expect(failed.ready).toBe(false)
    expect(failed.problems.services).toEqual(['No change report: the registry is offline'])
  })

  test('uncommitted changes, or no commit, are acknowledged once for every Domain', () => {
    const dirty = row({ local: { ...ISSUES_LOCAL, git: null } })
    const gate = batchGate([dirty, services], {
      environment: 'production',
      allowDirty: false,
      typed: 'publish 2',
    })
    expect(gate.dirty).toEqual(['issues'])
    expect(gate.missing).toEqual(['Acknowledge that their uncommitted changes will be published.'])
    expect(
      batchGate([dirty, services], {
        environment: 'production',
        allowDirty: true,
        typed: 'publish 2',
      }).ready,
    ).toBe(true)
    // the acknowledgement reaches only the Domain that needs it
    const choice = { environment: 'production', allowDirty: true, typed: 'publish 2' }
    expect(batchRequest({ ...dirty, report: ISSUES_REPORT }, choice)).toEqual({
      environment: 'production',
      look: 'look-issues',
      allowDirty: true,
    })
    expect(batchRequest({ ...services, report: SERVICES_REPORT }, choice)).toEqual({
      environment: 'production',
      look: 'look-services',
    })
  })

  test('a Domain’s own guards stand: the required bump, a version taken; one published does not', () => {
    const behind = row({
      report: report({ accepted: false, published: false, level: 'minor', next: '0.9.0' }),
    })
    const taken = row({ id: 'services', relation: { kind: 'version-taken', latest: '0.8.8' } })
    const published = row({ id: 'kept', report: report({ accepted: false, published: true }) })
    const gate = batchGate([behind, taken, published], {
      environment: 'production',
      allowDirty: false,
      typed: 'publish 3',
    })
    expect(gate.ready).toBe(false)
    expect(gate.missing).toEqual([])
    expect(gate.problems).toEqual({
      issues: [
        '0.8.8 does not reach the bump the changes require: declare 0.9.0 in package.json, then check again.',
      ],
      services: [
        '0.8.8 is already published under another Schema revision: raise the version in package.json, then check again.',
      ],
    })
  })
})

/** A driver over fixed answers: who published, who was looked at again, in which order. */
function driver(
  ends: Record<string, PublishState['phase']>,
  options: {
    lookedAt?: Record<string, number>
    relooks?: Record<string, ChangeReport | undefined>
  } = {},
) {
  const calls: string[] = []
  const now = 100 * RENEW_LOOK_MS
  const value: BatchDriver = {
    turn: (id) => calls.push(`turn ${id}`),
    now: () => now,
    lookedAt: (id) => options.lookedAt?.[id] ?? now,
    relook: async (id) => {
      calls.push(`relook ${id}`)
      return options.relooks?.[id]
    },
    publish: async (id) => {
      calls.push(`publish ${id}`)
      return ends[id] ?? 'published'
    },
  }
  return { value, calls, now }
}

describe('a Publish run', () => {
  const reviewed = { data: SERVICES_REPORT, ui: ISSUES_REPORT, app: ISSUES_REPORT }

  test('publishes each Domain in turn', async () => {
    const run = driver({})
    expect(await publishInOrder(['data', 'ui', 'app'], reviewed, run.value)).toEqual({
      published: ['data', 'ui', 'app'],
    })
    expect(run.calls).toEqual([
      'turn data',
      'publish data',
      'turn ui',
      'publish ui',
      'turn app',
      'publish app',
    ])
  })

  for (const phase of ['refused', 'failed', 'error'] as const)
    test(`stops at the first Domain ${phase}: nothing after it runs`, async () => {
      const run = driver({ ui: phase })
      expect(await publishInOrder(['data', 'ui', 'app'], reviewed, run.value)).toEqual({
        published: ['data'],
        stop: { id: 'ui', why: 'not-published' },
      })
      expect(run.calls).not.toContain('publish app')
    })

  test('a look older than the renewal is taken again before its Domain publishes', async () => {
    const stale = driver({}, { lookedAt: { ui: 0 }, relooks: { ui: ISSUES_REPORT } })
    expect(await publishInOrder(['data', 'ui'], reviewed, stale.value)).toEqual({
      published: ['data', 'ui'],
    })
    expect(stale.calls).toEqual(['turn data', 'publish data', 'turn ui', 'relook ui', 'publish ui'])
  })

  test('stops when a look taken again would publish something else, or cannot be taken', async () => {
    const changed = driver(
      {},
      { lookedAt: { ui: 0 }, relooks: { ui: { ...ISSUES_REPORT, declared: '0.8.9' } } },
    )
    expect(await publishInOrder(['data', 'ui', 'app'], reviewed, changed.value)).toEqual({
      published: ['data'],
      stop: { id: 'ui', why: 'changed' },
    })
    expect(changed.calls).not.toContain('publish ui')
    const lost = driver({}, { lookedAt: { data: 0 }, relooks: {} })
    expect(await publishInOrder(['data', 'ui'], reviewed, lost.value)).toEqual({
      published: [],
      stop: { id: 'data', why: 'look-failed' },
    })
    expect(lost.calls).toEqual(['turn data', 'relook data'])
  })

  test('says where it stopped, and what did not run', () => {
    expect(stopSentence({ id: 'ui', why: 'not-published' }, 'ui.example.test', 1)).toBe(
      'Stopped at UI: it was not published. The Domain after it was not published.',
    )
    expect(stopSentence({ id: 'ui', why: 'changed' }, 'ui.example.test', 0)).toBe(
      'Stopped at UI: its sources changed since you reviewed them. Review it again.',
    )
  })
})
