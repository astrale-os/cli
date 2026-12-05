import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { commit, fixture, folder, git, headOf, push, removeFolders, write } from './fixtures'
import {
  changedFiles,
  fastForward,
  fastForwardable,
  fetchRepository,
  lockHeld,
  readRepository,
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
