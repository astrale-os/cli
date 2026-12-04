import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { STUDIO_CACHE_IGNORE } from '../../shared/contracts/repository'
import { changedUnder, commitOf, gitCommitsSince, readGitTree } from './git'
import {
  createRepositoryReader,
  REPOSITORY_FRESH_MS,
  displayPath,
  initRepository,
  parseStatus,
  parseWorktrees,
  readRepository,
} from './repository'

const made: string[] = []
/** A fresh folder outside any repository, through its symlinks as git prints it. */
function folder(): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'studio-repository-')))
  made.push(path)
  return path
}
afterAll(() => {
  for (const path of made) rmSync(path, { recursive: true, force: true })
})

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Studio',
      '-c',
      'user.email=studio@example.dev',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim()

/** A repository on `main` with one commit holding two Domains. */
function repository(): string {
  const root = folder()
  git(root, 'init', '-b', 'main')
  for (const domain of ['billing', 'support']) {
    mkdirSync(join(root, domain))
    writeFileSync(join(root, domain, 'package.json'), `{"name":"${domain}","version":"0.1.0"}\n`)
  }
  git(root, 'add', '.')
  git(root, 'commit', '-m', 'two Domains')
  return root
}

describe('the status git prints', () => {
  test('names the branch, its commit, its upstream and how far apart they are', () => {
    expect(
      parseStatus(
        [
          '# branch.oid 4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e',
          '# branch.head feat/changes',
          '# branch.upstream origin/feat/changes',
          '# branch.ab +3 -1',
          '1 .M N... 100644 100644 100644 aaa bbb billing/package.json',
          '? support/notes.md',
          '',
        ].join('\n'),
      ),
    ).toEqual({
      branch: 'feat/changes',
      head: '4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e',
      upstream: { name: 'origin/feat/changes', ahead: 3, behind: 1 },
      changed: 2,
    })
  })

  test('a detached HEAD has no branch; a repository with no commit, no HEAD', () => {
    expect(parseStatus('# branch.oid (initial)\n# branch.head main\n')).toEqual({
      branch: 'main',
      changed: 0,
    })
    expect(
      parseStatus(
        '# branch.oid 4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e\n# branch.head (detached)\n',
      ),
    ).toEqual({ head: '4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e', changed: 0 })
  })
})

describe('the working trees git lists', () => {
  test('the main one first, this one marked, a bare repository left out', () => {
    const text = [
      'worktree /work/shop',
      'HEAD 4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e',
      'branch refs/heads/main',
      '',
      'worktree /work/shop-agent',
      'HEAD 57eebc50aa11bb22cc33dd44ee55ff6677889900',
      'detached',
      '',
    ].join('\n')
    expect(parseWorktrees(text, '/work/shop-agent')).toEqual([
      {
        path: '/work/shop',
        branch: 'main',
        head: '4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e',
        main: true,
        current: false,
      },
      {
        path: '/work/shop-agent',
        head: '57eebc50aa11bb22cc33dd44ee55ff6677889900',
        main: false,
        current: true,
      },
    ])
    expect(parseWorktrees('worktree /srv/shop.git\nbare\n', '/srv/shop.git')).toEqual([])
  })
})

describe('a folder read', () => {
  test('outside any repository it says so, and can become one', async () => {
    const root = folder()
    expect(await readRepository(root)).toEqual({
      root,
      display: displayPath(root),
      git: null,
      absent: 'not-a-repository',
    })
  })

  test('the top of a repository: its branch, its commit, what differs, its one working tree', async () => {
    const root = repository()
    const head = git(root, 'rev-parse', 'HEAD')
    expect(await readRepository(root)).toEqual({
      root,
      display: displayPath(root),
      git: {
        top: root,
        within: '',
        branch: 'main',
        head,
        changed: 0,
        worktrees: [{ path: root, branch: 'main', head, main: true, current: true }],
      },
    })
    writeFileSync(join(root, 'billing', 'notes.md'), 'draft\n')
    writeFileSync(join(root, 'billing', 'package.json'), '{"name":"billing","version":"0.2.0"}\n')
    expect((await readRepository(root)).git?.changed).toBe(2)
  })

  test('a folder inside a repository counts what differs under it alone', async () => {
    const root = repository()
    writeFileSync(join(root, 'billing', 'notes.md'), 'draft\n')
    const inside = await readRepository(join(root, 'support'))
    expect(inside.git).toMatchObject({ top: root, within: 'support', changed: 0 })
    expect((await readRepository(join(root, 'billing'))).git?.changed).toBe(1)
  })

  test('a linked worktree reads as itself, beside the main working tree', async () => {
    const root = repository()
    const linked = `${folder()}/agent`
    git(root, 'worktree', 'add', '-b', 'agent/task', linked)
    const read = await readRepository(linked)
    expect(read.git).toMatchObject({ top: linked, within: '', branch: 'agent/task' })
    expect(
      read.git?.worktrees.map((tree) => [tree.path, tree.branch, tree.main, tree.current]),
    ).toEqual([
      [root, 'main', true, false],
      [linked, 'agent/task', false, true],
    ])
  })

  test('against its upstream: commits ahead and behind', async () => {
    const origin = repository()
    const root = `${folder()}/clone`
    git(folder(), 'clone', origin, root)
    writeFileSync(join(root, 'billing', 'a.md'), 'a\n')
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'ahead')
    expect((await readRepository(root)).git?.upstream).toEqual({
      name: 'origin/main',
      ahead: 1,
      behind: 0,
    })
  })
})

describe('initializing a repository', () => {
  test('makes the folder one, ignores the Studio’s cache, and commits nothing', async () => {
    const root = folder()
    writeFileSync(join(root, '.gitignore'), 'node_modules')
    const result = await initRepository(root)
    expect(result).toMatchObject({ ok: true, ignored: true })
    if (!result.ok) throw new Error(result.error)
    expect(result.repository.git).toMatchObject({ top: root, within: '' })
    expect(result.repository.git?.head).toBeUndefined()
    // what was there is kept, the line added on a line of its own
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe(
      `node_modules\n${STUDIO_CACHE_IGNORE}\n`,
    )
    expect(git(root, 'status', '--porcelain')).toContain('.gitignore')
  })

  test('writes the line once', async () => {
    const root = folder()
    writeFileSync(join(root, '.gitignore'), `${STUDIO_CACHE_IGNORE}\n`)
    expect(await initRepository(root)).toMatchObject({ ok: true, ignored: false })
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe(`${STUDIO_CACHE_IGNORE}\n`)
  })

  test('is refused where a repository already holds the folder', async () => {
    const root = repository()
    expect(await initRepository(join(root, 'billing'))).toEqual({
      ok: false,
      error: `This folder is already in the repository at ${root}.`,
    })
  })
})

describe('a Domain’s folder against the commit its Publication records', () => {
  test('counts the commits since that touch the folder', async () => {
    const root = repository()
    const published = git(root, 'rev-parse', 'HEAD')
    const billing = join(root, 'billing')
    expect(await gitCommitsSince(billing, published)).toEqual({ commits: 0 })
    writeFileSync(join(billing, 'a.md'), 'a\n')
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'billing changes')
    writeFileSync(join(root, 'support', 'b.md'), 'b\n')
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'support changes')
    expect(await gitCommitsSince(billing, published)).toEqual({ commits: 1 })
    expect(await gitCommitsSince(join(root, 'support'), published)).toEqual({ commits: 1 })
  })

  test('one status reads the whole tree; each folder counts what differs under it', async () => {
    const root = repository()
    const head = git(root, 'rev-parse', 'HEAD')
    expect(await readGitTree(root)).toEqual({ top: root, head, changes: [] })
    writeFileSync(join(root, 'billing', 'c d.md'), 'c\n')
    git(root, 'mv', join('support', 'package.json'), join('support', 'e f.json'))
    // a Domain not committed yet: git names only the untracked folder that holds it
    mkdirSync(join(root, 'ledger', 'schema'), { recursive: true })
    writeFileSync(join(root, 'ledger', 'schema', 'index.ts'), '\n')
    const tree = (await readGitTree(root))!
    expect([...tree.changes].sort()).toEqual([
      ['billing/c d.md'],
      ['ledger/'],
      ['support/e f.json', 'support/package.json'],
    ])
    expect(
      ['billing', 'support', join('ledger', 'schema'), '.'].map((folder) =>
        changedUnder(tree, join(root, folder)),
      ),
    ).toEqual([1, 1, 1, 3])
    expect(commitOf(tree)).toEqual({ commit: head, dirty: true })
  })

  test('a commit HEAD does not descend from, or the repository lacks, is elsewhere', async () => {
    const root = repository()
    git(root, 'checkout', '-b', 'other')
    writeFileSync(join(root, 'billing', 'a.md'), 'a\n')
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'on another line')
    const elsewhere = git(root, 'rev-parse', 'HEAD')
    git(root, 'checkout', 'main')
    expect(await gitCommitsSince(join(root, 'billing'), elsewhere)).toBe('elsewhere')
    expect(await gitCommitsSince(join(root, 'billing'), 'f'.repeat(40))).toBe('elsewhere')
  })

  test('where git answers nothing, there is no tree', async () => {
    expect(await readGitTree(folder())).toBeNull()
  })
})

describe('the repository as the page reads it', () => {
  /** A reader over a folder whose answer the test sets, with each read held until released. */
  function reading() {
    let clock = 0
    let says = 'clean'
    const release: (() => void)[] = []
    const state = { reads: 0, announced: 0 }
    const reader = createRepositoryReader({
      read: async (root) => {
        state.reads += 1
        const answer = { root, display: says, git: null }
        await new Promise<void>((resolve) => release.push(resolve))
        return answer
      },
      announce: () => (state.announced += 1),
      now: () => clock,
    })
    const settle = async () => {
      while (release.length) {
        for (const go of release.splice(0)) go()
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    return {
      reader,
      state,
      settle,
      release,
      later: (ms: number) => (clock += ms),
      write: (text: string) => (says = text),
    }
  }

  test('what was read answers at once; once stale, it is read again behind it and the change announced', async () => {
    const { reader, state, settle, later, write } = reading()
    const first = reader.read('/shop')
    await settle()
    expect((await first).display).toBe('clean')

    write('edited')
    expect((await reader.read('/shop')).display).toBe('clean')
    expect(state.reads).toBe(1)
    later(REPOSITORY_FRESH_MS)
    expect((await reader.read('/shop')).display).toBe('clean')
    await settle()
    expect(state).toEqual({ reads: 2, announced: 1 })
    expect((await reader.read('/shop')).display).toBe('edited')

    // a read that finds nothing new announces nothing
    later(REPOSITORY_FRESH_MS)
    await reader.read('/shop')
    await settle()
    expect(state).toEqual({ reads: 3, announced: 1 })

    // another folder is never answered with what this one said
    const other = reader.read('/desk')
    await settle()
    expect((await other).root).toBe('/desk')
  })

  test('changed files are read again, and a reader waits for that read; a burst costs two reads', async () => {
    const { reader, state, settle, later, write } = reading()
    // nothing is read for a page that never asked
    reader.changed()
    expect(state.reads).toBe(0)
    const first = reader.read('/shop')
    await settle()
    await first

    write('edited')
    reader.changed()
    const once = reader.read('/shop')
    write('edited twice')
    reader.changed()
    reader.changed()
    const twice = reader.read('/shop')
    expect(state.reads).toBe(2)
    await settle()
    // the last read begun after every change
    expect(state.reads).toBe(3)
    expect((await once).display).toBe('edited')
    expect((await twice).display).toBe('edited twice')
    expect((await reader.read('/shop')).display).toBe('edited twice')
    expect(state.announced).toBe(2)

    // once that read has landed, what is held answers again, and is read again once stale
    write('committed')
    later(REPOSITORY_FRESH_MS)
    await reader.read('/shop')
    await settle()
    expect((await reader.read('/shop')).display).toBe('committed')
  })

  test('another folder opened while the one left is read again: its readers never have the old answer', async () => {
    const { reader, state, settle, release } = reading()
    const first = reader.read('/shop')
    await settle()
    await first

    // opening another folder changes files: the folder left is read again, and held there
    reader.changed()
    const [left, opened] = [release.shift()!, reader.read('/desk')]
    await settle()
    expect((await opened).root).toBe('/desk')
    // a reader of the new folder, the old one's read still under way
    expect((await reader.read('/desk')).root).toBe('/desk')

    // that read lands late: it holds nothing, and the new folder answers at once
    left()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect((await reader.read('/desk')).root).toBe('/desk')
    expect(state.reads).toBe(3)
  })
})

describe('a folder as a reader writes it', () => {
  test('their home folder is ~, and nothing else is shortened', () => {
    expect(displayPath('/Users/ann/work/shop', '/Users/ann')).toBe('~/work/shop')
    expect(displayPath('/Users/ann', '/Users/ann')).toBe('~')
    expect(displayPath('/Users/annabel/shop', '/Users/ann')).toBe('/Users/annabel/shop')
    expect(displayPath('/srv/shop', '/Users/ann')).toBe('/srv/shop')
  })
})
