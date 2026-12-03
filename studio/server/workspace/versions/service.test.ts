import { afterEach, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { KERNEL_ORIGIN } from '../../../shared/contracts/workspace'
import { createVersions } from './service'
import {
  admittedBundle,
  disposeProjects,
  fakeContext,
  listed,
  project,
  publication,
  revision,
  unanswered,
} from './test-fixtures'

afterEach(disposeProjects)

const ISSUES = 'issues.astrale.ai'
const LOCAL = revision('issues-local')
const SHELL_BUILT = revision('shell-built')

function setup() {
  const issues = project({
    id: 'issues',
    version: '0.8.8',
    environments:
      '{ development: { deployment: cloudflare() }, production: { deployment: cloudflare() } }',
  })
  const admin = project({ id: 'admin', version: '0.1.0-beta.63' })
  const unread = project({ id: 'unread' })
  const fake = fakeContext({
    domains: [issues, admin, unread],
    bundles: {
      issues: admittedBundle('issues', ISSUES, LOCAL),
      admin: admittedBundle('admin', 'admin.astrale.ai', revision('admin'), {
        issues: { origin: ISSUES, revision: LOCAL },
        shell: { origin: 'shell.astrale.ai', revision: SHELL_BUILT },
      }),
      unread: {
        ...admittedBundle('unread', 'unread.test', revision('x')),
        schemaMode: 'canonical-preview',
      },
    },
    registry: {
      index: (origin) => {
        if (origin === ISSUES) {
          return listed(ISSUES, [
            publication('0.9.1', revision('0.9.1')),
            publication('0.9.0', revision('0.9.0')),
            publication('0.8.9', revision('0.8.9')),
          ])
        }
        if (origin === 'admin.astrale.ai') return listed(origin, [])
        return unanswered(
          'not-found',
          `No Domain ${origin} is readable by this caller.`,
          'REGISTRY_DOMAIN_NOT_FOUND',
        )
      },
    },
  })
  return { issues, admin, unread, versions: createVersions(fake.context), recorded: fake.recorded }
}

test('local facts are read from disk alone', async () => {
  const { versions, recorded } = setup()
  const locals = await versions.locals()
  expect(
    locals.map((local) => [local.domainId, local.origin, local.declared, local.revision]),
  ).toEqual([
    ['issues', ISSUES, '0.8.8', LOCAL],
    ['admin', 'admin.astrale.ai', '0.1.0-beta.63', revision('admin')],
    ['unread', 'unread.test', '1.0.0', null],
  ])
  expect(locals[0]).toMatchObject({
    packageName: '@test/issues',
    git: null,
    environments: {
      declared: true,
      complete: true,
      environments: [
        {
          name: 'development',
          adapter: { module: '@astrale-os/adapter-cloudflare', export: 'cloudflare' },
        },
        {
          name: 'production',
          adapter: { module: '@astrale-os/adapter-cloudflare', export: 'cloudflare' },
        },
      ],
    },
  })
  expect(locals[1]?.environments).toEqual({ declared: false, environments: [], complete: true })
  expect(locals[1]?.dependencies.map((dependency) => dependency.alias)).toEqual(['issues', 'shell'])
  expect(locals[2]?.revisionError).toBe(
    "The Domain's installed SDK does not admit its current Schema.",
  )
  expect(recorded.registry).toEqual([])
})

test('a standing names the latest Publication and how the sources relate to it', async () => {
  const { versions, issues, admin, unread, recorded } = setup()
  expect(await versions.standing(issues)).toMatchObject({
    local: { domainId: 'issues', declared: '0.8.8' },
    index: { status: 'ok' },
    latest: { version: '0.9.1' },
    relation: { kind: 'behind', latest: '0.9.1' },
    carriedBy: [],
  })
  expect(await versions.standing(admin)).toMatchObject({
    relation: { kind: 'never-published', registered: true },
    carriedBy: [],
  })
  const standing = await versions.standing(unread)
  expect(standing).toMatchObject({
    index: { status: 'not-found' },
    relation: { kind: 'never-published', registered: false },
  })
  expect(standing.latest).toBeUndefined()
  expect(recorded.registry).toHaveLength(3)
})

test('a Project read cold is one registry question and starts no command; read warm, it asks nothing', async () => {
  const { versions, issues, admin, unread, recorded } = setup()
  // as the Project level asks: every Domain's standing and dependencies at once
  const open = () =>
    Promise.all(
      [issues, admin, unread].flatMap((handle) => [
        versions.standing(handle),
        versions.dependencies(handle),
      ]),
    )
  await open()
  expect(recorded.registry).toHaveLength(1)
  const [question] = recorded.registry
  expect(question && 'indexes' in question && [...question.indexes].sort()).toEqual([
    'admin.astrale.ai',
    ISSUES,
    'shell.astrale.ai',
    'unread.test',
  ])
  expect(recorded.run).toEqual([])
  await open()
  expect(recorded.registry).toHaveLength(1)
  expect(recorded.run).toEqual([])
})

test('each dependency names its built-against revision, its workspace copy and its carriers', async () => {
  const { versions, admin, unread } = setup()
  const dependencies = await versions.dependencies(admin)
  expect(dependencies).toMatchObject({
    domainId: 'admin',
    origin: 'admin.astrale.ai',
    revision: revision('admin'),
  })
  expect(dependencies.dependencies).toEqual([
    {
      alias: 'issues',
      origin: ISSUES,
      builtAgainst: LOCAL,
      local: { domainId: 'issues', revision: LOCAL, atBuiltAgainst: true },
      index: expect.objectContaining({ status: 'ok' }),
      carriedBy: [],
    },
    {
      alias: 'shell',
      origin: 'shell.astrale.ai',
      builtAgainst: SHELL_BUILT,
      local: null,
      index: expect.objectContaining({ status: 'not-found', code: 'REGISTRY_DOMAIN_NOT_FOUND' }),
      carriedBy: [],
    },
  ])
  expect(await versions.dependencies(unread)).toMatchObject({
    revision: null,
    dependencies: [],
    error: "The Domain's installed SDK does not admit its current Schema.",
  })
})

test('local facts carry the icon the Schema declares, and the icon of each dependency it holds', async () => {
  const drawn = (size: number) => `<svg viewBox="0 0 ${size} ${size}"/>`
  const billing = project({ id: 'billing' })
  const bundle = admittedBundle('billing', 'billing.test', revision('billing'), {
    kernel: { origin: KERNEL_ORIGIN, revision: revision('kernel') },
    ledger: { origin: 'ledger.test', revision: revision('ledger') },
  })
  const { context, recorded } = fakeContext({
    domains: [billing],
    bundles: {
      billing: {
        ...bundle,
        schemaRoot: {
          ...(bundle.schemaRoot as object),
          icon: { small: { svg: drawn(24) }, large: { svg: drawn(512) } },
        },
        schemaClosure: [
          { origin: KERNEL_ORIGIN },
          { origin: 'ledger.test', icon: { medium: { svg: drawn(64) } } },
        ],
      },
    },
  })
  const [local] = await createVersions(context).locals()
  expect(local).toMatchObject({ origin: 'billing.test', icon: drawn(24) })
  expect(local!.dependencies).toEqual([
    { alias: 'kernel', origin: KERNEL_ORIGIN, revision: revision('kernel') },
    { alias: 'ledger', origin: 'ledger.test', revision: revision('ledger'), icon: drawn(64) },
  ])
  expect(recorded.registry).toEqual([])
})

test('a dependency on the Kernel names its built-against revision and asks the registry nothing', async () => {
  const billing = project({ id: 'billing' })
  const { context, recorded } = fakeContext({
    domains: [billing],
    bundles: {
      billing: admittedBundle('billing', 'billing.test', revision('billing'), {
        kernel: { origin: KERNEL_ORIGIN, revision: revision('kernel') },
      }),
    },
  })
  expect((await createVersions(context).dependencies(billing)).dependencies).toEqual([
    {
      alias: 'kernel',
      origin: KERNEL_ORIGIN,
      builtAgainst: revision('kernel'),
      local: null,
      index: null,
      carriedBy: [],
    },
  ])
  expect(recorded.registry).toEqual([])
})

test('a standing says where the folder stands in git against the commit its Publication records', async () => {
  const issues = project({ id: 'issues', version: '0.9.2' })
  const git = (...args: string[]) =>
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
      { cwd: issues.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim()
  const standingOf = (commit?: string) =>
    createVersions(
      fakeContext({
        domains: [issues],
        bundles: { issues: admittedBundle('issues', ISSUES, LOCAL) },
        registry: {
          index: () =>
            listed(ISSUES, [
              publication('0.9.1', revision('0.9.1'), commit === undefined ? {} : { commit }),
            ]),
        },
      }).context,
    ).standing(issues)

  // outside a repository there is nothing to say
  expect((await standingOf()).since).toBeUndefined()

  git('init', '-b', 'main')
  writeFileSync(join(issues.root, '.gitignore'), 'node_modules\n')
  git('add', '.')
  git('commit', '-m', 'published')
  const published = git('rev-parse', 'HEAD')
  expect((await standingOf(published)).since).toEqual({ changed: 0, commits: 0 })

  writeFileSync(join(issues.root, 'notes.md'), 'one\n')
  git('add', '.')
  git('commit', '-m', 'since')
  writeFileSync(join(issues.root, 'draft.md'), 'two\n')
  expect((await standingOf(published)).since).toEqual({ changed: 1, commits: 1 })
  // a Publication that records no commit: only the folder against HEAD is said
  expect((await standingOf()).since).toEqual({ changed: 1 })
  // a commit this repository does not hold
  expect((await standingOf('f'.repeat(40))).since).toEqual({ changed: 1, elsewhere: true })
})
