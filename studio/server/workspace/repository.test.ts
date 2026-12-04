import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { displayPath } from './folders'
import { commitOf, readGitTree } from './git'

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
  /** A git that prints `lines` for any command. */
  const printing = (lines: string[]) => async () => ({
    exitCode: 0,
    stdout: lines.join('\0'),
    stderr: '',
    timedOut: false,
  })

  test('names the commit, and every change from it', async () => {
    const tree = await readGitTree(
      '/shop',
      printing([
        '# branch.oid 4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e',
        '# branch.head feat/changes',
        '# branch.upstream origin/feat/changes',
        '# branch.ab +3 -1',
        '1 .M N... 100644 100644 100644 aaa bbb billing/package.json',
        '? support/notes.md',
        '',
      ]),
    )
    expect(tree).toEqual({
      top: '/shop',
      head: '4a6fc0152b8f6f0f4b7f9a1f0c5d2e3a4b5c6d7e',
      changes: [['billing/package.json'], ['support/notes.md']],
    })
  })

  test('a repository with no commit has no HEAD', async () => {
    const tree = await readGitTree(
      '/shop',
      printing(['# branch.oid (initial)', '# branch.head main', '']),
    )
    expect(tree).toEqual({ top: '/shop', head: null, changes: [] })
  })
})

describe('a working tree, read with one git status', () => {
  test('every change from HEAD, tracked or untracked, makes it dirty', async () => {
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
    expect(commitOf(tree)).toEqual({ commit: head, dirty: true })
  })

  test('a commit that is not SHA-1 is no HEAD a deploy can record', async () => {
    const sha256 = 'a'.repeat(64)
    const status = `# branch.oid ${sha256}\0# branch.head main\0`
    const run = async () => ({ exitCode: 0, stdout: status, stderr: '', timedOut: false })
    const tree = (await readGitTree('/shop', run))!
    expect(tree).toEqual({ top: '/shop', head: null, changes: [] })
    expect(commitOf(tree)).toBeNull()
  })

  test('where git answers nothing, there is no tree', async () => {
    expect(await readGitTree(folder())).toBeNull()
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
