import { BEHAVIOR_KEY } from '@astrale-os/sdk/behavior'
import {
  encodeExtensionSet,
  extensionSet,
  EXTENSIONS_MEDIA_TYPE,
  EXTENSIONS_PATH,
  EXTENSIONS_RELEASE_HEADER,
} from '@astrale-os/sdk/extension'
import { url as releaseUrl } from '@astrale-os/sdk/release'
import { afterEach, expect, test } from 'bun:test'

import type { IslandRequest } from './island'

import { sealedRelease } from '../../../../src/admin/registry/__tests__/fake-admin'
import { DIFFERENCES_LIMIT, judgementOf, OBSERVED_VALUE_LIMIT } from './island'
import { createPublishedViewer } from './published'
import { createRegistryReader } from './registry/reader'
import {
  admittedBundle,
  disposeProjects,
  fakeContext,
  listed,
  project,
  publication,
  revision,
} from './test-fixtures'

afterEach(disposeProjects)

const SHELL = 'shell.astrale.ai'
const PUBLISHED = revision('shell-0.1.0')
const BUNDLE_DIGEST = `sha256:${'d'.repeat(64)}`

function setup(
  options: {
    yanked?: () => boolean
    island?: (request: IslandRequest) => unknown
    ownCopy?: boolean
    /** the release the Publication names, and what its deployment serves */
    releaseDigest?: string
    deployments?: Record<string, unknown>
  } = {},
) {
  const issues = project({ id: 'issues', sdk: '0.6.0-beta.62' })
  const newer = project({ id: 'kernel-qa', sdk: '0.6.0-beta.71' })
  const shell = project({ id: 'shell', sdk: '0.6.0-beta.60' })
  const files: string[] = []
  const fake = fakeContext({
    domains: options.ownCopy === false ? [issues, newer] : [issues, newer, shell],
    bundles: {
      issues: admittedBundle('issues', 'issues.astrale.ai', revision('issues')),
      'kernel-qa': admittedBundle('kernel-qa', 'kernel-qa.astrale.test', revision('qa')),
      shell: admittedBundle('shell', SHELL, revision('shell-edited')),
    },
    registry: {
      index: () =>
        listed(SHELL, [
          publication('0.1.0', PUBLISHED, {
            yanked: options.yanked?.() ?? false,
            ...(options.releaseDigest ? { releaseDigest: options.releaseDigest } : {}),
          }),
        ]),
      bundle: (_origin, _version, file) => {
        files.push(file)
        return { status: 'ok', value: { digest: BUNDLE_DIGEST, size: 3 }, readAt: '' }
      },
    },
    island:
      options.island ??
      ((request) =>
        request.op === 'project'
          ? {
              ok: true,
              op: 'project',
              ir: { domain: SHELL, classes: [] },
              root: { format: 'astrale.dsl', version: 'v1', origin: SHELL, dependencies: {} },
              closure: [],
              revision: request.revision,
            }
          : { ok: false, error: { message: 'project expected' } }),
    ...(options.deployments ? { deployments: options.deployments } : {}),
  })
  const viewer = createPublishedViewer(
    fake.context,
    createRegistryReader(fake.context.registry, fake.context),
  )
  return { viewer, shell, newer, files, recorded: fake.recorded }
}

test('a published version opens as a read-only Schema bundle, decoded by its own Domain when present', async () => {
  const { viewer, shell, files, recorded } = setup()
  const answer = await viewer.open(SHELL, '0.1.0')
  if (answer.status !== 'ok') throw new Error(answer.message)
  expect(answer.value).toMatchObject({
    domainId: '@registry:shell.astrale.ai@0.1.0',
    schemaMode: 'canonical-admitted',
    schemaRevision: PUBLISHED,
    ir: { domain: SHELL },
    schemaRoot: { origin: SHELL },
    schemaClosure: [],
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    error: null,
    publication: {
      origin: SHELL,
      version: '0.1.0',
      schemaRevision: PUBLISHED,
      bundleDigest: BUNDLE_DIGEST,
      yanked: false,
      decodedBy: { sdk: '0.6.0-beta.60', domainId: 'shell' },
    },
  })
  const [request] = recorded.island
  expect(request).toMatchObject({
    op: 'project',
    projectRoot: shell.root,
    origin: SHELL,
    revision: PUBLISHED,
  })
  expect(request?.op === 'project' && request.source).toEqual({ bundleFile: files[0]! })
})

test('without its own Domain, the workspace SDK that is newest decodes it', async () => {
  const { viewer, newer } = setup({ ownCopy: false })
  const answer = await viewer.open(SHELL, '0.1.0')
  expect(answer).toMatchObject({
    status: 'ok',
    value: { publication: { decodedBy: { sdk: '0.6.0-beta.71', domainId: 'kernel-qa' } } },
  })
  expect(answer.status === 'ok' && answer.value.publication.decodedBy.domainId).toBe(newer.id)
})

test('an opened version is kept by its release; only its yank is read again', async () => {
  let yanked = false
  const { viewer, recorded } = setup({ yanked: () => yanked })
  await viewer.open(SHELL, '0.1.0')
  yanked = true
  const again = await viewer.open(SHELL, '0.1.0', { fresh: true })
  expect(again.status === 'ok' && again.value.publication.yanked).toBe(true)
  expect(recorded.island).toHaveLength(1)
  expect(recorded.registry.filter((asked) => 'bundle' in asked)).toHaveLength(1)
})

test('a reader who asks again while a version is opened joins that opening', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const { viewer, recorded } = setup({
    island: async (request) => {
      await held
      if (request.op !== 'project') throw new Error('opening a version only projects it')
      return {
        ok: true,
        op: 'project',
        ir: { domain: SHELL, classes: [] },
        root: { format: 'astrale.dsl', version: 'v1', origin: SHELL, dependencies: {} },
        closure: [],
        revision: request.revision,
      }
    },
  })
  const first = viewer.open(SHELL, '0.1.0')
  // past its limit, a page asks again: the projection still running answers both
  while (recorded.island.length === 0) await Bun.sleep(1)
  const second = viewer.open(SHELL, '0.1.0', { fresh: true })
  release()
  expect((await first).status).toBe('ok')
  expect((await second).status).toBe('ok')
  expect(recorded.island).toHaveLength(1)
})

const DEPLOYMENT = publication('0.1.0', PUBLISHED).url

test('a published version reads what its release binds, serves and asks from its deployment', async () => {
  const release = sealedRelease({
    origin: SHELL,
    url: DEPLOYMENT,
    callables: [`${SHELL}:class.Window.method.open`],
    views: [`${SHELL}:view.desktop`],
    scopes: [
      {
        on: { origin: 'kernel.astrale.ai', kind: 'class', name: 'Identity' },
        operations: ['read'],
      },
    ],
  })
  const { viewer, recorded } = setup({
    releaseDigest: release.digest,
    deployments: { [releaseUrl(DEPLOYMENT)]: release },
  })
  const answer = await viewer.open(SHELL, '0.1.0')
  expect(answer.status === 'ok' && answer.value.release).toEqual({
    implemented: ['Window.open'],
    views: [{ name: 'desktop', href: `${DEPLOYMENT}/ui/desktop` }],
    routes: [],
    roles: [],
    scopes: [
      {
        kind: 'class',
        class: { origin: 'kernel.astrale.ai', name: 'Identity' },
        operations: ['read'],
      },
    ],
  })
  await viewer.open(SHELL, '0.1.0', { fresh: true })
  expect(recorded.deployments).toEqual([releaseUrl(DEPLOYMENT), EXTENSIONS])
})

test('without the release its Publication names, a version opens with no release facts; a deployment that could not answer is read again', async () => {
  const other = sealedRelease({ origin: SHELL, url: DEPLOYMENT })
  const refused = setup({ deployments: { [releaseUrl(DEPLOYMENT)]: other } })
  const opened = await refused.viewer.open(SHELL, '0.1.0')
  expect(opened.status === 'ok' && 'release' in opened.value).toBe(false)
  await refused.viewer.open(SHELL, '0.1.0')
  // a deployment is immutable: one that serves another release never serves this one
  expect(refused.recorded.deployments).toEqual([releaseUrl(DEPLOYMENT), EXTENSIONS])

  const away = setup({ deployments: { [releaseUrl(DEPLOYMENT)]: 'unreachable' } })
  expect((await away.viewer.open(SHELL, '0.1.0')).status).toBe('ok')
  await away.viewer.open(SHELL, '0.1.0')
  expect(away.recorded.deployments.filter((url) => url === releaseUrl(DEPLOYMENT))).toHaveLength(2)
})

const EXTENSIONS = new URL(EXTENSIONS_PATH, DEPLOYMENT).href

/** The extension set a deployment serves, of `release`, holding `extensions`. */
function servedSet(
  release: string,
  extensions: { key: string; version: string; payload: unknown }[],
  subject = { origin: SHELL, revision: PUBLISHED },
) {
  const set = extensionSet(subject as Parameters<typeof extensionSet>[0], extensions)
  return new Response(new TextDecoder().decode(encodeExtensionSet(set)), {
    headers: { 'content-type': EXTENSIONS_MEDIA_TYPE, [EXTENSIONS_RELEASE_HEADER]: release },
  })
}

const BEHAVIOR_DATA = {
  callables: {
    [`${SHELL}:class.Window.method.open`]: {
      kind: 'action',
      implemented: true,
      declaration: { file: 'src/window.ts', line: 3 },
      handler: { file: 'src/window.ts', line: 8 },
      mutations: ['window.open'],
    },
  },
  queries: {},
  mutations: {
    'window.open': {
      file: 'src/open.ts',
      line: 2,
      effects: [
        {
          kind: 'create',
          class: `${SHELL}:class.Window`,
          verb: 'create',
          file: 'src/open.ts',
          line: 4,
        },
      ],
    },
  },
  integrations: {},
}

test('a published version shows the behavior data its deployment serves beside its release', async () => {
  const digest = publication('0.1.0', PUBLISHED).releaseDigest
  const { viewer } = setup({
    deployments: {
      [EXTENSIONS]: servedSet(digest, [
        { key: BEHAVIOR_KEY, version: '1.2.0', payload: BEHAVIOR_DATA },
      ]),
    },
  })
  const answer = await viewer.open(SHELL, '0.1.0')
  expect(answer.status === 'ok' && answer.value.behaviorData).toBe('read')
  expect(answer.status === 'ok' && answer.value.overlay).toMatchObject({
    handlerLinks: [{ owner: 'Window', method: 'open', definitions: ['window.open'] }],
    definitions: [{ kind: 'mutation', id: 'window.open', classes: ['Window'] }],
    integrations: [],
    sourceSpans: {},
  })
})

test('behavior data of a version this Studio does not read, of another Schema, or none, leaves the overlay empty', async () => {
  const digest = publication('0.1.0', PUBLISHED).releaseDigest
  const empty = { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} }
  // the environment its deployment declares stands apart: none in a set read, unknown without one
  for (const [served, environment] of [
    [
      servedSet(digest, [{ key: BEHAVIOR_KEY, version: '2.0.0', payload: BEHAVIOR_DATA }]),
      'undeclared',
    ],
    [
      servedSet(digest, [{ key: BEHAVIOR_KEY, version: '1.0.0', payload: BEHAVIOR_DATA }], {
        origin: SHELL,
        revision: revision('another'),
      }),
      'unknown',
    ],
    [servedSet(digest, []), 'undeclared'],
    [undefined, 'unknown'],
  ] as const) {
    const { viewer, recorded } = setup(served ? { deployments: { [EXTENSIONS]: served } } : {})
    const answer = await viewer.open(SHELL, '0.1.0')
    const { environment: read, ...overlay } = answer.status === 'ok' ? answer.value.overlay : {}
    expect(overlay).toEqual(empty)
    expect(read?.status).toBe(environment)
    expect(answer.status === 'ok' && answer.value.behaviorData).toBe('none')
    // none of them is served otherwise later: the version is kept
    await viewer.open(SHELL, '0.1.0')
    expect(recorded.deployments.filter((url) => url === EXTENSIONS)).toHaveLength(1)
  }

  const away = setup({ deployments: { [EXTENSIONS]: 'unreachable' } })
  await away.viewer.open(SHELL, '0.1.0')
  await away.viewer.open(SHELL, '0.1.0')
  expect(away.recorded.deployments.filter((url) => url === EXTENSIONS)).toHaveLength(2)
})

test('an unknown version is not found and an unadmitted bundle is not opened', async () => {
  const absent = setup()
  expect(await absent.viewer.open(SHELL, '0.2.0')).toMatchObject({
    status: 'not-found',
    message: `${SHELL} has no Publication 0.2.0 this caller may read.`,
  })
  expect(absent.recorded.island).toEqual([])

  const wrong = setup({
    island: () => ({
      ok: false,
      error: { message: 'The bundle holds kernel.astrale.ai, not shell.astrale.ai.' },
    }),
  })
  expect(await wrong.viewer.open(SHELL, '0.1.0')).toMatchObject({
    status: 'failed',
    message: `${SHELL} 0.1.0 could not be opened: The bundle holds kernel.astrale.ai, not shell.astrale.ai.`,
  })
  const other = setup({
    island: () => ({
      ok: true,
      op: 'project',
      ir: {},
      root: {},
      closure: [],
      revision: revision('other'),
    }),
  })
  expect((await other.viewer.open(SHELL, '0.1.0')).status).toBe('failed')
})

test('an unsatisfied assessment carries required against provided, bounded, with its usages', () => {
  const large = 'x'.repeat(OBSERVED_VALUE_LIMIT + 1)
  const judgement = judgementOf({
    entries: [
      {
        subject: { key: 'class.Member', kind: 'class' },
        usages: [
          {
            source: { origin: 'admin.astrale.ai', revision: 'r' },
            relation: 'extends',
            key: 'class.Admin',
          },
        ],
      },
    ],
    structure: {
      compatible: false,
      assessments: [
        {
          subject: { key: 'class.Other', kind: 'class' },
          observation: { state: 'equal' },
          satisfied: true,
        },
        {
          subject: { key: 'class.Member', kind: 'class' },
          observation: {
            facet: 'structure',
            state: 'changed',
            before: { properties: ['email'] },
            after: large,
            differences: Array.from({ length: DIFFERENCES_LIMIT + 2 }, (_, index) => ({
              path: `/properties/${index}`,
              before: index,
            })),
          },
          requirement: { kind: 'class.properties' },
          satisfied: false,
        },
      ],
    },
    meaning: { equivalent: false },
    evidence: { structure: { fingerprint: 'sha256:s' }, meaning: { fingerprint: 'sha256:m' } },
  })
  expect(judgement.compatible).toBe(false)
  expect(judgement.evidence).toEqual({ structure: 'sha256:s', meaning: 'sha256:m' })
  expect(judgement.unsatisfied).toHaveLength(1)
  const [assessment] = judgement.unsatisfied
  expect(assessment).toMatchObject({
    subject: { key: 'class.Member', kind: 'class' },
    facet: 'structure',
    requirement: 'class.properties',
    state: 'changed',
    required: { value: { properties: ['email'] } },
    provided: { elided: true, bytes: OBSERVED_VALUE_LIMIT + 3 },
    differencesOmitted: 2,
    usages: [{ origin: 'admin.astrale.ai', key: 'class.Admin', relation: 'extends' }],
  })
  expect(assessment?.differences).toHaveLength(DIFFERENCES_LIMIT)
  expect(assessment?.differences[1]).toEqual({ path: '/properties/1', required: { value: 1 } })
})
