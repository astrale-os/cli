import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { commit, fixture, folder, git, headOf, push, removeFolders, write } from './fixtures'
import {
  changedFiles,
  fastForward,
  fastForwardable,
  fetchRepository,
  holds,
  listBranches,
  lockHeld,
  readRepository,
  switchBranch,
} from './repository'

afterAll(removeFolders)

/** The person's clone, once fetched: where the remote's default branch is now. */
async function fetched(clone: string) {
  expect(await fetchRepository(clone, 'origin')).toBe(true)
  return (await readRepository(clone))!
}

describe('a repository on its default branch', () => {
  test('current: nothing ahead, nothing behind, nothing changed', async () => {
    const { clone } = fixture()
    const read = await readRepository(clone)
    expect(read).toMatchObject({
      top: clone,
      branch: 'main',
      remote: 'origin',
      defaultBranch: 'main',
      ahead: 0,
      behind: 0,
      changed: false,
    })
    expect(read!.head).toBe(headOf(clone))
    expect(fastForwardable(read!)).toBe(false)
  })

  test('behind: a fetch moves only the remote-tracking refs; the fast-forward takes the rest', async () => {
    const repo = fixture()
    const before = headOf(repo.clone)
    const pushed = push(repo, { 'domain/schema.ts': 'export const one = 1\n' })
    const read = await fetched(repo.clone)
    // the fetch touched neither the branch nor a file
    expect(headOf(repo.clone)).toBe(before)
    expect(existsSync(join(repo.clone, 'domain/schema.ts'))).toBe(false)
    expect(read).toMatchObject({ head: before, upstream: pushed, ahead: 0, behind: 1 })
    expect(fastForwardable(read)).toBe(true)

    const moved = await fastForward(read)
    expect(moved).toEqual({ status: 'updated', from: before, to: pushed })
    expect(headOf(repo.clone)).toBe(pushed)
    expect(git(repo.clone, 'branch', '--show-current')).toBe('main')
    expect(readFileSync(join(repo.clone, 'domain/schema.ts'), 'utf8')).toBe(
      'export const one = 1\n',
    )
    expect(await changedFiles(repo.clone, before, pushed)).toEqual(['domain/schema.ts'])
    expect(await readRepository(repo.clone)).toMatchObject({ ahead: 0, behind: 0 })
  })

  test("ahead: the person's own commits are left where they are", async () => {
    const repo = fixture()
    const own = commit(repo.clone, { 'notes.md': 'mine\n' })
    const read = await fetched(repo.clone)
    expect(read).toMatchObject({ ahead: 1, behind: 0 })
    expect(fastForwardable(read)).toBe(false)
    expect(headOf(repo.clone)).toBe(own)
  })

  test('diverged: no fast-forward, nothing merged', async () => {
    const repo = fixture()
    const own = commit(repo.clone, { 'notes.md': 'mine\n' })
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const read = await fetched(repo.clone)
    expect(read).toMatchObject({ ahead: 1, behind: 1 })
    expect(fastForwardable(read)).toBe(false)
    expect(await fastForward(read)).toEqual({ status: 'refused' })
    expect(headOf(repo.clone)).toBe(own)
    expect(existsSync(join(repo.clone, 'domain/schema.ts'))).toBe(false)
  })

  test('a tracked file changed: no fast-forward, the change kept', async () => {
    const repo = fixture()
    const before = headOf(repo.clone)
    write(repo.clone, 'README.md', 'my edit\n')
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const read = await fetched(repo.clone)
    expect(read).toMatchObject({ changed: true, behind: 1 })
    expect(fastForwardable(read)).toBe(false)
    expect(await fastForward(read)).toEqual({ status: 'refused' })
    expect(headOf(repo.clone)).toBe(before)
    expect(readFileSync(join(repo.clone, 'README.md'), 'utf8')).toBe('my edit\n')
  })

  test('a file of its own in the way: git refuses the fast-forward and the file stays', async () => {
    const repo = fixture()
    const before = headOf(repo.clone)
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    // untracked, so no change git counts: it is in the way only of what comes
    write(repo.clone, 'domain/schema.ts', 'mine, never committed\n')
    const read = await fetched(repo.clone)
    expect(read.changed).toBe(false)
    expect(fastForwardable(read)).toBe(true)
    expect(await fastForward(read)).toEqual({ status: 'refused' })
    expect(headOf(repo.clone)).toBe(before)
    expect(readFileSync(join(repo.clone, 'domain/schema.ts'), 'utf8')).toBe(
      'mine, never committed\n',
    )
  })

  test('an untracked file elsewhere does not hold the fast-forward', async () => {
    const repo = fixture()
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    write(repo.clone, 'scratch.txt', 'mine\n')
    const moved = await fastForward(await fetched(repo.clone))
    expect(moved.status).toBe('updated')
    expect(headOf(repo.clone)).toBe(pushed)
    expect(readFileSync(join(repo.clone, 'scratch.txt'), 'utf8')).toBe('mine\n')
  })

  test('a merge under way reads as a change', async () => {
    const repo = fixture()
    writeFileSync(join(repo.clone, '.git', 'MERGE_HEAD'), `${headOf(repo.clone)}\n`)
    expect((await readRepository(repo.clone))!.changed).toBe(true)
  })
})

describe('a repository elsewhere than its default branch', () => {
  test('on another branch: read as such, never fast-forwarded', async () => {
    const repo = fixture()
    git(repo.clone, 'checkout', '-q', '-b', 'feature')
    const before = headOf(repo.clone)
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const read = await fetched(repo.clone)
    expect(read).toMatchObject({ branch: 'feature', defaultBranch: 'main', behind: 1 })
    expect(fastForwardable(read)).toBe(false)
    expect(await fastForward(read)).toEqual({ status: 'refused' })
    expect(headOf(repo.clone)).toBe(before)
    expect(git(repo.clone, 'branch', '--show-current')).toBe('feature')
    // its own main did not move either
    expect(git(repo.clone, 'rev-parse', 'main')).toBe(before)
  })

  test('on a detached HEAD: no branch, never fast-forwarded', async () => {
    const repo = fixture()
    git(repo.clone, 'checkout', '-q', '--detach')
    const before = headOf(repo.clone)
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const read = await fetched(repo.clone)
    expect(read).toMatchObject({ branch: null, behind: 1 })
    expect(fastForwardable(read)).toBe(false)
    expect(await fastForward(read)).toEqual({ status: 'refused' })
    expect(headOf(repo.clone)).toBe(before)
    expect(git(repo.clone, 'branch', '--show-current')).toBe('')
  })

  test('a remote whose default branch is not main: its own is followed', async () => {
    const repo = fixture('trunk')
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    const read = await fetched(repo.clone)
    expect(read).toMatchObject({ branch: 'trunk', defaultBranch: 'trunk', behind: 1 })
    expect((await fastForward(read)).status).toBe('updated')
    expect(headOf(repo.clone)).toBe(pushed)
  })
})

describe('a repository the Studio cannot keep current', () => {
  test('no remote: nothing to fetch, nothing to take', async () => {
    const root = folder()
    git(root, 'init', '-q', '-b', 'main')
    commit(root, { 'README.md': 'alone\n' })
    expect(await readRepository(root)).toMatchObject({
      branch: 'main',
      remote: null,
      defaultBranch: null,
      upstream: null,
      behind: 0,
    })
  })

  test('before its first commit', async () => {
    const root = folder()
    git(root, 'init', '-q', '-b', 'main')
    expect(await readRepository(root)).toMatchObject({ head: null, branch: 'main', behind: 0 })
  })

  test('no repository at all', async () => {
    expect(await readRepository(folder())).toBeNull()
  })

  test('a fetch that fails says so, and changes nothing', async () => {
    const repo = fixture()
    const before = headOf(repo.clone)
    git(repo.clone, 'remote', 'set-url', 'origin', join(folder(), 'gone.git'))
    expect(await fetchRepository(repo.clone, 'origin')).toBe(false)
    expect(await readRepository(repo.clone)).toMatchObject({ head: before, behind: 0 })
  })

  test('a fetch that would ask for a password fails instead', async () => {
    const repo = fixture()
    // nothing listens on port 9: the fetch fails, and nothing waits on a prompt
    git(repo.clone, 'remote', 'set-url', 'origin', 'http://127.0.0.1:9/remote.git')
    const started = performance.now()
    expect(await fetchRepository(repo.clone, 'origin')).toBe(false)
    expect(performance.now() - started).toBeLessThan(15_000)
  })

  test('while another git holds the lock: no git runs, nothing moves', async () => {
    const repo = fixture()
    const before = headOf(repo.clone)
    push(repo, { 'domain/schema.ts': 'theirs\n' })
    const read = await fetched(repo.clone)
    const lock = join(repo.clone, '.git', 'index.lock')
    writeFileSync(lock, '')
    try {
      expect(lockHeld(repo.clone)).toBe(true)
      expect(await readRepository(repo.clone)).toBeNull()
      expect(await fetchRepository(repo.clone, 'origin')).toBe(false)
      expect(await fastForward(read)).toEqual({ status: 'refused' })
      expect(await changedFiles(repo.clone, before, read.upstream!)).toBeNull()
      expect(headOf(repo.clone)).toBe(before)
    } finally {
      rmSync(lock)
    }
    expect(lockHeld(repo.clone)).toBe(false)
  })

  test("a linked worktree's lock, and the one its repository shares, both hold it", async () => {
    const repo = fixture()
    const linked = join(folder(), 'linked')
    git(repo.clone, 'worktree', 'add', '-q', '--detach', linked)
    expect(lockHeld(linked)).toBe(false)
    const shared = join(repo.clone, '.git', 'index.lock')
    writeFileSync(shared, '')
    try {
      expect(lockHeld(linked)).toBe(true)
    } finally {
      rmSync(shared)
    }
    expect(await readRepository(linked)).toMatchObject({ branch: null, remote: 'origin' })
  })
})

describe("a repository's branches", () => {
  /** A commit dated `seconds` past an hour to come, after any made now: listings order by it. */
  const dated = (root: string, seconds: number, files: Record<string, string>) => {
    const date = `2099-01-01T10:00:${String(seconds).padStart(2, '0')}Z`
    const prior = { author: process.env.GIT_AUTHOR_DATE, committer: process.env.GIT_COMMITTER_DATE }
    process.env.GIT_AUTHOR_DATE = date
    process.env.GIT_COMMITTER_DATE = date
    try {
      return commit(root, files)
    } finally {
      if (prior.author === undefined) delete process.env.GIT_AUTHOR_DATE
      else process.env.GIT_AUTHOR_DATE = prior.author
      if (prior.committer === undefined) delete process.env.GIT_COMMITTER_DATE
      else process.env.GIT_COMMITTER_DATE = prior.committer
    }
  }

  test("its own, the latest committed first, then its remote's it has none of", async () => {
    const repo = fixture()
    git(repo.colleague, 'checkout', '-q', '-b', 'topic')
    dated(repo.colleague, 30, { 'topic.md': 'topic\n' })
    git(repo.colleague, 'push', '-q', 'origin', 'topic')
    git(repo.colleague, 'checkout', '-q', '-b', 'older', 'main')
    dated(repo.colleague, 10, { 'older.md': 'older\n' })
    git(repo.colleague, 'push', '-q', 'origin', 'older')
    await fetched(repo.clone)
    git(repo.clone, 'checkout', '-q', '-b', 'feature')
    dated(repo.clone, 20, { 'feature.md': 'feature\n' })
    // one of the remote's it made its own: listed once, as its own
    git(repo.clone, 'branch', '-q', '--track', 'older', 'origin/older')
    expect(await listBranches(repo.clone, 'origin')).toEqual({
      local: ['feature', 'older', 'main'],
      remote: ['topic'],
    })
    // no remote: its own alone
    expect(await listBranches(repo.clone, null)).toEqual({
      local: ['feature', 'older', 'main'],
      remote: [],
    })
  })

  test('a switch while another git holds the lock: nothing runs', async () => {
    const repo = fixture()
    git(repo.clone, 'branch', 'feature')
    const lock = join(repo.clone, '.git', 'index.lock')
    writeFileSync(lock, '')
    try {
      expect(await switchBranch(repo.clone, 'feature')).toEqual({ status: 'refused', why: 'busy' })
    } finally {
      rmSync(lock)
    }
    expect(git(repo.clone, 'branch', '--show-current')).toBe('main')
  })

  test('a switch in the middle of a merge: its changes, never set aside', async () => {
    const repo = fixture()
    git(repo.clone, 'branch', 'feature')
    commit(repo.clone, { 'README.md': 'mine\n' })
    push(repo, { 'README.md': 'theirs\n' })
    await fetched(repo.clone)
    expect(() => git(repo.clone, 'merge', '-q', 'origin/main')).toThrow()
    expect(await switchBranch(repo.clone, 'feature')).toEqual({
      status: 'refused',
      why: 'local-changes',
    })
    expect(existsSync(join(repo.clone, '.git', 'MERGE_HEAD'))).toBe(true)
  })

  test('whether a commit is in its history', async () => {
    const repo = fixture()
    const first = headOf(repo.clone)
    const pushed = push(repo, { 'domain/schema.ts': 'theirs\n' })
    await fetched(repo.clone)
    expect(await holds(repo.clone, first)).toBe(true)
    expect(await holds(repo.clone, pushed)).toBe(false)
    git(repo.clone, 'merge', '-q', '--ff-only', 'origin/main')
    expect(await holds(repo.clone, pushed)).toBe(true)
  })

  test("the commits its branch's own remote branch has not: none when it tracks none", async () => {
    const repo = fixture()
    expect(await readRepository(repo.clone)).toMatchObject({ unpushed: 0 })
    commit(repo.clone, { 'notes.md': 'mine\n' })
    commit(repo.clone, { 'more.md': 'more\n' })
    expect(await readRepository(repo.clone)).toMatchObject({ unpushed: 2 })
    git(repo.clone, 'checkout', '-q', '-b', 'local-only')
    expect(await readRepository(repo.clone)).toMatchObject({ unpushed: null })
  })
})
