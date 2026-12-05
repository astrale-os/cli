import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import type { StudioEvent } from '../../../shared/contracts/runtime'
import type { DomainHandle } from '../../domain/registry'
import type { RepositoryRead } from './repository'

import { captureProcess, type ChildRunner } from '../../process'
import { commit, fixture, folder, git, headOf, push, removeFolders, write } from './fixtures'
import {
  createKeeper,
  FETCH_EVERY_MS,
  needOf,
  OFFLINE_AFTER_MS,
  repositoriesOf,
  retryAfter,
} from './keeper'

afterAll(removeFolders)

const domain = (id: string, root: string) => ({ id, root }) as DomainHandle

/** A Project folder holding the person's clone at `app/`, its Domain at `app/domain`. */
function project(branch = 'main') {
  const root = folder()
  const repo = fixture(branch, join(root, 'app'))
  return { root, repo, domains: [domain('shop', join(repo.clone, 'domain'))] }
}

/**
 * A keeper of `root` on a clock of its own, counting the git commands it runs; `hold(verb)` keeps
 * the next ones of `verb` from running until released.
 */
function keeperOf(root: string, domains: DomainHandle[]) {
  const state = { clock: 0, keep: true, held: false }
  const events: StudioEvent[] = []
  const rereads: (readonly string[])[] = []
  const commands: string[] = []
  const holds = new Map<string, Promise<void>>()
  const run: ChildRunner = (command, options) => {
    // `git -C <top> [-c …] <command>`: its command, past the configuration
    const args = command.slice(3)
    const verb = args.find((arg, index) => !arg.startsWith('-') && args[index - 1] !== '-c')
    if (verb) commands.push(verb)
    const held = verb === undefined ? undefined : holds.get(verb)
    return held
      ? held.then(() => captureProcess(command, options))
      : captureProcess(command, options)
  }
  const hold = (verb: string): (() => void) => {
    let release!: () => void
    holds.set(verb, new Promise<void>((resolve) => (release = resolve)))
    return () => {
      holds.delete(verb)
      release()
    }
  }
  const keeper = createKeeper({
    root,
    domains: () => domains,
    keepUpToDate: () => state.keep,
    holdsOff: () => state.held,
    reread: (ids) => rereads.push(ids),
    notify: (event) => events.push(event),
    now: () => state.clock,
    run,
  })
  const count = (verb: string) => commands.filter((one) => one === verb).length
  return { keeper, state, events, rereads, count, hold }
}

/** Waits for `condition`, a few seconds at most. */
async function until(condition: () => boolean): Promise<void> {
  for (let tries = 0; !condition(); tries += 1) {
    if (tries > 1_000) throw new Error('never came')
    await Bun.sleep(5)
  }
}

/** Whether `promise` settles within a moment. */
const settled = (promise: Promise<unknown>): Promise<boolean> =>
  Promise.race([promise.then(() => true), Bun.sleep(300).then(() => false)])

describe("the Project's repositories", () => {
  test('its own folder, and each working tree of a Domain at or below it', () => {
    const root = folder()
    git(root, 'init', '-q', '-b', 'main')
    const inner = join(root, 'billing')
    mkdirSync(inner)
    git(inner, 'init', '-q', '-b', 'main')
    expect(
      repositoriesOf(root, [
        { root: join(root, 'support') },
        { root: join(inner, 'domain') },
        { root: join(inner, 'other') },
      ]),
    ).toEqual([root, inner])
  })

  test('never the repository the Project folder only sits in', () => {
    const outer = folder()
    git(outer, 'init', '-q', '-b', 'main')
    const root = join(outer, 'projects', 'one')
    mkdirSync(join(root, 'domain'), { recursive: true })
    expect(repositoriesOf(root, [{ root: join(root, 'domain') }])).toEqual([])
  })
})

describe('what a repository needs of the person', () => {
  const read = (over: Partial<RepositoryRead>): RepositoryRead => ({
    top: '/p',
    head: 'a',
    branch: 'main',
    remote: 'origin',
    defaultBranch: 'main',
    upstream: 'b',
    ahead: 0,
    behind: 1,
    changed: false,
    ...over,
  })
  const quiet = { keepUpToDate: true, offline: false }

  test('nothing while its default branch did not move past it', () => {
    expect(needOf(read({ behind: 0 }), quiet)).toBeUndefined()
    expect(needOf(read({ behind: 0, changed: true }), quiet)).toBeUndefined()
    expect(needOf(read({ behind: 0, ahead: 3 }), quiet)).toBeUndefined()
    expect(needOf(read({ behind: 0, branch: 'feature' }), quiet)).toBeUndefined()
    expect(needOf(read({ upstream: null, remote: null }), quiet)).toBeUndefined()
  })

  test('nothing behind and kept up to date: the Studio takes it', () => {
    expect(needOf(read({}), quiet)).toBeUndefined()
    expect(needOf(read({}), { keepUpToDate: false, offline: false })).toBe('behind')
  })

  test('what stands in the way, once the default branch moved', () => {
    expect(needOf(read({ branch: 'feature' }), quiet)).toBe('other-branch')
    expect(needOf(read({ branch: null }), quiet)).toBe('other-branch')
    expect(needOf(read({ ahead: 2 }), quiet)).toBe('diverged')
    expect(needOf(read({ changed: true }), quiet)).toBe('local-changes')
    expect(needOf(read({}), { ...quiet, refused: 'b' })).toBe('local-changes')
    // a refusal of a commit the remote moved past is not one of this commit
    expect(needOf(read({}), { ...quiet, refused: 'a' })).toBeUndefined()
  })

  test('offline only when nothing else is said', () => {
    expect(needOf(read({ behind: 0 }), { ...quiet, offline: true })).toBe('offline')
    expect(needOf(undefined, { ...quiet, offline: true })).toBe('offline')
    expect(needOf(read({ ahead: 1 }), { ...quiet, offline: true })).toBe('diverged')
  })

  test('a failed fetch is tried again later, each time later, up to half an hour', () => {
    expect([1, 2, 3, 4, 5, 6, 10].map(retryAfter)).toEqual([
      60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000,
    ])
  })
})

describe('keeping a Project current', () => {
  test('behind on its default branch: fetched, fast-forwarded, its moved Domains read again', async () => {
    const { root, repo, domains } = project()
    const all = [...domains, domain('other', join(repo.clone, 'other'))]
    const pushed = push(repo, { 'domain/schema.ts': 'export const one = 1\n' })
    const { keeper, events, rereads, count } = keeperOf(root, all)
    await keeper.sync('open')
    expect(count('fetch')).toBe(1)
    expect(count('merge')).toBe(1)
    expect(headOf(repo.clone)).toBe(pushed)
    expect(rereads).toEqual([['shop']])
    expect(events).toEqual([{ type: 'repositories', updated: ['shop'] }])
    expect(keeper.standing()).toEqual({ keepUpToDate: true, repositories: [{ name: 'app' }] })
  })

  test('a fast-forward that moves no Domain still reads the folder again', async () => {
    const { root, repo, domains } = project()
    push(repo, { 'docs/notes.md': 'theirs\n' })
    const { keeper, events, rereads } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(rereads).toEqual([[]])
    expect(events).toEqual([{ type: 'repositories' }])
  })

  test('current: one fetch, nothing else, nothing said twice', async () => {
    const { root, domains } = project()
    const { keeper, events, state, count } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(count('fetch')).toBe(1)
    expect(count('merge')).toBe(0)
    expect(events).toEqual([{ type: 'repositories' }])
    // a look before the next fetch is due fetches nothing, and says nothing new
    state.clock = FETCH_EVERY_MS - 1
    await keeper.sync('look')
    expect(count('fetch')).toBe(1)
    expect(events).toHaveLength(1)
    state.clock = FETCH_EVERY_MS
    await keeper.sync('look')
    expect(count('fetch')).toBe(2)
    expect(events).toHaveLength(1)
  })

  test('a focus fetches again what was not fetched in the last minute', async () => {
    const { root, domains } = project()
    const { keeper, state, count } = keeperOf(root, domains)
    await keeper.sync('open')
    state.clock = 30_000
    await keeper.sync('focus')
    expect(count('fetch')).toBe(1)
    state.clock = 60_000
    await keeper.sync('focus')
    expect(count('fetch')).toBe(2)
  })

  test('"Keep up to date" off: behind is said, and Update takes it', async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, state, events, count } = keeperOf(root, domains)
    state.keep = false
    await keeper.sync('open')
    expect(headOf(repo.clone)).toBe(before)
    expect(keeper.standing()).toEqual({
      keepUpToDate: false,
      repositories: [{ name: 'app', need: 'behind' }],
    })
    await keeper.update()
    // Update fetches nothing: it takes what the last fetch brought
    expect(count('fetch')).toBe(1)
    expect(headOf(repo.clone)).toBe(pushed)
    expect(keeper.standing().repositories).toEqual([{ name: 'app' }])
    expect(events.at(-1)).toEqual({ type: 'repositories', updated: ['shop'] })
  })

  test('local changes: left as they are, and said', async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    write(repo.clone, 'README.md', 'my edit\n')
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, count } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(count('merge')).toBe(0)
    expect(headOf(repo.clone)).toBe(before)
    expect(keeper.standing().repositories).toEqual([{ name: 'app', need: 'local-changes' }])
    // Update offers nothing for it either
    await keeper.update()
    expect(headOf(repo.clone)).toBe(before)
  })

  test('local changes while nothing moved: nothing said', async () => {
    const { root, repo, domains } = project()
    write(repo.clone, 'README.md', 'my edit\n')
    const { keeper } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(keeper.standing().repositories).toEqual([{ name: 'app' }])
  })

  test('diverged: said, never merged', async () => {
    const { root, repo, domains } = project()
    const own = commit(repo.clone, { 'notes.md': 'mine\n' })
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(headOf(repo.clone)).toBe(own)
    expect(keeper.standing().repositories).toEqual([{ name: 'app', need: 'diverged' }])
  })

  test('on another branch while main moved: said with its name', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'checkout', '-q', '-b', 'feature')
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(git(repo.clone, 'branch', '--show-current')).toBe('feature')
    expect(keeper.standing().repositories).toEqual([
      { name: 'app', need: 'other-branch', branch: 'feature' },
    ])
  })

  test('on a detached HEAD while main moved: another branch, unnamed', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'checkout', '-q', '--detach')
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(keeper.standing().repositories).toEqual([{ name: 'app', need: 'other-branch' }])
  })

  test('on another branch while main did not move: nothing said', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'checkout', '-q', '-b', 'feature')
    const { keeper } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(keeper.standing().repositories).toEqual([{ name: 'app' }])
  })

  test('work under way holds the fast-forward off, quietly, until it ends', async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, state, count } = keeperOf(root, domains)
    state.held = true
    await keeper.sync('open')
    expect(headOf(repo.clone)).toBe(before)
    expect(keeper.standing().repositories).toEqual([{ name: 'app' }])
    state.held = false
    state.clock = 60_000
    await keeper.sync('look')
    expect(count('fetch')).toBe(1)
    expect(headOf(repo.clone)).toBe(pushed)
  })

  test("a file of the person's in the way: said, tried again on a focus, taken once it is gone", async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    write(repo.clone, 'domain/schema.ts', 'mine\n')
    const { keeper, state, count } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(count('merge')).toBe(1)
    expect(headOf(repo.clone)).toBe(before)
    expect(keeper.standing().repositories).toEqual([{ name: 'app', need: 'local-changes' }])
    // each minute's look does not try again what git refused
    state.clock = 60_000
    await keeper.sync('look')
    expect(count('merge')).toBe(1)
    rmSync(join(repo.clone, 'domain/schema.ts'))
    state.clock = 120_000
    await keeper.sync('focus')
    expect(count('merge')).toBe(2)
    expect(headOf(repo.clone)).toBe(pushed)
    expect(keeper.standing().repositories).toEqual([{ name: 'app' }])
  })

  test('fetches that fail: retried later and later, offline only after long, current again once back', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'remote', 'set-url', 'origin', join(folder(), 'gone.git'))
    const { keeper, state, count } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(count('fetch')).toBe(1)
    expect(keeper.standing().repositories).toEqual([{ name: 'app' }])

    state.clock = retryAfter(1) - 1
    await keeper.sync('look')
    expect(count('fetch')).toBe(1)
    state.clock = retryAfter(1)
    await keeper.sync('look')
    expect(count('fetch')).toBe(2)
    state.clock += retryAfter(2)
    await keeper.sync('look')
    expect(count('fetch')).toBe(3)
    // three failures, but not for long yet: nothing said
    expect(keeper.standing().repositories).toEqual([{ name: 'app' }])

    state.clock = OFFLINE_AFTER_MS
    await keeper.sync('look')
    expect(count('fetch')).toBe(4)
    expect(keeper.standing().repositories).toEqual([{ name: 'app', need: 'offline' }])

    git(repo.clone, 'remote', 'set-url', 'origin', repo.remote)
    state.clock += 60_000
    await keeper.sync('focus')
    expect(count('fetch')).toBe(5)
    expect(keeper.standing().repositories).toEqual([{ name: 'app' }])
  })

  test('a repository without a remote is never fetched, and says nothing', async () => {
    const root = folder()
    git(root, 'init', '-q', '-b', 'main')
    commit(root, { 'domain/package.json': '{}\n' })
    const { keeper, count } = keeperOf(root, [domain('solo', join(root, 'domain'))])
    await keeper.sync('open')
    expect(count('fetch')).toBe(0)
    expect(keeper.standing()).toEqual({
      keepUpToDate: true,
      repositories: [{ name: root.split('/').at(-1)! }],
    })
  })

  test('one round per repository at a time', async () => {
    const { root, repo, domains } = project()
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, count } = keeperOf(root, domains)
    await Promise.all([keeper.sync('open'), keeper.sync('open'), keeper.sync('focus')])
    expect(count('fetch')).toBe(1)
    expect(count('merge')).toBe(1)
  })

  test('several repositories: each kept, the worst said', async () => {
    const root = folder()
    const app = fixture('main', join(root, 'app'))
    const lib = fixture('main', join(root, 'lib'))
    const appPushed = push(app, { 'domain/schema.ts': 'theirs\n' })
    write(lib.clone, 'README.md', 'my edit\n')
    push(lib, { 'domain/schema.ts': 'theirs\n' })
    const { keeper } = keeperOf(root, [
      domain('shop', join(app.clone, 'domain')),
      domain('kit', join(lib.clone, 'domain')),
    ])
    await keeper.sync('open')
    expect(headOf(app.clone)).toBe(appPushed)
    expect(keeper.standing().repositories).toEqual([
      { name: 'app' },
      { name: 'lib', need: 'local-changes' },
    ])
  })

  test('stopped: no round starts', async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, count } = keeperOf(root, domains)
    await keeper.stop()
    await keeper.sync('open')
    expect(count('fetch')).toBe(0)
    expect(headOf(repo.clone)).toBe(before)
  })

  test('a stop answers at once over a fetch, and no fast-forward follows it', async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, count, hold } = keeperOf(root, domains)
    const release = hold('fetch')
    const round = keeper.sync('open')
    await until(() => count('fetch') === 1)
    // the fetch is still held: a stop that waited for it would never answer
    expect(await settled(keeper.stop())).toBe(true)
    release()
    await round
    expect(count('merge')).toBe(0)
    expect(headOf(repo.clone)).toBe(before)
  })

  test('a stop over a fast-forward answers once it ends', async () => {
    const { root, repo, domains } = project()
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, count, hold } = keeperOf(root, domains)
    const release = hold('merge')
    const round = keeper.sync('open')
    await until(() => count('merge') === 1)
    const stopping = keeper.stop()
    expect(await settled(stopping)).toBe(false)
    release()
    await stopping
    expect(headOf(repo.clone)).toBe(pushed)
    await round
  })
})
