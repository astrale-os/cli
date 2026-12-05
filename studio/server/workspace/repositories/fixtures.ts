/**
 * Real git repositories for the tests of this folder, in fresh temporary folders: a remote, the
 * person's clone of it, and a colleague's clone that pushes to it. Test support only.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const made: string[] = []

/** A fresh folder outside any repository, through its symlinks as git prints it. */
export function folder(): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'studio-keeper-')))
  made.push(path)
  return path
}

/** Remove every folder `folder` made: each is a temporary one of its own. */
export function removeFolders(): void {
  for (const path of made.splice(0))
    if (path.startsWith(realpathSync(tmpdir())) && path.includes('studio-keeper-'))
      rmSync(path, { recursive: true, force: true })
}

/** git in `cwd`, as a person runs it: with a name, unsigned, never asking. */
export const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Studio',
      '-c',
      'user.email=studio@example.dev',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    },
  ).trim()

/** Write `content` at `path` below `root`, its folders made. */
export function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

/** Commit `files` in `root`, every change staged. */
export function commit(root: string, files: Record<string, string>, message = 'change'): string {
  for (const [path, content] of Object.entries(files)) write(root, path, content)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', message)
  return git(root, 'rev-parse', 'HEAD')
}

export interface Fixture {
  /** the bare remote */
  readonly remote: string
  /** the person's clone: the repository the Studio keeps current */
  readonly clone: string
  /** a colleague's clone: what they push moves the remote's default branch */
  readonly colleague: string
}

/**
 * A remote on `branch` with one commit holding a Domain at `domain/`, and two clones of it. Each
 * clone knows the remote's default branch (`origin/HEAD`), as a clone does.
 */
export function fixture(branch = 'main', within?: string): Fixture {
  const base = folder()
  const seed = join(base, 'seed')
  mkdirSync(seed)
  git(seed, 'init', '-q', '-b', branch)
  commit(seed, { 'domain/package.json': '{"name":"domain"}\n', 'README.md': 'one\n' }, 'first')
  const remote = join(base, 'remote.git')
  git(base, 'clone', '-q', '--bare', seed, remote)
  const clone = within ?? join(base, 'clone')
  git(dirname(clone), 'clone', '-q', remote, clone)
  const colleague = join(base, 'colleague')
  git(base, 'clone', '-q', remote, colleague)
  return { remote, clone, colleague }
}

/** The colleague commits `files` and pushes them: the remote's default branch moves. */
export function push(fixture: Fixture, files: Record<string, string>): string {
  const sha = commit(fixture.colleague, files, 'colleague')
  git(fixture.colleague, 'push', '-q', 'origin', 'HEAD')
  return sha
}

export const headOf = (root: string): string => git(root, 'rev-parse', 'HEAD')
