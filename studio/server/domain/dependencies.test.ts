import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  clearInstallFailure,
  decodeLockfile,
  dependencyState,
  readableDependencies,
  recordInstallFailure,
} from './dependencies'

const roots: string[] = []

afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

function folder(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-deps-')))
  roots.push(root)
  return root
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** pnpm 11+ writes its environment as a document of its own, before the project's lockfile. */
const ENVIRONMENT = `---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: 12.1.0
        version: 12.1.0

packages: {}

snapshots: {}

---
`

/** A lockfile pinning the SDK at `sdk` (which depends on `zod@4.0.0`) for `importer`. */
function lockfile(importer: string, sdk: string, environment = true): string {
  return `${environment ? ENVIRONMENT : ''}lockfileVersion: '9.0'

importers:

  ${importer}:
    dependencies:
      '@astrale-os/sdk':
        specifier: ${sdk}
        version: ${sdk}(zod@4.0.0)
    devDependencies:
      typescript:
        specifier: 6.0.3
        version: 6.0.3

packages: {}

snapshots:

  '@astrale-os/sdk@${sdk}(zod@4.0.0)':
    dependencies:
      zod: 4.0.0

  typescript@6.0.3: {}

  zod@4.0.0: {}
`
}

function install(domain: string, name: string, version: string): void {
  write(join(domain, 'node_modules', name, 'package.json'), JSON.stringify({ name, version }))
}

test('a Domain installed as its own lockfile pins it is ok', () => {
  const domain = folder()
  write(join(domain, 'pnpm-lock.yaml'), lockfile('.', '0.6.0-beta.76'))
  install(domain, '@astrale-os/sdk', '0.6.0-beta.76')
  install(domain, 'typescript', '6.0.3')
  write(join(domain, 'node_modules/.pnpm/lock.yaml'), lockfile('.', '0.6.0-beta.76', false))

  const state = dependencyState(domain)
  expect(state).toEqual({
    status: 'ok',
    installRoot: domain,
    lockfile: join(domain, 'pnpm-lock.yaml'),
    command: { cwd: domain, argv: ['pnpm', 'install', '--frozen-lockfile'] },
  })
  expect(readableDependencies(domain, state)?.domainRoot).toBe(domain)
})

test('a Domain with nothing installed is missing, and cannot be read', () => {
  const domain = folder()
  write(join(domain, 'pnpm-lock.yaml'), lockfile('.', '0.6.0-beta.76'))

  const state = dependencyState(domain)
  expect(state.status).toBe('missing')
  expect(readableDependencies(domain, state)).toBeNull()
})

test('an install older than the lockfile is stale, naming each direct dependency that differs', () => {
  const domain = folder()
  write(join(domain, 'pnpm-lock.yaml'), lockfile('.', '0.6.0-beta.76'))
  install(domain, '@astrale-os/sdk', '0.6.0-beta.18')
  install(domain, 'typescript', '6.0.3')
  write(join(domain, 'node_modules/.pnpm/lock.yaml'), lockfile('.', '0.6.0-beta.18', false))

  const state = dependencyState(domain)
  expect(state.status).toBe('stale')
  if (state.status !== 'stale') return
  expect(state.differences).toEqual([
    { name: '@astrale-os/sdk', locked: '0.6.0-beta.76', installed: '0.6.0-beta.18' },
  ])
  // the SDK's own snapshot is the one package below the importer pnpm did not install as pinned
  expect(state.transitive).toBe(1)
  expect(readableDependencies(domain, state)).toBeNull()
})

test('a package missing from an otherwise installed Domain makes it stale, not missing', () => {
  const domain = folder()
  write(join(domain, 'pnpm-lock.yaml'), lockfile('.', '0.6.0-beta.76'))
  install(domain, '@astrale-os/sdk', '0.6.0-beta.76')

  const state = dependencyState(domain)
  expect(state.status).toBe('stale')
  if (state.status === 'stale') {
    expect(state.differences).toEqual([{ name: 'typescript', locked: '6.0.3', installed: null }])
  }
})

test('below matching direct dependencies, a package pnpm did not install makes the Domain stale', () => {
  const domain = folder()
  write(join(domain, 'pnpm-lock.yaml'), lockfile('.', '0.6.0-beta.76'))
  install(domain, '@astrale-os/sdk', '0.6.0-beta.76')
  install(domain, 'typescript', '6.0.3')
  // what pnpm last installed lacks zod
  write(
    join(domain, 'node_modules/.pnpm/lock.yaml'),
    lockfile('.', '0.6.0-beta.76', false).replace('\n  zod@4.0.0: {}\n', '\n'),
  )

  const state = dependencyState(domain)
  expect(state.status).toBe('stale')
  if (state.status === 'stale') {
    expect(state.differences).toEqual([])
    expect(state.transitive).toBe(1)
  }
})

test('a workspace member is installed from the workspace lockfile that lists it', () => {
  const workspace = folder()
  const domain = join(workspace, 'domains', 'notes')
  write(join(workspace, 'pnpm-workspace.yaml'), 'packages:\n  - domains/*\n')
  write(join(workspace, 'pnpm-lock.yaml'), lockfile('domains/notes', '0.6.0-beta.76'))
  write(join(domain, 'package.json'), '{}')

  const state = dependencyState(domain)
  expect(state.status).toBe('missing')
  expect(state.installRoot).toBe(workspace)
  expect(state.command).toEqual({
    cwd: workspace,
    argv: ['pnpm', 'install', '--frozen-lockfile'],
  })
})

test('a Domain with its own lockfile inside a workspace is installed from where its SDK comes', () => {
  const workspace = folder()
  const domain = join(workspace, 'issues')
  write(join(workspace, 'pnpm-lock.yaml'), lockfile('issues', '0.6.0-beta.76'))
  write(join(domain, 'pnpm-lock.yaml'), lockfile('.', '0.6.0-beta.76'))
  // nothing installed: pnpm, run from the Domain, uses its own lockfile
  expect(dependencyState(domain).installRoot).toBe(domain)

  // installed by the workspace: the SDK links into the workspace's store
  const stored = join(workspace, 'node_modules/.pnpm/@astrale-os+sdk@0.6.0-beta.76/node_modules')
  install(stored, '@astrale-os/sdk', '0.6.0-beta.76')
  mkdirSync(join(domain, 'node_modules/@astrale-os'), { recursive: true })
  symlinkSync(
    join(stored, 'node_modules/@astrale-os/sdk'),
    join(domain, 'node_modules/@astrale-os/sdk'),
  )
  install(domain, 'typescript', '6.0.3')
  const state = dependencyState(domain)
  expect(state.installRoot).toBe(workspace)
  expect(state.status).toBe('ok')
})

test('a Domain no lockfile pins is never installed by Studio, and is read when its SDK is there', () => {
  const workspace = folder()
  const domain = join(workspace, 'notes')
  write(join(workspace, 'pnpm-workspace.yaml'), 'packages:\n  - notes\n')
  write(join(domain, 'package.json'), '{}')

  const bare = dependencyState(domain)
  expect(bare).toEqual({
    status: 'no-lockfile',
    installRoot: workspace,
    command: { cwd: workspace, argv: ['pnpm', 'install'] },
    installed: false,
  })
  expect(readableDependencies(domain, bare)).toBeNull()

  install(domain, '@astrale-os/sdk', '0.6.0-beta.76')
  const installed = dependencyState(domain)
  expect(installed.status === 'no-lockfile' && installed.installed).toBe(true)
  expect(readableDependencies(domain, installed)).not.toBeNull()
})

test('a failed install stands over the Domain until the next one starts', () => {
  const domain = folder()
  write(join(domain, 'pnpm-lock.yaml'), lockfile('.', '0.6.0-beta.76'))
  const failure = {
    message: 'pnpm install failed',
    output: 'ERR_PNPM_FETCH_404',
    exitCode: 1,
    timedOut: false,
    at: '2026-12-02T00:00:00.000Z',
  }
  recordInstallFailure(domain, failure)
  const state = dependencyState(domain)
  expect(state.status).toBe('install-failed')
  if (state.status === 'install-failed') {
    expect(state.cause).toBe('missing')
    expect(state.failure).toEqual(failure)
  }
  clearInstallFailure(domain)
  expect(dependencyState(domain).status).toBe('missing')
})

test('the lockfile read is the last document of a pnpm 11+ stream', () => {
  const decoded = decodeLockfile(lockfile('.', '0.6.0-beta.76'))
  expect(decoded?.importers.get('.')?.dependencies).toEqual({
    '@astrale-os/sdk': '0.6.0-beta.76(zod@4.0.0)',
  })
  expect(decodeLockfile('not: [valid')).toBeNull()
})
