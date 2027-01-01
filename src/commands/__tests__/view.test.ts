import type { ResolvedView } from '@astrale-os/shell'

import { NodeUnavailableError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'

import * as connection from '../../connection'
import { adminSessionOptions } from '../../connection/target'
import { asBinary, captureProcess, ExitError } from './fixtures/process'

/** What the Session reads from the graph: a Domain's View Nodes, and its entrypoint View. */
type ViewsAnswer = { views: readonly ResolvedView['route'][]; entrypoint?: ResolvedView['route'] }
const viewsAnswer = { current: { views: [] } as ViewsAnswer }
const viewMock = mock(async (input: unknown): Promise<unknown> => {
  const { views, entrypoint } = viewsAnswer.current
  if (typeof input === 'object' && input !== null && 'domain' in input) return views.map(viewNode)
  if (entrypoint === undefined) throw new NodeUnavailableError(input as never)
  return viewNode(entrypoint)
})
const viewsForMock = mock(async (_target: unknown): Promise<unknown> => ({ views: [] }))
/** Answer the next reads of the Session with these Views. */
function answerViews(answer: ViewsAnswer): void {
  viewsAnswer.current = answer
}
/** The View a Session reads from its Node, for one route. */
function viewNode(route: ResolvedView['route']) {
  return {
    path: `/:${route.key}`,
    domain: String(route.key).slice(0, String(route.key).lastIndexOf(':view.')),
    placement: { href: route.href, handshake: route.handshake },
    issuer: route.issuer,
  }
}
const bundleMock = mock(async (_origin: unknown): Promise<unknown> => installedDomain)
const credentialMock = mock((_credential: unknown) => undefined)
const abMock = mock(async (_args: string[]) => ({
  ok: true,
  data: { snapshot: '- button "Ready" [ref=e1]' },
  error: null,
}))
const chromeBlockedMock = mock(async () => false)
const findAgentBrowserMock = mock(async () => '/usr/bin/agent-browser' as string | null)

const io = captureProcess()

// Bun patches an already-loaded module in place, and the patch reaches ./self through the
// re-export: restore the real exports so later suites (connection/__tests__/self) see them.
const realConnection = { ...connection }
afterAll(() => {
  mock.module('../../connection', () => realConnection)
})

// A module mock holds for the whole Bun process: other suites rely on the real Admin option filter.
mock.module('../../connection', () => ({
  adminSessionOptions,
  withAdminClientSession: async () => {
    throw new Error('These View tests never reach Admin.')
  },
  createPathCall: (target: string, input: unknown) => ({ target, input }),
  expandSelfInPath: async (path: string) => ({ path }),
  runKernelCommand: mock(async () => undefined),
  withClientSession: async (
    _opts: unknown,
    run: (ctx: {
      session: {
        view: typeof viewMock
        viewsFor: typeof viewsForMock
        schema: { bundle: typeof bundleMock }
      }
      target: { url: string; kernelIssuer: string }
    }) => Promise<unknown>,
    credential?: unknown,
  ) => {
    credentialMock(credential)
    return run({
      session: { view: viewMock, viewsFor: viewsForMock, schema: { bundle: bundleMock } },
      target: { url: 'https://kernel.test', kernelIssuer: 'https://kernel.test' },
    })
  },
}))

mock.module('../../lib/browser/agent-browser', () => ({
  ab: abMock,
  AGENT_BROWSER_REPO: 'vercel-labs/agent-browser',
  BROWSER_DIR: '/tmp/astrale-browser',
  findAgentBrowser: findAgentBrowserMock,
  chromeBlockedBySandbox: chromeBlockedMock,
}))

beforeEach(() => {
  viewsAnswer.current = { views: [] }
  viewMock.mockClear()
  credentialMock.mockClear()
  viewsForMock.mockClear()
  bundleMock.mockClear()
  abMock.mockClear()
  findAgentBrowserMock.mockClear()
})

const ORIGIN = 'ai-gateway.astrale.ai'
const route = (name: string, handshake: 'shell' | 'none') =>
  ({
    key: `${ORIGIN}:view.${name}`,
    href: `https://${ORIGIN}/ui/${name}`,
    handshake,
    issuer: `https://${ORIGIN}`,
  }) as unknown as ResolvedView['route']
const resolved = [route('chat', 'shell'), route('model', 'none')] as const
const RELEASE = `sha256:${'c'.repeat(64)}`
const REVISION = `sha256:${'d'.repeat(64)}`

/** The installed bundle of the Domain: both Views, bound to one release. */
const installedDomain = {
  domain: {
    origin: ORIGIN,
    revision: REVISION,
    release: {
      origin: ORIGIN,
      identity: { issuer: resolved[1].issuer, subject: ORIGIN },
      revision: REVISION,
      digest: RELEASE,
    },
    bindings: {
      callables: [],
      views: resolved.map(({ key, href, handshake }) => ({ view: key, href, handshake })),
    },
  },
  bundle: {
    root: {
      views: Object.fromEntries(
        ['chat', 'model'].map((name) => [
          name,
          { ref: { origin: ORIGIN, kind: 'view', name }, target: { kind: 'domain' } },
        ]),
      ),
    },
  },
}

describe('view session resolution', () => {
  test('reports a missing installed View through the structured command error boundary', async () => {
    const command = (await import('../view')).default
    const opts = { open: false, json: true }
    await expect(
      asBinary(() => command.action(`/:${ORIGIN}:view.absent`, opts), opts),
    ).rejects.toEqual(new ExitError(1))
    expect(io.failure()).toMatchObject({
      error: 'VIEW_NOT_FOUND',
      message: `View "absent" is not installed for ${ORIGIN}`,
    })
    expect(abMock).not.toHaveBeenCalled()
  })

  /** @evidence TEST-CLI-VIEW-PRESERVES-HOST-PROVENANCE */
  test('returns one exact Domain-bound placement without split mount coordinates', async () => {
    const { resolveSession } = await import('../view')
    answerViews({ views: resolved })

    const result = await resolveSession('ai-gateway.astrale.ai', { view: 'chat' })

    // The Views are read from their Nodes, never through the deprecated View.resolve.
    // A named View needs no entrypoint.
    expect(viewMock.mock.calls).toEqual([[{ domain: ORIGIN }]])
    expect(viewsForMock).not.toHaveBeenCalled()
    expect(result.view).toEqual({
      target: Path.domain('ai-gateway.astrale.ai').raw,
      route: resolved[0],
    })
  })

  test('opens the Domain entrypoint when no View is named, and never guesses without one', async () => {
    const { resolveSession } = await import('../view')
    answerViews({ entrypoint: resolved[1], views: resolved })
    const result = await resolveSession('/:ai-gateway.astrale.ai', { json: true })
    expect(result.view).toEqual({ target: Path.domain(ORIGIN).raw, route: resolved[1] })
    // The entrypoint is the View the Domain's `entrypoint` Edge names.
    expect(viewMock.mock.calls.map(([input]) => String(input))).toContain(
      Path.domain(ORIGIN).in('kernel.astrale.ai:class.entrypoint' as never).raw,
    )

    answerViews({ views: resolved })
    await expect(resolveSession('ai-gateway.astrale.ai', { json: true })).rejects.toMatchObject({
      code: 'AMBIGUOUS_VIEW',
    })
  })

  test('lists every View of the Domain with its placement, without agent-browser', async () => {
    const view = await import('../view')
    answerViews({ views: resolved })
    const result = await view.resolveSession('ai-gateway.astrale.ai', { list: true })
    expect(result.view).toBeUndefined()
    // As the person: on Admin, the default Domain credential reads none of their Views.
    expect(credentialMock.mock.calls).toEqual([[{ principal: 'caller' }]])
    expect(viewMock.mock.calls).toEqual([[{ domain: ORIGIN }]])
    expect(result.candidates).toEqual([
      expect.objectContaining({
        target: '/:ai-gateway.astrale.ai',
        route: resolved[0],
        path: '/:ai-gateway.astrale.ai:view.chat',
        url: 'https://ai-gateway.astrale.ai/ui/chat',
        name: 'chat',
        handshake: 'shell',
      }),
      expect.objectContaining({ route: resolved[1], handshake: 'none' }),
    ])

    await (view.default.action as (spec: string, opts: { list: boolean }) => Promise<void>)(
      'ai-gateway.astrale.ai',
      { list: true },
    )
    expect(findAgentBrowserMock).not.toHaveBeenCalled()
    expect(abMock).not.toHaveBeenCalled()
  })

  test('resolves an explicit Domain ViewPath from its installed bundle, host included', async () => {
    const { resolveSession } = await import('../view')
    const host = { navigation: { external: { origins: ['https://provider.example'] } } }
    const views = installedDomain.domain.bindings.views.map((binding) =>
      binding.view.endsWith(':view.model') ? { ...binding, host } : binding,
    )
    bundleMock.mockImplementationOnce(async () => ({
      ...installedDomain,
      domain: { ...installedDomain.domain, bindings: { callables: [], views } },
    }))

    const result = await resolveSession('/:ai-gateway.astrale.ai:view.model', {})

    expect(bundleMock).toHaveBeenCalledWith('ai-gateway.astrale.ai')
    expect(viewsForMock).not.toHaveBeenCalled()
    expect(viewMock).not.toHaveBeenCalled()
    expect(result.view).toEqual({
      target: Path.domain(ORIGIN).raw,
      route: { ...resolved[1], host },
    })
  })

  test('opens an explicit ViewPath by every View name the Kernel admits, and only those', async () => {
    const { resolveSession } = await import('../view')
    for (const name of ['modelView', 'model_view']) {
      const key = `${ORIGIN}:view.${name}`
      bundleMock.mockImplementationOnce(async () => ({
        domain: {
          ...installedDomain.domain,
          bindings: {
            callables: [],
            views: [{ view: key, href: `https://${ORIGIN}/ui/${name}`, handshake: 'none' }],
          },
        },
        bundle: {
          root: {
            views: {
              [name]: { ref: { origin: ORIGIN, kind: 'view', name }, target: { kind: 'domain' } },
            },
          },
        },
      }))

      const result = await resolveSession(`/:${key}`, {})

      expect(result.view).toEqual({
        target: Path.domain(ORIGIN).raw,
        route: expect.objectContaining({ key, href: `https://${ORIGIN}/ui/${name}` }),
      })
    }
    expect(bundleMock).toHaveBeenCalledTimes(2)

    // A name the Kernel refuses is refused before any Kernel call.
    for (const name of ['model-view', '1model']) {
      await expect(resolveSession(`/:${ORIGIN}:view.${name}`, {})).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
        message: expect.stringContaining('/:<origin>:view.<name>'),
      })
    }
    expect(bundleMock).toHaveBeenCalledTimes(2)
    expect(viewMock).not.toHaveBeenCalled()
  })

  test('refuses a node path: Views belong to their Domain', async () => {
    const { resolveSession } = await import('../view')

    for (const spec of ['@model-id', '/models/gpt']) {
      await expect(resolveSession(spec, {})).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    }
    expect(viewMock).not.toHaveBeenCalled()
    expect(bundleMock).not.toHaveBeenCalled()
  })
})

describe('view in the sandbox of an agent', () => {
  test('says what to do before it starts anything', async () => {
    chromeBlockedMock.mockResolvedValueOnce(true)
    const command = (await import('../view')).default
    const opts = { snapshot: true, json: true }
    await expect(
      asBinary(() => command.action(`/:${ORIGIN}:view.chat`, opts), opts),
    ).rejects.toEqual(new ExitError(1))
    expect(io.failure()).toMatchObject({
      error: 'VIEW_START_FAILED',
      hint: expect.stringContaining('outside the sandbox'),
    })
    expect(abMock).not.toHaveBeenCalled()
    expect(viewMock).not.toHaveBeenCalled()
  })
})

describe('view capture timing', () => {
  test('settles the view before taking a screenshot', async () => {
    const { runSnapshotExtras } = await import('../view')

    await runSnapshotExtras({ screenshot: '/tmp/view.png' })

    const commands = abMock.mock.calls.map(([args]) => args[0])
    expect(commands.at(-1)).toBe('screenshot')
    expect(commands.slice(0, -1).every((command) => command === 'snapshot')).toBe(true)
    expect(commands.length).toBeGreaterThan(2)
  })
})

describe('view session runtime', () => {
  test('builds one serve config with the admitted origin grant and allowed identities', async () => {
    const { createViewServeConfig } = await import('../view')
    const target = { url: 'https://kernel.test', kernelIssuer: 'https://kernel.test' }
    const record = {
      id: 'v-proof',
      pid: 0,
      port: 4419,
      nonce: 'proof',
      pageUrl: 'http://127.0.0.1:4419/s/proof/',
      view: { target: Path.parse(`/:${ORIGIN}`).raw, route: resolved[0] },
      createdAt: '2026-08-26T00:00:00.000Z',
    }

    const config = createViewServeConfig(
      record,
      { allowExternalOrigin: ['https://connect.nango.dev/'] },
      target,
    )

    expect(config).toMatchObject({
      session: record,
      externalOrigins: ['https://connect.nango.dev'],
      proxy: { kernelUrl: 'https://kernel.test', issuer: 'https://kernel.test', direct: true },
    })
    expect(config.identities).toBeUndefined()
    const named = { ...record, identity: 'alice' }
    expect(
      createViewServeConfig(named, { allowIdentity: ['bob', 'alice', 'bob'] }, target).identities,
    ).toEqual(['alice', 'bob'])
    expect(() =>
      createViewServeConfig(named, { allowIdentity: ['bob'], creds: 'opaque' }, target),
    ).toThrow('requires a named CLI identity')
  })

  test('an owner-mode config carries the Admin Instance and no CLI identity at all', async () => {
    const { createViewServeConfig, establishViewOwner } = await import('../view')
    const target = { url: 'https://kernel.test', kernelIssuer: 'https://kernel.test' }
    const record = {
      id: 'v-owner',
      pid: 0,
      port: 4419,
      nonce: 'owner',
      pageUrl: 'http://127.0.0.1:4419/s/owner/',
      view: { target: Path.parse(`/:${ORIGIN}`).raw, route: resolved[0] },
      instance: 'mine',
      identity: 'Root',
      createdAt: '2026-10-13T00:00:00.000Z',
    }
    const owner = { instance: '@admin-instance', admin: { timeout: '30000' } }

    const config = createViewServeConfig(record, { owner }, target)
    expect(config.owner).toEqual(owner)
    expect(config.kernel).toEqual({
      instance: 'mine',
      url: undefined,
      as: undefined,
      creds: undefined,
      timeout: undefined,
    })
    expect(config.identities).toBeUndefined()
    for (const conflicting of [{ allowIdentity: ['bob'] }, { creds: 'opaque' }, { as: 'alice' }]) {
      expect(() => createViewServeConfig(record, { owner, ...conflicting }, target)).toThrow(
        'not as a CLI identity',
      )
      // --as-owner refuses them before asking Admin anything.
      await expect(establishViewOwner({ asOwner: true, ...conflicting })).rejects.toMatchObject({
        code: 'INVALID_OPTION',
      })
    }
    // --root is owner mode too: --as then names who asks Admin, and never reaches the View.
    const rooted = createViewServeConfig(record, { owner, root: true, as: 'alice' }, target)
    expect(rooted.owner).toEqual(owner)
    expect(rooted.kernel.as).toBeUndefined()
    await expect(establishViewOwner({ root: true, allowIdentity: ['bob'] })).rejects.toMatchObject({
      code: 'INVALID_OPTION',
    })
    await expect(establishViewOwner({ root: true, creds: 'opaque' })).rejects.toMatchObject({
      code: 'INVALID_FLAG',
    })
  })

  test('spawns the detached server from a compiled executable without its virtual Bun entry', async () => {
    const { resolveServeRuntime, viewServeInvocation } = await import('../view')

    const runtime = await resolveServeRuntime({
      executable: '/opt/astrale/bin/astrale',
      entry: '/$bunfs/root/astrale',
      exists: () => true,
      find: async () => '/usr/bin/node',
    })
    expect(runtime).toEqual({
      file: '/opt/astrale/bin/astrale',
      args: [],
    })
    expect(viewServeInvocation(runtime, '/tmp/view.config.json')).toEqual({
      file: '/opt/astrale/bin/astrale',
      args: ['__view-serve', '--config', '/tmp/view.config.json'],
    })
  })
})
