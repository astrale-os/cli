import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { CapturedProcess, ChildRunner } from '../process'

import { commitOf, developerTools, readGitTree } from './git'
import { commit, folder, git, removeFolders, write } from './repositories/fixtures'

afterAll(removeFolders)

describe('a working tree, read with one git status', () => {
  test('every change from HEAD, tracked or untracked, makes it dirty', async () => {
    // where git answers nothing, there is no tree
    const root = folder()
    expect(await readGitTree(root)).toBeNull()
    git(root, 'init', '-q', '-b', 'main')
    const head = commit(root, {
      'billing/package.json': '{"name":"billing","version":"0.1.0"}\n',
      'support/package.json': '{"name":"support","version":"0.1.0"}\n',
    })
    expect(await readGitTree(root)).toEqual({ top: root, head, changes: [] })
    write(root, 'billing/package.json', '{"name":"billing","version":"0.2.0"}\n')
    write(root, 'billing/c d.md', 'c\n')
    git(root, 'mv', join('support', 'package.json'), join('support', 'e f.json'))
    // a Domain not committed yet: git names only the untracked folder that holds it
    mkdirSync(join(root, 'ledger', 'schema'), { recursive: true })
    writeFileSync(join(root, 'ledger', 'schema', 'index.ts'), '\n')
    const tree = (await readGitTree(root))!
    expect([...tree.changes].sort()).toEqual([
      ['billing/c d.md'],
      ['billing/package.json'],
      ['ledger/'],
      ['support/e f.json', 'support/package.json'],
    ])
    expect(commitOf(tree)).toEqual({ commit: head, dirty: true })
  })

  test('a commit that is not SHA-1, or none yet, is no HEAD a deploy can record', async () => {
    for (const oid of ['a'.repeat(64), '(initial)']) {
      const status = `# branch.oid ${oid}\0# branch.head main\0`
      const run = async () => ({ exitCode: 0, stdout: status, stderr: '', timedOut: false })
      const tree = (await readGitTree('/shop', run))!
      expect(tree).toEqual({ top: '/shop', head: null, changes: [] })
      expect(commitOf(tree)).toBeNull()
    }
  })
})

describe('a Mac whose git is only Apple’s installer offer', () => {
  /** A runner that answers `xcode-select -p` as told, and records what it was asked to run. */
  function xcodeSelect(answer: Partial<CapturedProcess>) {
    const asked: string[][] = []
    const run: ChildRunner = async (command) => {
      asked.push([...command])
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, ...answer }
    }
    return { run, asked }
  }
  const mac = (path: string, present: string[]) => ({
    platform: 'darwin',
    path,
    exists: (file: string) => present.includes(file),
  })

  test('without the Command Line Tools or Xcode, it has no git', async () => {
    const { run, asked } = xcodeSelect({
      exitCode: 2,
      stderr: 'unable to get active developer directory',
    })
    expect(await developerTools(mac('/usr/bin:/bin', ['/usr/bin/git']), run)).toBe(false)
    expect(asked).toEqual([['/usr/bin/xcode-select', '-p']])
  })

  test('with them, Apple’s git answers', async () => {
    const { run } = xcodeSelect({ stdout: '/Library/Developer/CommandLineTools\n' })
    const present = ['/usr/bin/git', '/Library/Developer/CommandLineTools/usr/bin/git']
    expect(await developerTools(mac('/usr/bin:/bin', present), run)).toBe(true)
  })

  test('another git, first on the path, or another system, is never asked about', async () => {
    const { run, asked } = xcodeSelect({ exitCode: 2 })
    const present = ['/opt/homebrew/bin/git', '/usr/bin/git']
    expect(await developerTools(mac('/opt/homebrew/bin:/usr/bin', present), run)).toBeNull()
    expect(
      await developerTools({ ...mac('/usr/bin', ['/usr/bin/git']), platform: 'linux' }, run),
    ).toBeNull()
    expect(asked).toEqual([])
  })
})
