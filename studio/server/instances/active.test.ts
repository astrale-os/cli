import { describe, expect, test } from 'bun:test'

import type { InstanceInfo, RootAccess } from '../../shared/contracts/project'

import { type InstanceListing, instancesState, listInstances } from './active'

/** `instance list --admin-only --json` for one caller: an owned Instance, and one it only uses. */
const managed = {
  active: 'mine',
  instances: [
    {
      id: '@owned',
      slug: 'mine',
      url: 'https://mine.eu.astrale.ai',
      issuer: 'https://mine.eu.astrale.ai/api',
      state: 'ready',
      owned: true,
    },
    {
      id: '@member',
      slug: 'team',
      url: 'https://team.eu.astrale.ai',
      issuer: 'https://team.eu.astrale.ai/api',
      state: 'ready',
      owned: false,
    },
  ],
}

/** What the picker shows of each instance: name, url, active, kind, owned, and why not. */
const rows = (instances: InstanceInfo[]) =>
  instances.map(({ name, url, active, kind, owned, reason }) => [
    name,
    url,
    active,
    kind,
    owned,
    reason,
  ])

describe('Studio instance ownership', () => {
  test('a bookmark is owned through the Admin Instance serving its Kernel, whatever its name', () => {
    const local = {
      active: 'work',
      bookmarks: [
        // `instance use` records the region-routed root as its `/api` Kernel.
        { name: 'work', url: 'https://mine.eu.astrale.ai/api', issuer: null, active: true },
        { name: 'team', url: 'https://team.eu.astrale.ai/api/', issuer: null },
        { name: 'dev', url: 'http://127.0.0.1:7200', issuer: null },
      ],
    }
    const state = instancesState(local, managed, 'work')
    expect(state.active).toBe('work')
    expect(rows(state.instances)).toEqual([
      ['work', 'https://mine.eu.astrale.ai/api', true, 'bookmark', true, undefined],
      ['team', 'https://team.eu.astrale.ai/api/', false, 'bookmark', false, 'Not owner'],
      // A local dev Kernel stays listed, not selectable.
      ['dev', 'http://127.0.0.1:7200', false, 'bookmark', false, 'Not an Admin instance'],
    ])
  })

  test('an Admin Instance without a bookmark is listed with its own ownership', () => {
    expect(rows(instancesState({ active: '', bookmarks: [] }, managed, null).instances)).toEqual([
      ['mine', 'https://mine.eu.astrale.ai', false, 'managed', true, undefined],
      ['team', 'https://team.eu.astrale.ai', false, 'managed', false, 'Not owner'],
    ])
    // Same name, another Kernel: the bookmark is not that Admin Instance, which is not listed beside it.
    const elsewhere = { bookmarks: [{ name: 'team', url: 'https://team.example', issuer: null }] }
    expect(rows(instancesState(elsewhere, managed, null).instances)).toEqual([
      ['team', 'https://team.example', false, 'bookmark', false, 'Not an Admin instance'],
      ['mine', 'https://mine.eu.astrale.ai', false, 'managed', true, undefined],
    ])
  })

  test('nothing is owned when Admin could not decide it', () => {
    const local = {
      active: 'work',
      bookmarks: [{ name: 'work', url: 'https://mine.eu.astrale.ai' }],
    }
    expect(rows(instancesState(local, undefined, 'work').instances)).toEqual([
      [
        'work',
        'https://mine.eu.astrale.ai',
        true,
        'bookmark',
        false,
        'Ownership unknown: Admin unavailable',
      ],
    ])
    // An Admin output that carries no decision is not one either.
    const undecided = {
      instances: [{ slug: 'mine', url: 'https://mine.eu.astrale.ai', state: 'ready' }],
    }
    expect(instancesState(local, undecided, 'work').instances[0]).toMatchObject({
      owned: false,
      reason: 'Ownership unknown',
    })
  })

  test('two Admin Instances claiming one Kernel own nothing, and a retired one claims none', () => {
    const local = { bookmarks: [{ name: 'work', url: 'https://mine.eu.astrale.ai/api' }] }
    const twice = {
      instances: [managed.instances[0], { ...managed.instances[0], id: '@again', slug: 'again' }],
    }
    expect(instancesState(local, twice, null).instances[0]).toMatchObject({
      owned: false,
      reason: 'Ambiguous Admin instance',
    })
    const retired = {
      instances: [managed.instances[0], { ...managed.instances[0], slug: 'old', state: 'deleted' }],
    }
    expect(instancesState(local, retired, null).instances[0]).toMatchObject({ owned: true })
  })

  test('an active instance set from a terminal and unknown to both lists is shown, not owned', () => {
    expect(rows(instancesState({ bookmarks: [] }, managed, 'elsewhere').instances)[0]).toEqual([
      'elsewhere',
      '',
      true,
      'bookmark',
      false,
      'Ownership unknown',
    ])
  })
})

describe('listing the instances', () => {
  const MINE = 'https://mine.eu.astrale.ai/api'
  /** A listing whose parts answer as given; it counts Admin's listings and the targets resolved. */
  function listing(admin: Awaited<ReturnType<InstanceListing['admin']>>) {
    const asked = { admin: 0, targets: [] as string[] }
    const value: InstanceListing = {
      bookmarks: async () => ({
        active: 'work',
        bookmarks: [
          { name: 'work', url: 'https://mine.eu.astrale.ai/api', issuer: null, active: true },
        ],
      }),
      admin: async () => {
        asked.admin += 1
        return admin
      },
      active: async () => null,
      target: async (name) => {
        asked.targets.push(name)
        return { url: 'https://mine.eu.astrale.ai/api', issuer: MINE }
      },
      root: async (instances) =>
        new Map<string, RootAccess>(
          instances.flatMap(({ issuer }) =>
            issuer === MINE ? [[issuer, { status: 'proven', identity: 'root' }] as const] : [],
          ),
        ),
    }
    return { value, asked }
  }

  test('asks Admin once, and proves a bookmark’s root through the target Live reads it at', async () => {
    const { value, asked } = listing({ ok: true, value: managed })
    const state = await listInstances(value)
    expect(asked.admin).toBe(1)
    expect(state.unlisted).toBeUndefined()
    // Admin names the issuer of `mine` and `team`: only the bookmark that names none is resolved
    expect(asked.targets).toEqual(['work'])
    expect(state.instances.find((each) => each.name === 'work')?.root).toEqual({
      status: 'proven',
      identity: 'root',
    })
  })

  test('when Admin does not answer, says the listing failed, and still proves the bookmarks', async () => {
    const { value, asked } = listing({ ok: false, detail: 'timed out after 20000ms' })
    const state = await listInstances(value)
    expect(state.unlisted).toBe('timed out after 20000ms')
    expect(asked.targets).toEqual(['work'])
    expect(state.instances).toEqual([
      expect.objectContaining({
        name: 'work',
        active: true,
        root: { status: 'proven', identity: 'root' },
      }),
    ])
  })
})
