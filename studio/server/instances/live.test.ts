import { afterEach, expect, mock, test } from 'bun:test'

/**
 * Live acts as an instance's root only once that root is proven, opens no session otherwise, and
 * through the session it holds only reads: the graph's mutations are never reached. An identity the
 * root views the instance as reads through a session of its own, with credentials the proven root
 * mints as that identity, and closes at once when released.
 */
import type { SessionAuth } from '../../../src/lib/client-session'
import type { RootAccess } from '../../shared/contracts/project'
import type { EphemeralSession } from './live-session'

let root: RootAccess = { status: 'none' }
/** Each session opened, as whom; and what the session's graph was asked. */
let sessions: { instance: string; as: string }[] = []
let intents: unknown[] = []
let queried: unknown[] = []
let mutated = 0
let closed = 0
let refuseSession: string | undefined
/** What the root was asked to mint, and how it answers. */
let minted: { identity: string; ttlSeconds: number }[] = []
let mint: (identity: string) => Promise<string> = async (identity) => token(identity)
/** Each viewer's session, the credentials it presented, and how its reads answer. */
let viewers: { url: string; presented: string[]; closed: boolean }[] = []
let answer: () => unknown = () => ({ count: 2, more: false })
/** Each file asked of a session's content service, and by whom; and what was uploaded. */
let downloaded: { by: string; node: string; property: string }[] = []
let uploaded = 0
/** Each batch of Policy checks the Kernel decided, and for whom. */
let decisions: { by: string; checks: unknown[] }[] = []
/** The Schema each installed Domain runs, as the instance's Schema service answers it. */
let bundles: Record<string, { root: unknown; closure: unknown[] }> = {}
const BYTES = new Uint8Array([1, 2, 3])

/** A compact credential as `sub`, as the Kernel's impersonation answers one (unsigned here). */
function token(sub: string, seconds = 120): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const exp = Math.floor(Date.now() / 1000) + seconds
  return `${part({ alg: 'ES256', typ: 'JWT' })}.${part({ sub, exp, iss: 'https://test' })}.c2ln`
}

const subjectOf = (credential: string) =>
  JSON.parse(Buffer.from(credential.split('.')[1]!, 'base64url').toString()).sub as string

mock.module('./root', () => ({
  currentRootOf: async () => root,
  rootAccessOf: async () => new Map(),
}))
// each module keeps what the test does not replace
const target = await import('../../../src/connection/target')
const connection = await import('../../../src/connection')
mock.module('../../../src/connection/target', () => ({
  ...target,
  resolveConnectionTarget: async ({ instance }: { instance: string }) => ({
    url: `https://${instance}.example.test`,
    kernelIssuer: `https://${instance}.example.test`,
  }),
}))
mock.module('../../../src/connection', () => ({
  ...connection,
  withClientSession: async (
    options: { instance: string; as: string },
    run: (context: unknown) => Promise<void>,
    intent: unknown,
  ) => {
    sessions.push(options)
    intents.push(intent)
    if (refuseSession) throw new Error(refuseSession)
    await run({
      target: { url: `https://${options.instance}.example.test` },
      session: {
        schema: {
          bundle: async (origin: string) => ({
            bundle: bundles[origin] ?? { root: { origin, classes: {} }, closure: [] },
          }),
        },
        content: {
          download: async (location: { node: string; property: string }) => {
            downloaded.push({ by: options.as, ...location })
            return { body: BYTES, mediaType: 'application/octet-stream' }
          },
          upload: async () => {
            uploaded += 1
          },
        },
      },
      graph: {
        query: async (document: unknown) => {
          queried.push(document)
          return { count: 3, more: false }
        },
        mutate: async () => {
          mutated += 1
        },
      },
      auth: {
        token: 'not for Live',
        can: async (checks: unknown[]) => {
          decisions.push({ by: options.as, checks })
          return checks.map(() => true)
        },
        impersonate: async (input: { identity: string; ttlSeconds: number }) => {
          minted.push(input)
          return mint(input.identity)
        },
      },
    })
    closed += 1
  },
}))
// a viewer's session, held in memory: what it presents, and what it is answered
const real = await import('./live-session')
const open = (target: { url: string }, auth: SessionAuth): EphemeralSession => {
  const viewer = { url: target.url, presented: [] as string[], closed: false }
  viewers.push(viewer)
  return {
    schema: {} as EphemeralSession['schema'],
    auth: {
      can: (async (checks: unknown[]) => {
        decisions.push({ by: 'viewer', checks })
        return checks.map(() => false)
      }) as unknown as EphemeralSession['auth']['can'],
    },
    content: {
      download: (async (location: { node: string; property: string }) => {
        const signal = new AbortController().signal
        const call = { target: '/', input: {} } as unknown as Parameters<SessionAuth['resolve']>[0]
        const presented = (await auth.resolve(call, signal)) as { credential: string }
        viewer.presented.push(presented.credential)
        downloaded.push({ by: subjectOf(presented.credential), ...location })
        return { body: BYTES, mediaType: 'application/octet-stream' }
      }) as unknown as EphemeralSession['content']['download'],
    },
    call: (async (
      call: Parameters<SessionAuth['resolve']>[0],
      request?: { signal?: AbortSignal },
    ) => {
      const signal = request?.signal ?? new AbortController().signal
      const presented = (await auth.resolve(call, signal)) as { credential: string }
      viewer.presented.push(presented.credential)
      return answer()
    }) as unknown as EphemeralSession['call'],
    close: () => {
      viewer.closed = true
    },
  }
}
// the module is replaced in place: keep the adapter itself, before it is
const { impersonatedSession } = real
mock.module('./live-session', () => ({
  ...real,
  impersonatedSession: (...[target, mintAs]: Parameters<typeof impersonatedSession>) =>
    impersonatedSession(target, mintAs, open),
}))

const { liveFile, liveQuery, liveRead, releaseReader } = await import('./live')

afterEach(() => {
  root = { status: 'none' }
  sessions = []
  intents = []
  queried = []
  mutated = 0
  closed = 0
  refuseSession = undefined
  minted = []
  mint = async (identity) => token(identity)
  viewers = []
  answer = () => ({ count: 2, more: false })
  downloaded = []
  uploaded = 0
  decisions = []
  bundles = {}
})

const signal = new AbortController().signal
const count = {
  source: 'graph',
  method: 'count',
  input: { nodes: ['test.example:class.Task'] },
} as const

test('no root, or a root not proven: every read is refused, and no session is opened', async () => {
  expect(await liveRead({ instance: 'alpha' }, [count, count], signal)).toEqual([
    { ok: false, error: 'You hold no root identity on this instance.' },
    { ok: false, error: 'You hold no root identity on this instance.' },
  ])
  root = {
    status: 'unproven',
    identity: 'test-root',
    reason: 'The instance no longer publishes this root key.',
  }
  expect(await liveRead({ instance: 'alpha' }, [count], signal)).toEqual([
    { ok: false, error: 'The instance no longer publishes this root key.' },
  ])
  expect(
    await liveQuery({
      reader: { instance: 'alpha' },
      root: '/nowhere',
      schema: '/nowhere/schema/index.ts',
      origin: 'test.example',
      file: 'queries/tasks.ts',
      exported: 'tasks',
      value: {},
      signal,
    }),
  ).toEqual({
    ok: false,
    kind: 'refused',
    error: 'The instance no longer publishes this root key.',
  })
  expect(sessions).toEqual([])
})

test('a proven root reads as itself, through Queries only', async () => {
  root = { status: 'proven', identity: 'test-root' }
  const answers = await liveRead(
    { instance: 'beta' },
    [
      // what is not a Class name is dropped, and a count reads no further than its bound
      {
        source: 'graph',
        method: 'count',
        input: { nodes: ['test.example:class.Task', 5, {}], upTo: 1e12 },
      },
      // a method outside the reads is refused on its own, the others answer
      { source: 'graph', method: 'mutate', input: {} },
      { source: 'finder', method: 'constructor', input: {} },
    ],
    signal,
  )
  expect(answers).toEqual([
    { ok: true, value: { value: 3, more: false } },
    { ok: false, error: 'No read mutate.' },
    { ok: false, error: 'No read constructor.' },
  ])
  expect(sessions).toEqual([{ instance: 'beta', as: 'test-root' }])
  expect(queried).toEqual([
    { query: 'astrale.query/7', count: { nodes: ['test.example:class.Task'] }, upTo: 10_000 },
  ])
  expect(mutated).toBe(0)
  // the session is kept for the next read
  await liveRead({ instance: 'beta' }, [count], signal)
  expect(sessions).toHaveLength(1)
})

test('a root that stops being proven closes its session', async () => {
  root = { status: 'proven', identity: 'test-root' }
  await liveRead({ instance: 'gamma' }, [count], signal)
  expect(closed).toBe(0)
  root = {
    status: 'unproven',
    identity: 'test-root',
    reason: 'The instance no longer publishes this root key.',
  }
  expect(await liveRead({ instance: 'gamma' }, [count], signal)).toEqual([
    { ok: false, error: 'The instance no longer publishes this root key.' },
  ])
  await Bun.sleep(0)
  expect(closed).toBe(1)
})

test('a session the instance refuses refuses the reads with its reason', async () => {
  root = { status: 'proven', identity: 'test-root' }
  refuseSession = 'The credential exchange was refused.'
  expect(await liveRead({ instance: 'delta' }, [count], signal)).toEqual([
    { ok: false, error: 'The credential exchange was refused.' },
  ])
})

test('a viewer reads as itself, through its own session, with credentials the proven root mints', async () => {
  root = { status: 'proven', identity: 'test-root' }
  const reader = { instance: 'epsilon', as: 'ada' }
  expect(await liveRead(reader, [count], signal)).toEqual([
    { ok: true, value: { value: 2, more: false } },
  ])
  // the root's session mints, its carrier outliving every credential it mints, and reads nothing
  expect(sessions).toEqual([{ instance: 'epsilon', as: 'test-root' }])
  expect(intents).toEqual([{ principal: 'caller', nestedTtlSeconds: 120 }])
  expect(queried).toEqual([])
  expect(minted).toEqual([{ identity: 'ada', ttlSeconds: 120 }])
  // the viewer's session reaches the root's Kernel, presenting the identity's own credential
  expect(viewers).toHaveLength(1)
  expect(viewers[0]!.url).toBe('https://epsilon.example.test')
  expect(viewers[0]!.presented.map(subjectOf)).toEqual(['ada'])
  // a credential that still covers a delegation serves the next read: no other is minted
  await liveRead(reader, [count, count], signal)
  expect(minted).toHaveLength(1)
  expect(viewers).toHaveLength(1)
  expect(viewers[0]!.presented.map(subjectOf)).toEqual(['ada', 'ada', 'ada'])
})

test('a viewer’s session is narrowed to reads, as the root’s is', async () => {
  root = { status: 'proven', identity: 'test-root' }
  expect(
    await liveRead(
      { instance: 'zeta', as: 'ada' },
      [{ source: 'graph', method: 'mutate', input: {} }],
      signal,
    ),
  ).toEqual([{ ok: false, error: 'No read mutate.' }])
  // nothing was minted for a read that is no read
  expect(minted).toEqual([])
})

test('Policy checks are decided by the Kernel as the reader, each in its own session', async () => {
  root = { status: 'proven', identity: 'test-root' }
  const check = { policy: { origin: 'desk', kind: 'policy', name: 'Staff' }, object: 'n1' }
  const can = { source: 'graph', method: 'can', input: { checks: [check] } } as const
  expect(await liveRead({ instance: 'theta' }, [can], signal)).toEqual([
    { ok: true, value: [true] },
  ])
  expect(await liveRead({ instance: 'theta', as: 'ada' }, [can], signal)).toEqual([
    { ok: true, value: [false] },
  ])
  expect(decisions).toEqual([
    { by: 'test-root', checks: [check] },
    { by: 'viewer', checks: [check] },
  ])
  // a decision executes nothing, and is no Query
  expect(queried).toEqual([])
  expect(mutated).toBe(0)
})

test('what the instance denies the viewer is answered as no access', async () => {
  root = { status: 'proven', identity: 'test-root' }
  answer = () => {
    throw Object.assign(new Error('Access denied.'), { code: 2004 })
  }
  expect(await liveRead({ instance: 'eta', as: 'ada' }, [count], signal)).toEqual([
    { ok: false, error: 'Access denied.', denied: true },
  ])
})

test('a credential the root may not mint is refused as View as, never as the viewer’s access', async () => {
  root = { status: 'proven', identity: 'test-root' }
  mint = async () => {
    throw Object.assign(new Error('Access denied.'), { code: 2004 })
  }
  const [answered] = await liveRead({ instance: 'theta', as: 'ada' }, [count], signal)
  expect(answered).toMatchObject({ ok: false })
  expect(answered).not.toHaveProperty('denied')
  expect((answered as { error: string }).error).toContain('The instance refused to view it as ada')
})

test('a credential that names another identity is refused', async () => {
  root = { status: 'proven', identity: 'test-root' }
  mint = async () => token('someone-else')
  const [answered] = await liveRead({ instance: 'iota', as: 'ada' }, [count], signal)
  expect(answered).toMatchObject({ ok: false })
  expect((answered as { error: string }).error).toContain('names another identity')
  expect(viewers[0]?.presented ?? []).toEqual([])
})

test('releasing a viewer closes its session at once, and leaves the root’s', async () => {
  root = { status: 'proven', identity: 'test-root' }
  await liveRead({ instance: 'kappa', as: 'ada' }, [count], signal)
  await liveRead({ instance: 'kappa' }, [count], signal)
  releaseReader({ instance: 'kappa', as: 'ada' })
  await Bun.sleep(0)
  expect(viewers[0]!.closed).toBe(true)
  expect(closed).toBe(0)
  // viewed as again, it starts over: a new session, and a new credential
  await liveRead({ instance: 'kappa', as: 'ada' }, [count], signal)
  expect(viewers).toHaveLength(2)
  expect(minted).toHaveLength(2)
})

test('a root no longer proven closes its viewers and mints nothing more', async () => {
  root = { status: 'proven', identity: 'test-root' }
  await liveRead({ instance: 'lambda', as: 'ada' }, [count], signal)
  root = { status: 'none' }
  expect(await liveRead({ instance: 'lambda', as: 'ada' }, [count], signal)).toEqual([
    { ok: false, error: 'You hold no root identity on this instance.' },
  ])
  await Bun.sleep(0)
  expect(viewers[0]!.closed).toBe(true)
  expect(closed).toBe(1)
  expect(minted).toHaveLength(1)
})

test('a file’s bytes are read as the reader, through the content service’s downloads alone', async () => {
  const location = { node: 'invoice-1', property: 'test.example:class.Invoice.property.receipt' }
  expect(await liveFile({ instance: 'kappa' }, location, signal)).toEqual({
    ok: false,
    error: 'You hold no root identity on this instance.',
    refused: true,
  })
  expect(downloaded).toEqual([])
  root = { status: 'proven', identity: 'test-root' }
  const read = await liveFile({ instance: 'kappa' }, location, signal)
  expect(read.ok && read.bytes.body).toBe(BYTES)
  // as a viewer: the viewer's own credential reads it, and the Kernel decides what it may read
  await liveFile({ instance: 'kappa', as: 'ada' }, location, signal)
  expect(downloaded).toEqual([
    { by: 'test-root', ...location },
    { by: 'ada', ...location },
  ])
  expect(uploaded).toBe(0)
})

test('which Properties of a Class hold a file is read from the Schema the instance runs', async () => {
  root = { status: 'proven', identity: 'test-root' }
  const blob = {
    type: 'object',
    'x-astrale-value-kind': 'blob',
    properties: { size: { type: 'integer', maximum: 1024 } },
  }
  bundles['test.example'] = {
    root: {
      origin: 'test.example',
      classes: {
        Invoice: {
          extends: [{ origin: 'test.example', name: 'Document' }],
          properties: { total: { schema: { type: 'number' } } },
        },
        Document: { properties: { receipt: { schema: blob } } },
      },
    },
    closure: [],
  }
  expect(
    await liveRead(
      { instance: 'lambda' },
      [{ source: 'graph', method: 'files', input: { class: 'test.example:class.Invoice' } }],
      signal,
    ),
  ).toEqual([
    { ok: true, value: { 'test.example:class.Document.property.receipt': { maxBytes: 1024 } } },
  ])
})
