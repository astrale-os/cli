import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import type { RepositoryStanding } from '../../../shared/contracts/repositories'
import type { StudioEvent } from '../../../shared/contracts/runtime'
import type { DomainHandle } from '../../domain/registry'
import type { RepositoryRead } from './repository'

import { captureProcess, type ChildRunner } from '../../process'
import { commit, fixture, folder, git, headOf, push, removeFolders, write } from './fixtures'
import {
  createKeeper,
  FETCH_EVERY_MS,
  type HeldBy,
  type Keeper,
  type KeeperContext,
  needOf,
  OFFLINE_AFTER_MS,
  repositoriesOf,
  resolvableOf,
  retryAfter,
  stateOf,
} from './keeper'

afterAll(removeFolders)

const domain = (id: string, root: string) => ({ id, root }) as DomainHandle

/** A Project folder holding the person's clone at `app/`, its Domain at `app/domain`. */
function project(branch = 'main') {
  const root = folder()
  const repo = fixture(branch, join(root, 'app'))
  return { root, repo, domains: [domain('shop', join(repo.clone, 'domain'))] }
}

type Turn = Parameters<KeeperContext['startTurn']>[0]

/**
 * A keeper of `root` on a clock of its own, counting the git commands it runs; `hold(verb)` keeps
 * the next ones of `verb` from running until released. The agent turns it starts are `turn`'s,
 * each one's task kept in `turns`; none starts by default.
 */
function keeperOf(root: string, domains: DomainHandle[]) {
  const state: {
    clock: number
    keep: boolean
    held: HeldBy | undefined
    turn: KeeperContext['startTurn']
  } = {
    clock: 0,
    keep: true,
    held: undefined,
    turn: async () => ({ error: 'No agent here.' }),
  }
  const turns: Turn[] = []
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
    startTurn: (task) => {
      turns.push(task)
      return state.turn(task)
    },
    now: () => state.clock,
    run,
  })
  const count = (verb: string) => commands.filter((one) => one === verb).length
  return { keeper, state, events, rereads, count, hold, turns }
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

/** How the keeper says the repository `app` stands: on main, but for `over`. */
const app = (over: Omit<RepositoryStanding, 'name'>): RepositoryStanding => ({
  name: 'app',
  branch: 'main',
  ...over,
})

/** A repository's branches in the order of their names: commits of the same second list in any order. */
const named = async (keeper: Keeper, name: string) => {
  const branches = await keeper.branches(name)
  return (
    branches && {
      ...branches,
      local: branches.local.toSorted(),
      remote: branches.remote.toSorted(),
    }
  )
}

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

/** A reading of a repository on main, one behind its remote's, but for `over`. */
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
  unpushed: null,
  ...over,
})
describe('what a repository needs of the person', () => {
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

describe('how a repository stands', () => {
  const none = { offline: false }

  test('current, behind, diverged: against the default branch, whatever branch it is on', () => {
    expect(stateOf(read({ behind: 0 }), none)).toBe('current')
    expect(stateOf(read({ behind: 0, ahead: 2, branch: 'feature' }), none)).toBe('current')
    expect(stateOf(read({ behind: 3 }), none)).toBe('behind')
    expect(stateOf(read({ behind: 3, branch: null }), none)).toBe('behind')
    expect(stateOf(read({ behind: 3, ahead: 1 }), none)).toBe('diverged')
    expect(stateOf(read({ behind: 3, ahead: 1, changed: true }), none)).toBe('diverged')
  })

  test('local changes: its own, or a file of its own git refused to overwrite', () => {
    expect(stateOf(read({ behind: 0, changed: true }), none)).toBe('local-changes')
    expect(stateOf(read({ changed: true }), none)).toBe('local-changes')
    expect(stateOf(read({}), { ...none, refused: 'b' })).toBe('local-changes')
    // a refusal of a commit the remote moved past is not one of this commit
    expect(stateOf(read({}), { ...none, refused: 'a' })).toBe('behind')
  })

  test('offline when nothing else is said; nothing with nothing to stand against', () => {
    expect(stateOf(read({ behind: 0 }), { offline: true })).toBe('offline')
    expect(stateOf(read({ behind: 2 }), { offline: true })).toBe('behind')
    expect(stateOf(undefined, { offline: true })).toBe('offline')
    expect(stateOf(undefined, none)).toBeUndefined()
    expect(stateOf(read({ upstream: null, remote: null }), none)).toBeUndefined()
    expect(stateOf(read({ head: null }), none)).toBeUndefined()
    expect(stateOf(read({ upstream: null, changed: true }), none)).toBe('local-changes')
  })

  test('resolvable where only a merge brings it current', () => {
    // a fast-forward does it: Update, or the Studio by itself
    expect(resolvableOf(read({}))).toBe(false)
    expect(resolvableOf(read({ behind: 0, ahead: 1 }))).toBe(false)
    expect(resolvableOf(read({ ahead: 1 }))).toBe(true)
    expect(resolvableOf(read({ changed: true }))).toBe(true)
    expect(resolvableOf(read({ branch: 'feature' }))).toBe(true)
    expect(resolvableOf(read({}), 'b')).toBe(true)
    // no branch to merge into, nothing fetched, no commit
    expect(resolvableOf(read({ branch: null }))).toBe(false)
    expect(resolvableOf(read({ upstream: null }))).toBe(false)
    expect(resolvableOf(read({ head: null }))).toBe(false)
  })
})

describe('keeping a Project current', () => {
  test('behind on its default branch: fetched, fast-forwarded, its moved Domains read again', async () => {
    const { root, repo, domains } = project()
    const all = [...domains, domain('other', join(repo.clone, 'other'))]
    const pushed = push(repo, { 'domain/schema.ts': 'export const one = 1\n' })
    const { keeper, state, events, rereads, count } = keeperOf(root, all)
    await keeper.sync('open')
    expect(count('fetch')).toBe(1)
    expect(count('merge')).toBe(1)
    expect(headOf(repo.clone)).toBe(pushed)
    expect(rereads).toEqual([['shop']])
    expect(events).toEqual([{ type: 'repositories', updated: ['shop'] }])
    expect(keeper.standing()).toEqual({
      keepUpToDate: true,
      repositories: [app({ state: 'current' })],
    })

    // a fast-forward that moves no Domain still reads the folder again
    push(repo, { 'docs/notes.md': 'theirs\n' })
    state.clock = FETCH_EVERY_MS
    await keeper.sync('look')
    expect(rereads.at(-1)).toEqual([])
    expect(events.at(-1)).toEqual({ type: 'repositories' })
  })

  test('current: fetched when due, or on a focus a minute past the last fetch; nothing else, nothing said twice', async () => {
    const { root, domains } = project()
    const { keeper, events, state, count } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(count('fetch')).toBe(1)
    expect(count('merge')).toBe(0)
    expect(events).toEqual([{ type: 'repositories' }])
    // a focus within the minute, or a look before the next fetch is due, fetches nothing
    state.clock = 30_000
    await keeper.sync('focus')
    state.clock = FETCH_EVERY_MS - 1
    await keeper.sync('look')
    expect(count('fetch')).toBe(1)
    state.clock = FETCH_EVERY_MS
    await keeper.sync('look')
    expect(count('fetch')).toBe(2)
    state.clock = FETCH_EVERY_MS + 60_000
    await keeper.sync('focus')
    expect(count('fetch')).toBe(3)
    // and none of it says anything new
    expect(events).toHaveLength(1)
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
      repositories: [app({ state: 'behind', behind: 1, need: 'behind' })],
    })
    await keeper.update()
    // Update fetches nothing: it takes what the last fetch brought
    expect(count('fetch')).toBe(1)
    expect(headOf(repo.clone)).toBe(pushed)
    expect(keeper.standing().repositories).toEqual([app({ state: 'current' })])
    expect(events.at(-1)).toEqual({ type: 'repositories', updated: ['shop'] })
  })

  test('on another branch, or none, while main moved: left there, said as another branch', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'checkout', '-q', '-b', 'feature')
    const before = headOf(repo.clone)
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(headOf(repo.clone)).toBe(before)
    expect(git(repo.clone, 'branch', '--show-current')).toBe('feature')
    // said with its name; a merge, which the agent can make, would bring it current
    expect(keeper.standing().repositories).toEqual([
      app({
        branch: 'feature',
        state: 'behind',
        behind: 1,
        need: 'other-branch',
        resolvable: true,
      }),
    ])

    // detached: unnamed, with no branch to merge into
    git(repo.clone, 'checkout', '-q', '--detach')
    await keeper.sync('look')
    expect(headOf(repo.clone)).toBe(before)
    expect(keeper.standing().repositories).toEqual([
      { name: 'app', state: 'behind', behind: 1, need: 'other-branch' },
    ])
    // from there, a switch goes to any branch
    expect(await named(keeper, 'app')).toEqual({ local: ['feature', 'main'], remote: [] })
    expect(await keeper.switchTo('app', 'main')).toEqual({ ok: true })
    expect(git(repo.clone, 'branch', '--show-current')).toBe('main')
  })

  test('work under way holds the fast-forward off, quietly, until it ends', async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, state, count } = keeperOf(root, domains)
    state.held = 'agent-turn'
    await keeper.sync('open')
    expect(headOf(repo.clone)).toBe(before)
    // behind, said as it stands: nothing is asked of the person
    expect(keeper.standing().repositories).toEqual([app({ state: 'behind', behind: 1 })])
    state.held = undefined
    state.clock = 60_000
    await keeper.sync('look')
    expect(count('fetch')).toBe(1)
    expect(headOf(repo.clone)).toBe(pushed)
  })

  test("a file of the person's in the way: kept, said, tried again on a focus, taken once it is gone", async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    write(repo.clone, 'domain/schema.ts', 'mine\n')
    const { keeper, state, count } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(count('merge')).toBe(1)
    expect(headOf(repo.clone)).toBe(before)
    expect(readFileSync(join(repo.clone, 'domain/schema.ts'), 'utf8')).toBe('mine\n')
    expect(keeper.standing().repositories).toEqual([
      app({ state: 'local-changes', behind: 1, need: 'local-changes', resolvable: true }),
    ])
    // each minute's look does not try again what git refused
    state.clock = 60_000
    await keeper.sync('look')
    expect(count('merge')).toBe(1)
    rmSync(join(repo.clone, 'domain/schema.ts'))
    state.clock = 120_000
    await keeper.sync('focus')
    expect(count('merge')).toBe(2)
    expect(headOf(repo.clone)).toBe(pushed)
    expect(keeper.standing().repositories).toEqual([app({ state: 'current' })])
  })

  test('fetches that fail: retried later and later, offline only after long, current again once back', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'remote', 'set-url', 'origin', join(folder(), 'gone.git'))
    const { keeper, state, count } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(count('fetch')).toBe(1)
    expect(keeper.standing().repositories).toEqual([app({ state: 'current' })])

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
    expect(keeper.standing().repositories).toEqual([app({ state: 'current' })])

    state.clock = OFFLINE_AFTER_MS
    await keeper.sync('look')
    expect(count('fetch')).toBe(4)
    expect(keeper.standing().repositories).toEqual([app({ state: 'offline', need: 'offline' })])

    git(repo.clone, 'remote', 'set-url', 'origin', repo.remote)
    state.clock += 60_000
    await keeper.sync('focus')
    expect(count('fetch')).toBe(5)
    expect(keeper.standing().repositories).toEqual([app({ state: 'current' })])
  })

  test('a repository without a remote is never fetched, and says only its branch', async () => {
    const root = folder()
    git(root, 'init', '-q', '-b', 'main')
    commit(root, { 'domain/package.json': '{}\n' })
    const { keeper, count } = keeperOf(root, [domain('solo', join(root, 'domain'))])
    await keeper.sync('open')
    expect(count('fetch')).toBe(0)
    expect(keeper.standing()).toEqual({
      keepUpToDate: true,
      repositories: [{ name: root.split('/').at(-1)!, branch: 'main' }],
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

  test('several repositories: each kept, the worst said; local changes left as they are, by Update too', async () => {
    const root = folder()
    const appRepo = fixture('main', join(root, 'app'))
    const libRepo = fixture('main', join(root, 'lib'))
    const appPushed = push(appRepo, { 'domain/schema.ts': 'theirs\n' })
    const libBefore = headOf(libRepo.clone)
    write(libRepo.clone, 'README.md', 'my edit\n')
    push(libRepo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper } = keeperOf(root, [
      domain('shop', join(appRepo.clone, 'domain')),
      domain('kit', join(libRepo.clone, 'domain')),
    ])
    await keeper.sync('open')
    expect(headOf(appRepo.clone)).toBe(appPushed)
    expect(headOf(libRepo.clone)).toBe(libBefore)
    // a merge, which the agent can make, would bring it current
    expect(keeper.standing().repositories).toEqual([
      app({ state: 'current' }),
      {
        name: 'lib',
        branch: 'main',
        state: 'local-changes',
        behind: 1,
        need: 'local-changes',
        resolvable: true,
      },
    ])
    await keeper.update()
    expect(headOf(libRepo.clone)).toBe(libBefore)
    expect(readFileSync(join(libRepo.clone, 'README.md'), 'utf8')).toBe('my edit\n')
  })

  test('a stop answers at once over a fetch; no fast-forward follows it, and no round starts after', async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const { keeper, state, count, hold } = keeperOf(root, domains)
    const release = hold('fetch')
    const round = keeper.sync('open')
    await until(() => count('fetch') === 1)
    // the fetch is still held: a stop that waited for it would never answer
    expect(await settled(keeper.stop())).toBe(true)
    release()
    await round
    state.clock = FETCH_EVERY_MS
    await keeper.sync('look')
    expect(count('fetch')).toBe(1)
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

describe("switching a repository's branch", () => {
  test('on a clean tree: switched, its moved Domains read again, the new branch said', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'checkout', '-q', '-b', 'feature')
    commit(repo.clone, { 'domain/schema.ts': 'feature\n' })
    git(repo.clone, 'checkout', '-q', 'main')
    const { keeper, events, rereads } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(await named(keeper, 'app')).toEqual({
      current: 'main',
      local: ['feature', 'main'],
      remote: [],
    })
    expect(await keeper.switchTo('app', 'feature')).toEqual({ ok: true })
    expect(git(repo.clone, 'branch', '--show-current')).toBe('feature')
    expect(rereads.at(-1)).toEqual(['shop'])
    expect(events.at(-1)).toEqual({ type: 'repositories', updated: ['shop'] })
    // current against main, which did not move: its own commit said as ahead
    expect(keeper.standing().repositories).toEqual([
      app({ branch: 'feature', state: 'current', ahead: 1 }),
    ])
    // back again; to the branch it is on, nothing runs
    expect(await keeper.switchTo('app', 'main')).toEqual({ ok: true })
    expect(await keeper.switchTo('app', 'main')).toEqual({ ok: true })
    expect(git(repo.clone, 'branch', '--show-current')).toBe('main')
  })

  test('refused, said in a word, before anything runs: work under way, no such branch, a tracked change', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'branch', 'feature')
    const { keeper, state } = keeperOf(root, domains)
    // work under way holds it off, said as what it is
    state.held = 'publish'
    expect((await keeper.branches('app'))?.blocked).toBe('publish')
    expect(await keeper.switchTo('app', 'feature')).toEqual({ ok: false, refusal: 'publish' })
    state.held = undefined
    // a branch that is not there, or an option for one; a repository the Project has not
    expect(await keeper.switchTo('app', 'nowhere')).toEqual({
      ok: false,
      refusal: 'unknown-branch',
    })
    expect(await keeper.switchTo('app', '--force')).toEqual({
      ok: false,
      refusal: 'unknown-branch',
    })
    expect(await keeper.switchTo('lib', 'main')).toEqual({
      ok: false,
      refusal: 'unknown-repository',
    })
    expect(await keeper.branches('lib')).toBeUndefined()
    // a tracked change in the tree
    write(repo.clone, 'README.md', 'my edit\n')
    expect((await keeper.branches('app'))?.blocked).toBe('local-changes')
    expect(await keeper.switchTo('app', 'feature')).toEqual({ ok: false, refusal: 'local-changes' })
    expect(git(repo.clone, 'branch', '--show-current')).toBe('main')
    expect(git(repo.clone, 'diff', '--name-only')).toBe('README.md')
  })

  test('a file of its own that is not tracked does not hold it, unless git refuses', async () => {
    const { root, repo, domains } = project()
    git(repo.clone, 'checkout', '-q', '-b', 'feature')
    commit(repo.clone, { 'notes.md': 'feature\n' })
    git(repo.clone, 'checkout', '-q', 'main')
    write(repo.clone, 'scratch.md', 'mine\n')
    const { keeper } = keeperOf(root, domains)
    expect((await keeper.branches('app'))?.blocked).toBeUndefined()
    expect(await keeper.switchTo('app', 'feature')).toEqual({ ok: true })
    git(repo.clone, 'checkout', '-q', 'main')
    // one the branch would overwrite: git refuses, never forced
    write(repo.clone, 'notes.md', 'mine\n')
    expect(await keeper.switchTo('app', 'feature')).toEqual({ ok: false, refusal: 'refused' })
    expect(git(repo.clone, 'branch', '--show-current')).toBe('main')
    expect(readFileSync(join(repo.clone, 'notes.md'), 'utf8')).toBe('mine\n')
  })

  test("a branch only on the remote: a branch of its own made, tracking the remote's", async () => {
    const { root, repo, domains } = project()
    git(repo.colleague, 'checkout', '-q', '-b', 'topic')
    commit(repo.colleague, { 'domain/schema.ts': 'topic\n' })
    git(repo.colleague, 'push', '-q', 'origin', 'topic')
    const { keeper, rereads } = keeperOf(root, domains)
    await keeper.sync('open')
    expect(await keeper.branches('app')).toEqual({
      current: 'main',
      local: ['main'],
      remote: ['topic'],
    })
    expect(await keeper.switchTo('app', 'topic')).toEqual({ ok: true })
    expect(git(repo.clone, 'branch', '--show-current')).toBe('topic')
    expect(git(repo.clone, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toBe('origin/topic')
    expect(rereads.at(-1)).toEqual(['shop'])
    // now its own: listed once, as a local branch
    expect(await named(keeper, 'app')).toEqual({
      current: 'topic',
      local: ['main', 'topic'],
      remote: [],
    })
  })
})

/** A turn of the agent stood in for: it runs `work` in the repository, then ends saying `said`. */
function agentTurn(work: () => void, said: string) {
  let end!: () => void
  const ended = new Promise<{ finalText: string }>((resolve) => {
    end = () => {
      work()
      resolve({ finalText: said })
    }
  })
  return {
    start: async () => ({ chatId: 'chat-1', ended }),
    end,
  }
}

describe('Resolve with agent', () => {
  /** A Project whose clone has a commit of its own while a colleague pushed one: diverged. */
  async function diverged() {
    const { root, repo, domains } = project()
    const own = commit(repo.clone, { 'notes.md': 'mine\n' })
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    const kept = keeperOf(root, domains)
    await kept.keeper.sync('open')
    return { ...kept, repo, own, pushed }
  }

  test('merged by the agent: read from the repository, its files and checks said, the push left', async () => {
    const { keeper, state, events, rereads, turns, repo, pushed } = await diverged()
    const turn = agentTurn(
      () => git(repo.clone, 'merge', '-q', '--no-edit', 'origin/main'),
      'Merged origin/main into main; no conflicts.\n\nChecks: passed',
    )
    state.turn = turn.start
    expect(await keeper.resolve('app')).toEqual({ ok: true })
    // one turn, told of this repository, its branches and its Domains
    expect(turns).toHaveLength(1)
    expect(turns[0]!.message).toContain('Merge `origin/main` into `main`')
    expect(turns[0]!.message).toContain('`./app/domain`')

    // while it runs: said, and nothing else runs on the repository
    expect(keeper.standing().repositories[0]).toMatchObject({
      state: 'diverged',
      resolution: { status: 'running', chatId: 'chat-1' },
    })
    expect(keeper.standing().repositories[0]!.resolvable).toBeUndefined()
    expect(await keeper.resolve('app')).toEqual({ ok: false, refusal: 'agent-turn' })
    expect(await keeper.switchTo('app', 'main')).toEqual({ ok: false, refusal: 'agent-turn' })
    expect((await keeper.branches('app'))?.blocked).toBe('agent-turn')

    turn.end()
    await until(() => keeper.standing().repositories[0]?.resolution?.status !== 'running')
    expect(git(repo.clone, 'merge-base', '--is-ancestor', pushed, 'HEAD')).toBe('')
    expect(keeper.standing().repositories).toEqual([
      app({
        state: 'current',
        ahead: 2,
        resolution: {
          status: 'resolved',
          chatId: 'chat-1',
          fileCount: 1,
          files: ['domain/schema.ts'],
          checks: 'passed',
          pushed: false,
        },
      }),
    ])
    expect(rereads.at(-1)).toEqual(['shop'])
    expect(events.at(-1)).toEqual({ type: 'repositories', updated: ['shop'] })

    // pushed by the person: said so; once HEAD moves on, the result goes
    git(repo.clone, 'push', '-q', 'origin', 'main')
    await keeper.sync('focus')
    expect(keeper.standing().repositories[0]?.resolution?.pushed).toBe(true)
    commit(repo.clone, { 'later.md': 'later\n' })
    await keeper.sync('focus')
    expect(keeper.standing().repositories[0]?.resolution).toBeUndefined()
  })

  test('a turn refused, one that merges nothing, one that fails: none resolves, and diverged is left as it stands', async () => {
    const { keeper, state, turns, repo, own } = await diverged()
    // the agent's turn refused: said, and nothing kept of it
    state.turn = async () => ({ error: 'The Studio is closing.' })
    expect(await keeper.resolve('app')).toEqual({
      ok: false,
      refusal: 'agent',
      error: 'The Studio is closing.',
    })
    expect(keeper.standing().repositories[0]).toMatchObject({ resolvable: true })
    expect(keeper.standing().repositories[0]?.resolution).toBeUndefined()

    // uncommitted work of the person's: the agent is told to commit it first, or stop
    write(repo.clone, 'README.md', 'my edit\n')
    const turn = agentTurn(() => {}, 'The conflict in notes.md needs you.\n\nChecks: not run')
    state.turn = turn.start
    expect(await keeper.resolve('app')).toEqual({ ok: true })
    expect(turns.at(-1)!.message).toContain('holds uncommitted changes. Commit them first')
    turn.end()
    await until(() => keeper.standing().repositories[0]?.resolution?.status !== 'running')
    expect(headOf(repo.clone)).toBe(own)
    expect(keeper.standing().repositories).toEqual([
      app({
        state: 'diverged',
        behind: 1,
        ahead: 1,
        need: 'diverged',
        resolvable: true,
        resolution: { status: 'unresolved', chatId: 'chat-1' },
      }),
    ])

    // a turn that ends in failure
    state.turn = async () => ({ chatId: 'chat-2', ended: Promise.reject(new Error('crashed')) })
    expect(await keeper.resolve('app')).toEqual({ ok: true })
    await until(() => {
      const resolution = keeper.standing().repositories[0]?.resolution
      return resolution?.chatId === 'chat-2' && resolution.status === 'unresolved'
    })
  })

  test('refused where it cannot run, said in a word, and no turn starts', async () => {
    const { root, repo, domains } = project()
    const { keeper, state, turns } = keeperOf(root, domains)
    await keeper.sync('open')
    // current: nothing to merge
    expect(await keeper.resolve('app')).toEqual({ ok: false, refusal: 'current' })
    // behind on its default branch: a fast-forward does it, not the agent
    state.keep = false
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    state.clock = FETCH_EVERY_MS
    await keeper.sync('look')
    expect(await keeper.resolve('app')).toEqual({ ok: false, refusal: 'current' })
    commit(repo.clone, { 'notes.md': 'mine\n' })
    state.held = 'install'
    expect(await keeper.resolve('app')).toEqual({ ok: false, refusal: 'install' })
    state.held = undefined
    git(repo.clone, 'checkout', '-q', '--detach')
    expect(await keeper.resolve('app')).toEqual({ ok: false, refusal: 'detached' })
    expect(await keeper.resolve('lib')).toEqual({ ok: false, refusal: 'unknown-repository' })
    expect(turns).toEqual([])
  })

  test('its turn holds the fast-forward off until it ends', async () => {
    const { root, repo, domains } = project()
    const before = headOf(repo.clone)
    const { keeper, state, count } = keeperOf(root, domains)
    // a file of the person's in the way: git refuses the fast-forward, which a merge then takes
    write(repo.clone, 'domain/schema.ts', 'mine\n')
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    await keeper.sync('open')
    expect(count('merge')).toBe(1)
    const turn = agentTurn(() => {}, '')
    state.turn = turn.start
    expect(await keeper.resolve('app')).toEqual({ ok: true })
    rmSync(join(repo.clone, 'domain/schema.ts'))
    await keeper.sync('focus')
    expect(count('merge')).toBe(1)
    expect(headOf(repo.clone)).toBe(before)
    turn.end()
    await until(() => keeper.standing().repositories[0]?.resolution?.status !== 'running')
    state.clock = FETCH_EVERY_MS
    await keeper.sync('focus')
    expect(count('merge')).toBe(2)
  })
})
