import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  ensureGitRemoteHelper,
  ensureHelperBesideExecutable,
  gitRemoteHelperScript,
} from '../install'

test('install.sh writes the very script the CLI writes beside an installed astrale', () => {
  const installer = readFileSync(join(import.meta.dir, '../../../install.sh'), 'utf8')
  const heredoc = /<<'HELPER'\n([\s\S]*?)HELPER\n/u.exec(installer)?.[1]
  expect(heredoc).toBe(gitRemoteHelperScript())
})

test('ensureGitRemoteHelper writes git-remote-astrale next to an installed astrale', async () => {
  const root = mkdtempSync(join(tmpdir(), 'astrale-helper-'))
  try {
    const installed = await ensureGitRemoteHelper(
      join(root, 'state'),
      join(root, 'bin', 'astrale'),
      {
        PATH: join(root, 'bin'),
      },
    )
    expect(installed).toEqual({ directory: join(root, 'bin'), onPath: true })
    const helper = join(root, 'bin', 'git-remote-astrale')
    expect(readFileSync(helper, 'utf8')).toBe(gitRemoteHelperScript())
    expect(statSync(helper).mode & 0o111).toBe(0o111)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a CLI run from source gets a helper naming its runtime and entry, off PATH', async () => {
  const root = mkdtempSync(join(tmpdir(), 'astrale-helper-'))
  try {
    const installed = await ensureGitRemoteHelper(join(root, 'state'), '/usr/bin/bun', {
      PATH: '/usr/bin',
    })
    expect(installed).toEqual({ directory: join(root, 'state'), onPath: false })
    expect(readFileSync(join(root, 'state', 'git-remote-astrale'), 'utf8')).toContain(
      "exec '/usr/bin/bun' ",
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a standalone astrale writes its missing helper once, and never beside a runtime', async () => {
  const root = mkdtempSync(join(tmpdir(), 'astrale-beside-'))
  try {
    mkdirSync(join(root, 'bin'))
    writeFileSync(join(root, 'bin', 'astrale'), '')
    expect(await ensureHelperBesideExecutable(join(root, 'bin', 'astrale'))).toBe(true)
    expect(readFileSync(join(root, 'bin', 'git-remote-astrale'), 'utf8')).toBe(
      gitRemoteHelperScript(),
    )
    expect(await ensureHelperBesideExecutable(join(root, 'bin', 'astrale'))).toBe(false)
    expect(await ensureHelperBesideExecutable(join(root, 'bin', 'bun'))).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a CLI carried in an application bundle never writes into it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'astrale-bundle-'))
  try {
    const macos = join(root, 'Astrale.app', 'Contents', 'MacOS')
    mkdirSync(macos, { recursive: true })
    const astrale = join(macos, 'astrale')
    writeFileSync(astrale, '')
    expect(await ensureHelperBesideExecutable(astrale)).toBe(false)
    const installed = await ensureGitRemoteHelper(join(root, 'state'), astrale, { PATH: macos })
    expect(installed).toEqual({ directory: join(root, 'state'), onPath: false })
    expect(existsSync(join(macos, 'git-remote-astrale'))).toBe(false)
    expect(readFileSync(join(root, 'state', 'git-remote-astrale'), 'utf8')).toContain(
      `exec '${astrale}' `,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
