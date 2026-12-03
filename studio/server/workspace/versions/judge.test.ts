import { afterEach, expect, test } from 'bun:test'

import type { Remote } from '../../../shared/contracts/versions'
import type { DiskStore } from '../../reads/disk-store'
import type { IslandRequest } from './island'
import type { BundleWritten } from './registry/port'

import { KERNEL_ORIGIN } from '../../../shared/contracts/workspace'
import { createCompatibilityJudge } from './judge'
import { createRegistryReader } from './registry/reader'
import {
  admittedBundle,
  diskStore,
  disposeProjects,
  fakeContext,
  listed,
  project,
  publication,
  revision,
  unanswered,
} from './test-fixtures'

afterEach(disposeProjects)

const SHELL = 'shell.astrale.ai'
const BUILT = revision('shell-built')
const NEWER = revision('shell-newer')
const EDITED = revision('shell-edited')
const ADMIN = revision('admin')

const unsatisfied = {
  subject: { key: 'class.Member.properties.email', kind: 'property' },
  facet: 'structure',
  requirement: 'property',
  state: 'missing',
  required: { value: { type: 'string' } },
  differences: [],
  differencesOmitted: 0,
  usages: [{ origin: 'admin.astrale.ai', relation: 'reads' }],
}

const fetched = (): Remote<BundleWritten> => ({
  status: 'ok',
  value: { digest: `sha256:${'d'.repeat(64)}`, size: 3 },
  readAt: '',
})

/** Compatible unless the target is the newer revision, which drops a property Admin reads. */
function island(request: IslandRequest) {
  if (request.op !== 'compare') throw new Error('compare expected')
  return {
    ok: true,
    op: 'compare',
    results: request.targets.map((target) => ({
      id: target.id,
      ok: true,
      compatible: target.revision !== NEWER,
      equivalent: target.revision === BUILT,
      unsatisfied: target.revision === NEWER ? [unsatisfied] : [],
      evidence: { structure: 'sha256:structure', meaning: 'sha256:meaning' },
    })),
  }
}

function setup(
  options: {
    bundle?: (version: string) => Remote<BundleWritten>
    island?: (request: IslandRequest) => unknown
    shellCopy?: boolean
    store?: DiskStore
  } = {},
) {
  const admin = project({ id: 'admin' })
  const shell = project({ id: 'shell' })
  const fake = fakeContext({
    domains: options.shellCopy === false ? [admin] : [admin, shell],
    store: options.store,
    bundles: {
      admin: admittedBundle('admin', 'admin.astrale.ai', ADMIN, {
        shell: { origin: SHELL, revision: BUILT },
      }),
      shell: admittedBundle('shell', SHELL, EDITED),
    },
    registry: {
      index: (origin) =>
        listed(origin, [
          publication('0.2.0', NEWER),
          publication('0.1.1', BUILT),
          publication('0.1.0', BUILT, { yanked: true }),
        ]),
      bundle: (_origin, version) => (options.bundle ?? fetched)(version),
    },
    island: options.island ?? island,
  })
  const judge = createCompatibilityJudge(
    fake.context,
    createRegistryReader(fake.context.registry, fake.context),
  )
  return { admin, shell, judge, recorded: fake.recorded }
}

test('a matrix judges every revision once, in one island run, and every carrier shares its verdict', async () => {
  const { admin, judge, recorded } = setup()
  const matrix = await judge.matrix(admin)
  expect(recorded.island).toHaveLength(1)
  const [request] = recorded.island
  if (request?.op !== 'compare') throw new Error('compare expected')
  expect(request.projectRoot).toBe(admin.root)
  expect(request.targets.map((target) => [target.revision, Object.keys(target.source)[0]])).toEqual(
    [
      [NEWER, 'bundleFile'],
      [BUILT, 'bundleFile'],
      [EDITED, 'document'],
    ],
  )
  // One bundle per revision, from its highest carrier; the two are fetched at once, in any order.
  expect(
    recorded.registry.flatMap((asked) => ('bundle' in asked ? [asked.bundle] : [])).sort(),
  ).toEqual([`${SHELL}@0.1.1`, `${SHELL}@0.2.0`])

  expect(matrix).toMatchObject({ domainId: 'admin', origin: 'admin.astrale.ai', revision: ADMIN })
  const [dependency] = matrix.dependencies
  expect(dependency).toMatchObject({ origin: SHELL, builtAgainst: BUILT })
  if (dependency?.publications?.status !== 'ok') throw new Error('publications unread')
  // each says the revision it carries: what places the built-against one among the versions
  expect(dependency.publications.value.map((entry) => entry.revision)).toEqual([
    NEWER,
    BUILT,
    BUILT,
  ])
  const verdicts = dependency.publications.value.map(({ version, yanked, verdict }) => {
    if (verdict.status !== 'ok') throw new Error(verdict.message)
    return [
      version,
      yanked,
      verdict.value.compatible,
      verdict.value.sameRevisionAs,
      verdict.value.unsatisfied.length,
    ]
  })
  expect(verdicts).toEqual([
    ['0.2.0', false, false, [], 1],
    ['0.1.1', false, true, ['0.1.0'], 0],
    ['0.1.0', true, true, ['0.1.1'], 0],
  ])
  expect(dependency.local).toMatchObject({
    domainId: 'shell',
    verdict: {
      status: 'ok',
      value: {
        target: { kind: 'local', origin: SHELL, domainId: 'shell', revision: EDITED },
        dependent: { domainId: 'admin', origin: 'admin.astrale.ai', revision: ADMIN },
        compatible: true,
        scope: { capabilities: 'not-judged', held: false },
        judgedBy: { sdk: '0.6.0-beta.62' },
      },
    },
  })
})

test('nothing is judged against the Kernel: no index is read and no island runs for it', async () => {
  const billing = project({ id: 'billing' })
  const fake = fakeContext({
    domains: [billing],
    bundles: {
      billing: admittedBundle('billing', 'billing.test', revision('billing'), {
        kernel: { origin: KERNEL_ORIGIN, revision: revision('kernel') },
      }),
    },
  })
  const judge = createCompatibilityJudge(
    fake.context,
    createRegistryReader(fake.context.registry, fake.context),
  )
  expect((await judge.matrix(billing, { fresh: true })).dependencies).toEqual([
    {
      origin: KERNEL_ORIGIN,
      builtAgainst: revision('kernel'),
      publications: null,
      local: null,
    },
  ])
  expect(await judge.verdict(billing, { origin: KERNEL_ORIGIN, version: '1.0.0' })).toMatchObject({
    status: 'not-found',
  })
  expect(fake.recorded.registry).toEqual([])
  expect(fake.recorded.island).toEqual([])
})

test('a verdict is kept on this machine by the judging SDK and both revisions; concurrent asks share one run', async () => {
  const store = diskStore()
  const { admin, judge, recorded } = setup({ store })
  const [first, second] = await Promise.all([judge.matrix(admin), judge.matrix(admin)])
  expect(second).toEqual(first)
  expect(recorded.island).toHaveLength(1)
  const single = await judge.verdict(admin, { origin: SHELL, version: '0.1.0' })
  expect(single).toMatchObject({
    status: 'ok',
    value: {
      target: { kind: 'publication', version: '0.1.0', revision: BUILT },
      sameRevisionAs: ['0.1.1'],
    },
  })
  expect(await judge.verdict(admin, { origin: SHELL, local: true })).toMatchObject({
    status: 'ok',
    value: { target: { kind: 'local', revision: EDITED } },
  })
  expect(recorded.island).toHaveLength(1)

  // Another Studio reads the index, and fetches no bundle and runs no island.
  const another = setup({ store, island: () => ({ ok: false, error: { message: 'ran' } }) })
  expect(await another.judge.matrix(another.admin)).toEqual(first)
  expect(another.recorded.island).toEqual([])
  expect(another.recorded.registry).toEqual([{ indexes: [SHELL] }])
})

test('what is not a dependency, a version or a workspace copy is not found', async () => {
  const { admin, judge, recorded } = setup({ shellCopy: false })
  expect(
    await judge.verdict(admin, { origin: 'issues.astrale.ai', version: '1.0.0' }),
  ).toMatchObject({
    status: 'not-found',
    message: 'admin.astrale.ai does not depend on issues.astrale.ai.',
  })
  expect(await judge.verdict(admin, { origin: SHELL, version: '9.9.9' })).toMatchObject({
    status: 'not-found',
  })
  expect(await judge.verdict(admin, { origin: SHELL, local: true })).toMatchObject({
    status: 'not-found',
    message: `The workspace holds no ${SHELL}.`,
  })
  expect((await judge.matrix(admin)).dependencies[0]?.local).toBeNull()
  expect(recorded.island).toHaveLength(1)
})

test("a bundle that cannot be fetched fails only its revision's verdicts, with the CLI's status", async () => {
  const { admin, judge, recorded } = setup({
    bundle: (version) =>
      version === '0.2.0'
        ? unanswered('refused', 'Not readable.', 'REGISTRY_FORBIDDEN')
        : fetched(),
  })
  const matrix = await judge.matrix(admin)
  const publications = matrix.dependencies[0]?.publications
  if (publications?.status !== 'ok') throw new Error('publications unread')
  expect(publications.value.map(({ verdict }) => verdict.status)).toEqual(['refused', 'ok', 'ok'])
  const [request] = recorded.island
  expect(request?.op === 'compare' && request.targets.map((target) => target.revision)).toEqual([
    BUILT,
    EDITED,
  ])
  // A failure is not kept: the next ask fetches again.
  await judge.verdict(admin, { origin: SHELL, version: '0.2.0' })
  expect(
    recorded.registry.filter((asked) => 'bundle' in asked && asked.bundle === `${SHELL}@0.2.0`),
  ).toHaveLength(2)
})

test('an island that fails answers every waiting verdict, and nothing of it is kept', async () => {
  let fail = true
  const { admin, judge, recorded } = setup({
    island: (request) => {
      if (fail) throw new Error('extractor exited 1')
      return island(request)
    },
  })
  const matrix = await judge.matrix(admin)
  const publications = matrix.dependencies[0]?.publications
  if (publications?.status !== 'ok') throw new Error('publications unread')
  expect(publications.value.map(({ verdict }) => verdict)).toEqual(
    Array(3).fill(
      expect.objectContaining({
        status: 'failed',
        message: 'The compatibility island failed: extractor exited 1',
      }),
    ),
  )
  fail = false
  const again = await judge.matrix(admin)
  expect(again.dependencies[0]?.local?.verdict.status).toBe('ok')
  expect(recorded.island).toHaveLength(2)
})

test('a Domain without an admitted Schema is not judged', async () => {
  const admin = project({ id: 'admin' })
  const { context, recorded } = fakeContext({
    domains: [admin],
    bundles: {
      admin: {
        ...admittedBundle('admin', 'admin.astrale.ai', ADMIN),
        schemaMode: 'canonical-preview',
      },
    },
  })
  const judge = createCompatibilityJudge(context, createRegistryReader(context.registry, context))
  expect(await judge.matrix(admin)).toMatchObject({
    revision: null,
    dependencies: [],
    error: expect.any(String),
  })
  expect(await judge.verdict(admin, { origin: SHELL, version: '0.1.0' })).toMatchObject({
    status: 'failed',
  })
  expect([...recorded.registry, ...recorded.island]).toEqual([])
})
