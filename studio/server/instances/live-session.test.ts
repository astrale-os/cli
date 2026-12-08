import { expect, test } from 'bun:test'

import type { ConnectionTarget } from '../../../src/connection/target'
/**
 * The impersonated adapter: nothing is minted before a read, every read presents the identity's own
 * credential, its graph only reads, its routes stay in memory, and closing it ends it.
 */
import type { SessionAuth, SessionCredential } from '../../../src/lib/client-session'

import {
  DELEGATION_TTL_SECONDS,
  type EphemeralSession,
  ephemeralOptions,
  impersonatedSession,
} from './live-session'

const target = {
  url: 'https://instance.example.test',
  kernelIssuer: 'https://instance.example.test',
} as ConnectionTarget

const credentialAs = (sub: string): SessionCredential => ({
  credential: `credential-of-${sub}`,
  expiresAt: Date.now() + 120_000,
})

/** A session that presents what its auth resolves, and answers every call with `answer`. */
function fake(answer: () => unknown = () => ({ count: 1, more: false })) {
  const seen = {
    presented: [] as string[],
    calls: 0,
    uploads: 0,
    closed: false,
    auth: undefined as unknown,
  }
  const open = (_target: ConnectionTarget, auth: SessionAuth): EphemeralSession => {
    seen.auth = auth
    return {
      schema: {} as EphemeralSession['schema'],
      auth: { can: (async () => []) as unknown as EphemeralSession['auth']['can'] },
      content: {
        download: async () => ({ body: new Uint8Array(), mediaType: 'text/plain' }),
        upload: async () => {
          seen.uploads += 1
        },
      } as unknown as EphemeralSession['content'],
      call: (async (call: Parameters<SessionAuth['resolve']>[0]) => {
        seen.calls += 1
        const { credential } = (await auth.resolve(call, new AbortController().signal)) as {
          credential: string
        }
        seen.presented.push(credential)
        return answer()
      }) as unknown as EphemeralSession['call'],
      close: () => {
        seen.closed = true
      },
    }
  }
  return { seen, open }
}

test('nothing is minted before a read; each read presents the identity’s own credential', async () => {
  const { seen, open } = fake()
  let mints = 0
  const held = impersonatedSession(
    target,
    async () => {
      mints += 1
      return credentialAs('ada')
    },
    open,
  )
  const session = await held.opened
  expect(mints).toBe(0)
  expect((seen.auth as SessionAuth).ttlSeconds).toBe(DELEGATION_TTL_SECONDS)
  expect(session.target).toBe(target)
  // a viewer's session mints nothing of its own
  expect(session.impersonate).toBeUndefined()
  const signal = new AbortController().signal
  const document = { query: 'astrale.query/7', count: { nodes: ['a:class.B'] } }
  expect(await session.graph.query(document, { signal })).toEqual({ count: 1, more: false })
  expect(await session.graph.query(document, { signal })).toEqual({ count: 1, more: false })
  // one credential, still covering a delegation, serves both reads
  expect(mints).toBe(1)
  expect(seen.presented).toEqual(['credential-of-ada', 'credential-of-ada'])
  held.close()
})

test('its graph only reads: anything but a Query never reaches the instance', async () => {
  const { seen, open } = fake()
  const held = impersonatedSession(target, async () => credentialAs('ada'), open)
  const session = await held.opened
  const graph = session.graph as unknown as Record<string, unknown>
  expect(graph.mutate).toBeUndefined()
  expect(graph.call).toBeUndefined()
  await expect(session.graph.query({ mutate: {} }, {})).rejects.toThrow('Live only reads')
  expect(seen.calls).toBe(0)
  held.close()
})

test('its content service only downloads: nothing is uploaded through it', async () => {
  const { seen, open } = fake()
  const held = impersonatedSession(target, async () => credentialAs('ada'), open)
  const session = await held.opened
  expect(Object.keys(session.content)).toEqual(['download'])
  expect((session.content as unknown as Record<string, unknown>).upload).toBeUndefined()
  expect(seen.uploads).toBe(0)
  held.close()
})

test('closing it closes the session and ends it', async () => {
  const { seen, open } = fake()
  const held = impersonatedSession(target, async () => credentialAs('ada'), open)
  let ended = false
  void held.ended.then(() => {
    ended = true
  })
  held.close()
  await Bun.sleep(0)
  expect(seen.closed).toBe(true)
  expect(ended).toBe(true)
})

test('its routes are held in memory: nothing of it reaches the CLI’s state on disk', () => {
  const auth = { ttlSeconds: 60, resolve: async () => ({ kind: 'anonymous' }) } as SessionAuth
  const options = ephemeralOptions(target, auth)
  expect('routeStore' in options).toBe(false)
  expect(options.auth).toBe(auth)
  expect(options.url).toBe(target.kernelIssuer)
})
