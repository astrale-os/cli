import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'

import type { HostViews } from '../../host'
import type { ViewInfo } from '../../shared/contracts/schema'

import { STUDIO_CLI_DESCRIPTOR_ENV } from '../cli'
import { installTestHost } from '../test-host'
import { getViewRuntime, launchViewSession } from './session'

const priorDescriptor = process.env[STUDIO_CLI_DESCRIPTOR_ENV]
const view = { slug: 'issues', kind: 'unknown' } satisfies ViewInfo
const origin = 'issues.example.dev'

beforeEach(() => {
  process.env[STUDIO_CLI_DESCRIPTOR_ENV] = JSON.stringify({
    version: 1,
    executable: '/cli/astrale',
    args: [],
  })
})

afterEach(() => {
  if (priorDescriptor === undefined) delete process.env[STUDIO_CLI_DESCRIPTOR_ENV]
  else process.env[STUDIO_CLI_DESCRIPTOR_ENV] = priorDescriptor
})

/** The CLI as a View session reaches it: `active` the instance it uses, every instance owned. */
function cli(active: string, opened: unknown[] = [], views: Partial<HostViews> = {}): void {
  installTestHost({
    instances: { active: async () => active },
    views: {
      ownership: async () => ({ status: 'owned', instance: '@admin-instance' }),
      refusal: (ownership) => `Not yours: ${ownership.status}.`,
      path: (of, name) => `${of} / ${name}`,
      open: async (input) => {
        opened.push(input)
        return {
          id: 'v-a1b2',
          pageUrl: 'http://127.0.0.1:4419/s/nonce/',
          view: { route: { href: 'https://issues.example/ui/issues' } },
        }
      },
      ...views,
    },
  })
}

test('launches the host’s ViewPath on the instance the preparation pinned', async () => {
  cli('staging')
  const runtime = await getViewRuntime('/workspace', origin, view)
  expect(runtime).toEqual({
    preparationId: expect.stringMatching(/^[0-9a-f]{24}$/),
    instance: 'staging',
  })

  const opened: unknown[] = []
  cli('staging', opened)
  const request = { preparationId: runtime.preparationId }
  expect(await launchViewSession('/workspace', origin, view, request, 2000)).toEqual({
    status: 'ready',
    sessionId: 'v-a1b2',
    pageUrl: 'http://127.0.0.1:4419/s/nonce/',
  })
  expect(opened).toEqual([
    {
      // the View's ViewPath, as the host names it
      viewPath: 'issues.example.dev / issues',
      instance: 'staging',
      // Opened as the owner of the exact Admin Instance serving the active instance.
      owner: '@admin-instance',
      timeoutMs: 20_000,
      idleMs: 8 * 60 * 60_000,
      serveRuntime: { file: '/cli/astrale', args: [] },
    },
  ])
})

test('refuses a launch the preparation does not cover', async () => {
  cli('staging')
  const { preparationId } = await getViewRuntime('/workspace', origin, view)
  const launch = (root: string, active: string, views: Partial<HostViews> = {}) => {
    cli(active, [], views)
    return launchViewSession(root, origin, view, { preparationId }, 2000)
  }

  // another workspace, or an instance switched since the View was shown
  expect(await launch('/other', 'staging')).toMatchObject({ status: 'unavailable' })
  expect(await launch('/workspace', 'production')).toEqual({
    status: 'unavailable',
    reason: 'The active instance changed. Refresh the view and try again.',
  })
  expect(
    await launch('/workspace', 'staging', {
      open: async () => {
        throw new Error('Permission denied.')
      },
    }),
  ).toEqual({ status: 'unavailable', reason: 'Permission denied.' })
  // nor is a session the CLI returned without its page or its route
  for (const session of [{ id: 'v-a1b2' }, { id: 'v-a1b2', pageUrl: 'http://127.0.0.1:4419/s/' }])
    expect(await launch('/workspace', 'staging', { open: async () => session as never })).toEqual({
      status: 'unavailable',
      reason: '`astrale view` returned an invalid session.',
    })

  // ten minutes on, the preparation is gone rather than reused for a stale instance
  setSystemTime(new Date(Date.now() + 10 * 60_000))
  try {
    expect(await launch('/workspace', 'staging')).toEqual({
      status: 'unavailable',
      reason: 'The view preparation expired. Refresh the view and try again.',
    })
  } finally {
    setSystemTime()
  }
})

test('opens Views only on an instance its user owns in Admin, and says why otherwise in the CLI’s words', async () => {
  cli('staging')
  const { preparationId } = await getViewRuntime('/workspace', origin, view)
  const opened: unknown[] = []
  const launch = (ownership: HostViews['ownership']) => {
    cli('staging', opened, { ownership })
    return launchViewSession('/workspace', origin, view, { preparationId }, 2000)
  }

  expect(await launch(async () => ({ status: 'not-owner', instance: '@admin-instance' }))).toEqual({
    status: 'unavailable',
    reason: 'Not yours: not-owner.',
  })
  // A local dev Kernel, or any bookmark no Admin Instance of the user's serves.
  expect(await launch(async () => ({ status: 'not-managed' }))).toEqual({
    status: 'unavailable',
    reason: 'Not yours: not-managed.',
  })
  expect(await launch(async () => ({ status: 'ambiguous' }))).toEqual({
    status: 'unavailable',
    reason: 'Not yours: ambiguous.',
  })
  // Admin not answering is never read as ownership.
  expect(
    await launch(async () => {
      throw new Error('Admin is unreachable.')
    }),
  ).toEqual({
    status: 'unavailable',
    reason: 'Studio could not verify in Admin that you own this instance: Admin is unreachable.',
  })
  expect(opened).toEqual([])
})
