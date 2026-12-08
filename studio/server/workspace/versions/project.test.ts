import { afterEach, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Reading, RegistryIndex, Remote } from '../../../shared/contracts/versions'

import { KERNEL_ORIGIN } from '../../../shared/contracts/project'
import { captureProcess } from '../../process'
import { commit, git } from '../repositories/fixtures'
import { INDEX_FRESH_MS } from './registry/reader'
import { createVersions } from './service'
import {
  admittedBundle,
  disposeProjects,
  fakeContext,
  folder,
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
const START = Date.parse('2026-11-26T12:00:00.000Z')

function known<T>(reading: Reading<T>): T {
  if (reading.state !== 'known') throw new Error(`not known: ${JSON.stringify(reading)}`)
  return reading.value
}

async function until(condition: () => boolean): Promise<void> {
  for (let waited = 0; !condition(); waited += 5) {
    if (waited > 5_000) throw new Error('it never came to pass')
    await Bun.sleep(5)
  }
}

/** Issues behind its latest Publication, Admin depending on it and on Shell, an unadmitted one. */
function setup(options: { index?: (origin: string) => Promise<Remote<RegistryIndex>> } = {}) {
  const issues = project({
    id: 'issues',
    version: '0.8.8',
    environments:
      '{ development: { deployment: cloudflare() }, production: { deployment: cloudflare() } }',
  })
  const admin = project({ id: 'admin', version: '0.1.0-beta.63' })
  const unread = project({ id: 'unread' })
  const clock = { now: START }
  const index = (origin: string) => {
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
  }
  const { context, recorded } = fakeContext({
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
    registry: { index: options.index ?? index },
    now: () => clock.now,
  })
  return { reader: createVersions(context).project, recorded, clock, index }
}

const settled = (read: { domains: Array<{ standing: Reading<unknown> }> }) =>
  read.domains.every((domain) => domain.standing.state === 'known')

test('a first read answers at once, and local facts land from disk before the registry answers', async () => {
  let answer!: () => void
  const answered = new Promise<void>((resolve) => {
    answer = resolve
  })
  const { reader, recorded, index } = setup({
    index: async (origin) => {
      await answered
      return index(origin)
    },
  })

  expect(
    reader.read().domains.map((domain) => [domain.domainId, domain.local, domain.standing]),
  ).toEqual([
    ['issues', { state: 'reading' }, { state: 'reading' }],
    ['admin', { state: 'reading' }, { state: 'reading' }],
    ['unread', { state: 'reading' }, { state: 'reading' }],
  ])

  // the registry is asked once every local fact is in; it holds its answer meanwhile
  await until(() => recorded.registry.length === 1)
  const read = reader.read()
  expect(read.domains.map((domain) => domain.standing.state)).toEqual([
    'reading',
    'reading',
    'reading',
  ])
  const locals = read.domains.map((domain) => known(domain.local))
  expect(recorded.announced).toBeGreaterThan(0)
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
    'The Domain’s installed SDK does not admit its current Schema.',
  )

  answer()
  await until(() => settled(reader.read()))
})

test('a Project read cold is one registry question for every Domain and starts no command; warm, it answers everything and asks nothing', async () => {
  const { reader, recorded } = setup()
  reader.read()
  await until(() => settled(reader.read()))
  expect(recorded.registry).toHaveLength(1)
  const [question] = recorded.registry
  expect(question && 'indexes' in question && [...question.indexes].sort()).toEqual([
    'admin.astrale.ai',
    ISSUES,
    'shell.astrale.ai',
    'unread.test',
  ])
  expect(recorded.run).toEqual([])

  const announced = recorded.announced
  const warm = reader.read()
  expect(warm.domains.flatMap((domain) => [domain.local.state, domain.dependencies.state])).toEqual(
    Array(6).fill('known'),
  )
  expect(settled(warm)).toBe(true)
  await Bun.sleep(30)
  expect(recorded.registry).toHaveLength(1)
  expect(recorded.run).toEqual([])
  expect(recorded.announced).toBe(announced)
})

test('a standing names the latest Publication and how the sources relate to it; each dependency its built-against revision, its workspace copy and its carriers', async () => {
  const { reader } = setup()
  const read = await reader.refresh()
  const [issues, admin, unread] = read.domains.map((domain) => known(domain.standing))
  expect(issues).toMatchObject({
    local: { domainId: 'issues', declared: '0.8.8' },
    index: { status: 'ok' },
    latest: { version: '0.9.1' },
    relation: { kind: 'behind', latest: '0.9.1' },
    carriedBy: [],
  })
  expect(admin).toMatchObject({
    relation: { kind: 'never-published', registered: true },
    carriedBy: [],
  })
  expect(unread).toMatchObject({
    index: { status: 'not-found' },
    relation: { kind: 'never-published', registered: false },
  })
  expect(unread?.latest).toBeUndefined()

  const [, adminDependencies, unreadDependencies] = read.domains.map((domain) =>
    known(domain.dependencies),
  )
  expect(adminDependencies).toMatchObject({
    domainId: 'admin',
    origin: 'admin.astrale.ai',
    revision: revision('admin'),
  })
  expect(adminDependencies?.dependencies).toEqual([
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
  expect(unreadDependencies).toMatchObject({
    revision: null,
    dependencies: [],
    error: 'The Domain’s installed SDK does not admit its current Schema.',
  })
})

test('past its freshness an index is shown stale while it is asked again, and the page is told when the read ends, even when nothing changed', async () => {
  let latest = '0.9.1'
  const { reader, recorded, clock, index } = setup({
    index: async (origin) =>
      origin === ISSUES ? listed(ISSUES, [publication(latest, revision(latest))]) : index(origin),
  })
  await reader.refresh()
  latest = '0.9.2'
  clock.now += INDEX_FRESH_MS
  let announced = recorded.announced

  const [stale] = reader.read().domains
  expect(stale?.standing).toMatchObject({ state: 'stale', value: { latest: { version: '0.9.1' } } })
  await until(() => settled(reader.read()))
  expect(known(reader.read().domains[0]!.standing).latest?.version).toBe('0.9.2')
  expect(recorded.registry).toHaveLength(2)
  expect(recorded.announced).toBeGreaterThan(announced)

  // stale again, and the registry answers the same: the page that saw the read is still told
  clock.now += INDEX_FRESH_MS
  announced = recorded.announced
  expect(reader.read().domains[0]?.standing.state).toBe('stale')
  await until(() => settled(reader.read()))
  expect(recorded.announced).toBe(announced + 1)
})

test('a refresh asks the registry again, past its kept answers, for the Domains it names', async () => {
  const { reader, recorded } = setup()
  await reader.refresh()
  await reader.refresh({ domainIds: ['issues'], fresh: true })
  expect(recorded.registry).toEqual([expect.anything(), { indexes: [ISSUES] }])
  // without `fresh`, the kept answers stand
  await reader.refresh()
  expect(recorded.registry).toHaveLength(2)
})

test('a Domain whose sources change is read again, and the page is told', async () => {
  const billing = project({ id: 'billing' })
  const bundles = { billing: admittedBundle('billing', 'billing.test', revision('one')) }
  const { context, recorded } = fakeContext({
    domains: [billing],
    bundles,
    registry: { index: (origin) => listed(origin, []) },
  })
  const { project: reader } = createVersions(context)
  await reader.refresh()

  bundles.billing = admittedBundle('billing', 'billing.test', revision('two'))
  const announced = recorded.announced
  reader.changed('billing')
  await until(() => {
    const local = reader.read().domains[0]!.local
    return local.state === 'known' && local.value.revision === revision('two')
  })
  expect(recorded.announced).toBeGreaterThan(announced)
})

test("local facts carry the icon the Schema declares and each dependency's; the Kernel is asked of no registry", async () => {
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
    registry: { index: (origin) => listed(origin, []) },
  })
  const [read] = (await createVersions(context).project.refresh()).domains
  const local = known(read!.local)
  expect(local).toMatchObject({ origin: 'billing.test', icon: drawn(24) })
  expect(local.dependencies).toEqual([
    { alias: 'kernel', origin: KERNEL_ORIGIN, revision: revision('kernel') },
    { alias: 'ledger', origin: 'ledger.test', revision: revision('ledger'), icon: drawn(64) },
  ])
  expect(known(read!.dependencies).dependencies[0]).toEqual({
    alias: 'kernel',
    origin: KERNEL_ORIGIN,
    builtAgainst: revision('kernel'),
    local: null,
    index: null,
    carriedBy: [],
  })
  expect(recorded.registry).toEqual([{ indexes: ['billing.test', 'ledger.test'] }])
})

test('one git status per repository says the commit each Domain stands on', async () => {
  const top = folder()
  const issues = project({ id: 'issues', version: '0.9.2', within: top })
  const billing = project({ id: 'billing', within: top })
  const { context, recorded } = fakeContext({
    domains: [issues, billing],
    bundles: {
      issues: admittedBundle('issues', ISSUES, LOCAL),
      billing: admittedBundle('billing', 'billing.test', revision('billing')),
    },
    registry: { index: (origin) => listed(origin, [publication('0.9.1', revision('0.9.1'))]) },
    run: (command, options) => captureProcess(command, options),
  })
  const { project: reader } = createVersions(context)
  const commits = async () =>
    (await reader.refresh({ fresh: true })).domains.map((domain) => known(domain.local).git)
  const statuses = () => recorded.run.filter(({ command }) => command.includes('status')).length
  // outside a repository there is nothing to say, and git is not asked
  expect(await commits()).toEqual([null, null])
  expect(recorded.run).toEqual([])

  git(top, 'init', '-q', '-b', 'main')
  const head = commit(top, { '.gitignore': 'node_modules\n' }, 'published')
  expect(await commits()).toEqual([
    { commit: head, dirty: false },
    { commit: head, dirty: false },
  ])
  // what a deploy records is the whole tree's: a change in one Domain's folder makes both dirty
  writeFileSync(join(issues.root, 'draft.md'), 'two\n')
  expect(await commits()).toEqual([
    { commit: head, dirty: true },
    { commit: head, dirty: true },
  ])

  // each read of the two Domains asked git for the repository's status once
  expect(statuses()).toBe(2)
})
