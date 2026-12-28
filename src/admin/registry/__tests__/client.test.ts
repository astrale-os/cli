import { ResponseError, TransportError } from '@astrale-os/sdk/client'
import { describe, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  refusedForNow,
  routedDomain,
  type WireAnswer,
} from '../../../__tests__/fixtures/routed-domain'
import { markSentAgain } from '../../../connection/reasons'
import { AstraleError } from '../../../errors'
import { connectAdminRegistry } from '../client'
import { registryFailure } from '../failure'
import { RegistryError } from '../model'
import {
  BUNDLE_MEDIA_TYPE,
  declared,
  digestOf,
  fakeAdmin,
  publication,
  release,
  REVISION,
  type FakeAdminOptions,
  type FakeDomain,
} from './fake-admin'

const ORIGIN = 'issues.astrale.ai'
const VERIFY_AT = 'https://console.example.test/domains'
const notProven = (origin: string, reason: string) =>
  declared(
    4001,
    'DOMAIN_ORIGIN_NOT_PROVEN',
    { origin, reason, verifyAt: VERIFY_AT },
    'Prove that this origin is yours first.',
  )
const r140 = release('r140')
const r142 = release('r142')
const r143 = release('r143')
const r150 = release('r150')
const r200 = release('r200')

function domain(over: Partial<FakeDomain> = {}): FakeDomain {
  return {
    id: 'domain-issues',
    origin: ORIGIN,
    admins: new Set(['publisher']),
    installers: new Set(['installer']),
    publications: [
      publication('p142', '1.4.2', r142, { yankedAt: '2026-10-01T00:00:00.000Z' }),
      publication('p150', '1.5.0', r150, {
        commit: 'a'.repeat(40),
        verifiedAt: '2026-10-04T11:00:00.000Z',
      }),
      publication('p200rc', '2.0.0-rc.1', r200, { dirty: true }),
      publication('p143', '1.4.3', r143),
      publication('p1100', '1.10.0', r140),
    ],
    ...over,
  }
}

async function refusalOf<Refusal extends AstraleError = RegistryError>(
  promise: Promise<unknown>,
  kind: abstract new (...args: never[]) => Refusal = RegistryError as never,
): Promise<Refusal> {
  const error = await promise.then(
    () => undefined,
    (error: unknown) => error,
  )
  expect(error).toBeInstanceOf(kind)
  return error as Refusal
}

/** An Admin whose graph Query fails with `cause`. */
function failingQuery(cause: unknown) {
  const admin = fakeAdmin({ caller: 'installer', domains: [domain()] })
  return connectAdminRegistry({
    ...admin.context,
    graph: {
      query: async () => {
        throw cause
      },
    },
  } as never)
}

describe('the Publications of several origins', () => {
  const others = Array.from({ length: 17 }, (_, index) =>
    domain({
      id: `domain-${index}`,
      origin: `app-${index}.example.test`,
      publications: [publication(`p-${index}`, '1.0.0', r140)],
    }),
  )

  test('sixteen origins take one Query, each Publication under its own origin', async () => {
    const admin = fakeAdmin({ caller: 'installer', domains: [domain(), ...others] })
    const registry = connectAdminRegistry(admin.context)
    const origins = [ORIGIN, ...others.slice(0, 15).map((entry) => entry.origin)]
    const read = await registry.publications(origins)
    expect(admin.queries).toHaveLength(1)
    expect([...read.keys()]).toEqual(origins)
    expect(read.get(ORIGIN)).toEqual((await registry.index(ORIGIN)).publications)
    expect(read.get('app-3.example.test')?.map((entry) => entry.version)).toEqual(['1.0.0'])

    admin.queries.length = 0
    expect((await registry.publications(others.map((entry) => entry.origin))).size).toBe(17)
    expect(admin.queries).toHaveLength(2)
  })

  test('an origin not registered, or without a readable version, has none', async () => {
    const hidden = domain({ installers: new Set(), catalogReaders: new Set(['installer']) })
    const admin = fakeAdmin({ caller: 'installer', domains: [hidden] })
    const read = await connectAdminRegistry(admin.context).publications([ORIGIN, 'gone.example'])
    expect([...read]).toEqual([
      [ORIGIN, []],
      ['gone.example', []],
    ])
    expect(admin.queries).toHaveLength(1)
  })

  test('an answer without the Domain of a Publication is refused', async () => {
    const admin = fakeAdmin({ caller: 'installer', domains: [domain()] })
    const query = async (...asked: Parameters<typeof admin.context.graph.query>) => {
      const answer = (await admin.context.graph.query(...asked)) as never as {
        readonly list: { readonly items: { branches: object }[] }
      }
      for (const item of answer.list.items) item.branches = {}
      return answer
    }
    const registry = connectAdminRegistry({ ...admin.context, graph: { query } } as never)
    const refusal = await refusalOf(registry.publications([ORIGIN]))
    expect(refusal.code).toBe('REGISTRY_UNAVAILABLE')
    expect(refusal.details).toMatchObject({ reason: 'response-invalid' })
  })
})

describe('registry index (Résolution [.78020] [.79495])', () => {
  test('an installer reads every version in one Query, highest precedence first', async () => {
    const admin = fakeAdmin({ caller: 'installer', domains: [domain()] })
    const index = await connectAdminRegistry(admin.context).index(ORIGIN)

    expect(index.format).toBe('astrale.registry-index')
    expect(index.version).toBe(1)
    expect(index.origin).toBe(ORIGIN)
    expect(index.publications.map((entry) => entry.version)).toEqual([
      '2.0.0-rc.1',
      '1.10.0',
      '1.5.0',
      '1.4.3',
      '1.4.2',
    ])
    expect(admin.queries).toHaveLength(1)
    expect(admin.calls).toHaveLength(0)
    const [first] = index.publications.filter((entry) => entry.version === '1.5.0')
    expect(first).toEqual({
      version: '1.5.0',
      url: r150.url,
      releaseDigest: r150.releaseDigest,
      buildDigest: r150.buildDigest,
      schemaRevision: REVISION,
      dependencies: [{ origin: 'shell.astrale.ai', revision: REVISION }],
      commit: 'a'.repeat(40),
      dirty: false,
      yanked: false,
      publishedAt: '2026-10-04T10:00:00.000Z',
    })
    const yanked = index.publications.find((entry) => entry.version === '1.4.2')!
    expect(yanked.yanked).toBe(true)
    expect(index.publications.find((entry) => entry.version === '2.0.0-rc.1')!.dirty).toBe(true)
  })

  test('the Query reads Publications through publication_of_domain and never reads access edges (AM-53)', async () => {
    const admin = fakeAdmin({ caller: 'installer', domains: [domain()] })
    await connectAdminRegistry(admin.context).index(ORIGIN)
    const text = JSON.stringify(admin.queries)
    expect(text).toContain('"nodes":["admin.astrale.ai:class.Publication"]')
    expect(text).toContain('"admin.astrale.ai:class.Domain.property.origin"')
    expect(text).not.toContain('RegisteredDomain')
    expect(text).toContain('"via":["admin.astrale.ai:class.publication_of_domain"]')
    expect(text).toContain('"direction":"outgoing"')
    expect(text).not.toContain('domain_admin')
    expect(text).not.toContain('domain_installer')
  })

  test("a Domain without versions, or a Fleet catalog member's read, is an empty index", async () => {
    for (const admin of [
      fakeAdmin({ caller: 'installer', domains: [domain({ publications: [] })] }),
      fakeAdmin({
        caller: 'fleet-member',
        domains: [domain({ catalogReaders: new Set(['fleet-member']) })],
      }),
    ]) {
      expect((await connectAdminRegistry(admin.context).index(ORIGIN)).publications).toEqual([])
      expect(admin.queries).toHaveLength(2)
    }
  })

  test('an unreadable Domain and an absent one are the same refusal', async () => {
    const outsider = fakeAdmin({ caller: 'outsider', domains: [domain()] })
    const hidden = await refusalOf(connectAdminRegistry(outsider.context).index(ORIGIN))
    const absent = await refusalOf(
      connectAdminRegistry(fakeAdmin({ caller: 'installer', domains: [] }).context).index(ORIGIN),
    )
    expect(hidden.code).toBe('REGISTRY_DOMAIN_NOT_FOUND')
    expect({ code: hidden.code, message: hidden.message, details: hidden.details }).toEqual({
      code: absent.code,
      message: absent.message,
      details: absent.details,
    })
  })

  test('an answer this CLI cannot read is never guessed', async () => {
    const admin = fakeAdmin({
      caller: 'installer',
      domains: [domain({ publications: [publication('px', 'v1.0.0', r150)] })],
    })
    const error = await refusalOf(connectAdminRegistry(admin.context).index(ORIGIN))
    expect(error.code).toBe('REGISTRY_UNAVAILABLE')
    expect(error.details).toEqual({ reason: 'response-invalid' })
  })

  test.each([
    [
      TransportError.invocation('connect refused', { phase: 'connect', delivery: 'not-sent' }),
      { reason: 'transport', phase: 'connect', delivery: 'not-sent', retryable: true },
    ],
    [
      declared(5001, 'CAPACITY_EXHAUSTED', { retryAfterMs: 1_000 }),
      { status: 5001, reason: 'CAPACITY_EXHAUSTED', retryable: true },
    ],
    [
      new ResponseError(5002 as never, 'unknown', 'inv' as never),
      { status: 5002, retryable: true },
    ],
    [new ResponseError(5000 as never, 'internal', 'inv' as never), { status: 5000 }],
  ])(
    'an unanswered or refused read is REGISTRY_UNAVAILABLE, retryable only when nothing ran (%#)',
    async (cause, details) => {
      const error = await refusalOf(failingQuery(cause).index(ORIGIN))
      expect({ code: error.code, details: error.details }).toEqual({
        code: 'REGISTRY_UNAVAILABLE',
        details,
      })
    },
  )
})

describe('registry claim (first claim of an origin)', () => {
  const CLAIMED = 'tasks.acme.example'

  test('an origin no one has goes to its caller, who then reads and publishes it', async () => {
    const admin = fakeAdmin({ caller: 'publisher', domains: [], releases: [r150] })
    const registry = connectAdminRegistry(admin.context)
    expect((await refusalOf(registry.index(CLAIMED))).code).toBe('REGISTRY_DOMAIN_NOT_FOUND')

    expect(await registry.claim(CLAIMED)).toEqual({
      format: 'astrale.registry-claim-result',
      version: 1,
      origin: CLAIMED,
    })
    // One static call on the Domain class, naming the origin and no administrator.
    expect(admin.calls).toEqual([
      { target: '/:admin.astrale.ai:class.Domain:create', input: { origin: CLAIMED } },
    ])
    expect((await registry.index(CLAIMED)).publications).toEqual([])
    // A rerun by the Domain's administrator answers the same and writes nothing.
    expect(await registry.claim(CLAIMED)).toEqual(await registry.claim(CLAIMED))
    expect(admin.calls).toHaveLength(3)
    const published = await registry.publish({
      format: 'astrale.registry-publish-request',
      version: 1,
      publication: {
        origin: CLAIMED,
        version: '0.1.0',
        url: r150.url,
        releaseDigest: r150.releaseDigest,
        dirty: false,
      },
    })
    expect(published.status).toBe('created')
  })

  test('an origin another account holds is REGISTRY_ORIGIN_CLAIMED', async () => {
    const admin = fakeAdmin({ caller: 'publisher', domains: [] })
    const registry = connectAdminRegistry(admin.context)
    await registry.claim(CLAIMED)
    admin.as('someone-else')
    const refused = await refusalOf(registry.claim(CLAIMED))
    expect(refused.code).toBe('REGISTRY_ORIGIN_CLAIMED')
    expect(refused.details?.retryable).toBeUndefined()
  })

  test('an origin under astrale.ai is REGISTRY_ORIGIN_RESERVED, except for an operator', async () => {
    const admin = fakeAdmin({
      caller: 'publisher',
      domains: [],
      operators: new Set(['operator']),
    })
    const registry = connectAdminRegistry(admin.context)
    const refused = await refusalOf(registry.claim('new.astrale.ai'))
    expect(refused.code).toBe('REGISTRY_ORIGIN_RESERVED')
    expect(refused.details).toEqual({ origin: 'new.astrale.ai' })
    admin.as('operator')
    expect((await registry.claim('new.astrale.ai')).origin).toBe('new.astrale.ai')
  })

  test('every namespace of Astrale is named by the reserved refusal', async () => {
    const admin = fakeAdmin({ caller: 'publisher', domains: [] })
    const refused = await refusalOf(connectAdminRegistry(admin.context).claim('new.astrale.net'))
    expect(refused.code).toBe('REGISTRY_ORIGIN_RESERVED')
    expect(refused.message).toBe(
      'Origins under astrale.ai, astrale.app, astrale.cloud and astrale.net are registered by Astrale operators.',
    )
  })

  test('an origin without its proof is REGISTRY_ORIGIN_NOT_PROVEN, with what to do and where', async () => {
    const admin = fakeAdmin({
      caller: 'publisher',
      domains: [],
      claimRefusal: () => notProven(CLAIMED, 'no-verified-domain'),
    })
    const refused = await refusalOf(connectAdminRegistry(admin.context).claim(CLAIMED))
    expect(refused.code).toBe('REGISTRY_ORIGIN_NOT_PROVEN')
    expect(refused.details).toEqual({
      origin: CLAIMED,
      reason: 'no-verified-domain',
      verifyAt: VERIFY_AT,
    })
    expect(refused.message).toBe(
      `Admin refuses ${CLAIMED} until it is proven: no verified domain covers it. An administrator of your organization verifies it, or a parent of it, at ${VERIFY_AT}.`,
    )
  })

  test('a caller that is no Admin account is REGISTRY_FORBIDDEN, said as a claim', async () => {
    const admin = fakeAdmin({ caller: 'stranger', domains: [], strangers: new Set(['stranger']) })
    const refused = await refusalOf(connectAdminRegistry(admin.context).claim(CLAIMED))
    expect(refused.code).toBe('REGISTRY_FORBIDDEN')
    expect(refused.details).toEqual({ status: 2004 })
    expect(refused.message).toContain('Admin account')
  })

  test('a claim that lost a concurrent one may be rerun; a lost reply may have applied', async () => {
    const raced = fakeAdmin({
      caller: 'publisher',
      domains: [],
      claimRefusal: () => declared(4001, 'DOMAIN_CONFLICT', { reason: 'changed-concurrently' }),
    })
    const conflict = await refusalOf(connectAdminRegistry(raced.context).claim(CLAIMED))
    expect(conflict.code).toBe('REGISTRY_UNAVAILABLE')
    expect(conflict.details).toMatchObject({ retryable: true, reason: 'changed-concurrently' })

    const lost = fakeAdmin({
      caller: 'publisher',
      domains: [],
      claimRefusal: () => new ResponseError(5000 as never, 'INTERNAL_ERROR', 'inv-test' as never),
    })
    const unknown = await refusalOf(connectAdminRegistry(lost.context).claim(CLAIMED))
    expect(unknown.code).toBe('REGISTRY_UNAVAILABLE')
    expect(unknown.details).toMatchObject({ delivery: 'unknown', retryable: true })
  })

  test('an answer naming another origin is never taken for the claim', async () => {
    const admin = fakeAdmin({ caller: 'publisher', domains: [] })
    const call = admin.context.session.call
    const registry = connectAdminRegistry({
      ...admin.context,
      session: {
        call: async (request: never) => ({
          ...((await call(request)) as object),
          origin: 'x.y',
        }),
      },
    } as never)
    const refused = await refusalOf(registry.claim(CLAIMED))
    expect(refused.code).toBe('REGISTRY_UNAVAILABLE')
    expect(refused.details).toEqual({ reason: 'response-invalid' })
  })
})

describe('registry publish (Registry [.119344], CT27 publish)', () => {
  const request = (version: string, source = r150, extra: Record<string, unknown> = {}) => ({
    format: 'astrale.registry-publish-request' as const,
    version: 1 as const,
    publication: {
      origin: ORIGIN,
      version,
      url: source.url,
      releaseDigest: source.releaseDigest as `sha256:${string}`,
      dirty: false,
      ...extra,
    },
  })

  test('creates, then answers unchanged for the same release, then refuses another one', async () => {
    const admin = fakeAdmin({
      caller: 'publisher',
      domains: [domain({ publications: [] })],
      releases: [r150, r200],
    })
    const registry = connectAdminRegistry(admin.context)

    const created = await registry.publish(request('1.6.0', r150, { commit: 'B'.repeat(40) }))
    expect(created.format).toBe('astrale.registry-publish-result')
    expect(created.status).toBe('created')
    expect(created.retention).toBe('marked')
    expect(created.publication.commit).toBe('b'.repeat(40))
    expect(admin.calls[0]).toEqual({
      target: '@domain-issues::admin.astrale.ai:class.Domain.method.publish',
      input: {
        version: '1.6.0',
        deploymentUrl: r150.url,
        releaseDigest: r150.releaseDigest,
        commit: 'B'.repeat(40),
      },
    })

    const again = await registry.publish(request('1.6.0', r150))
    expect(again.status).toBe('unchanged')
    expect(again.retention).toBe('marked')
    expect(again.publication).toEqual(created.publication)

    const conflict = await refusalOf(registry.publish(request('1.6.0', r200)))
    expect(conflict.code).toBe('PUBLICATION_VERSION_CONFLICT')
    expect(conflict.details).toEqual({ existing: created.publication })

    // A dirty build is sent, and recorded, as dirty.
    const dirty = await registry.publish(request('1.7.0', r150, { dirty: true }))
    expect((admin.calls.at(-1)!.input as Record<string, unknown>).dirty).toBe(true)
    expect(dirty.publication.dirty).toBe(true)
  })

  test("Admin's retention mark is passed through; an unknown one is never guessed", async () => {
    for (const retention of ['failed', 'not-applicable'] as const) {
      const admin = fakeAdmin({
        caller: 'publisher',
        domains: [domain({ publications: [] })],
        releases: [r150],
        retention,
      })
      const result = await connectAdminRegistry(admin.context).publish(request('1.6.0'))
      expect({ status: result.status, retention: result.retention }).toEqual({
        status: 'created',
        retention,
      })
    }
    const admin = fakeAdmin({
      caller: 'publisher',
      domains: [domain({ publications: [] })],
      releases: [r150],
      retention: 'pending' as never,
    })
    const error = await refusalOf(connectAdminRegistry(admin.context).publish(request('1.6.0')))
    expect({ code: error.code, details: error.details }).toEqual({
      code: 'REGISTRY_UNAVAILABLE',
      details: { reason: 'response-invalid' },
    })
  })

  test('only a domain_admin publishes; an installer is REGISTRY_FORBIDDEN, an outsider sees no Domain', async () => {
    const admin = fakeAdmin({ caller: 'installer', domains: [domain()], releases: [r150] })
    const registry = connectAdminRegistry(admin.context)
    expect((await refusalOf(registry.publish(request('1.6.0')))).code).toBe('REGISTRY_FORBIDDEN')
    admin.as('outsider')
    const hidden = await refusalOf(registry.publish(request('1.6.0')))
    expect(hidden.code).toBe('REGISTRY_DOMAIN_NOT_FOUND')
    expect(admin.calls).toHaveLength(1)
  })

  /** What a new version of the Domain is refused with when Admin answers `cause`. */
  async function publishRefusedBy(cause: unknown) {
    const admin = fakeAdmin({
      caller: 'publisher',
      domains: [domain({ publications: [] })],
      publishRefusal: () => cause,
    })
    return refusalOf(connectAdminRegistry(admin.context).publish(request('1.6.0')))
  }

  test.each([
    [
      'no-verified-domain',
      `no verified domain covers it. An administrator of your organization verifies it, or a parent of it, at ${VERIFY_AT}.`,
    ],
    [
      'not-organization-administrator',
      `the verified domain that covers it belongs to an organization this identity does not administer. Claim it as one of its administrators (--as), who manage its domains at ${VERIFY_AT}.`,
    ],
    [
      'operator-domain',
      `an Astrale operator recorded the domain that covers it, for no organization. Ask Astrale to give that domain to your organization, whose domains are at ${VERIFY_AT}.`,
    ],
    [
      'proof-lost',
      `the organization of this Domain no longer holds the verified domain that decides for it. An administrator of that organization verifies that domain again, or a more specific one, at ${VERIFY_AT}.`,
    ],
  ])('an origin no longer proven, %s, says what to do', async (reason, sentence) => {
    const refused = await publishRefusedBy(notProven(ORIGIN, reason))
    expect(refused.code).toBe('REGISTRY_ORIGIN_NOT_PROVEN')
    expect(refused.details).toEqual({ origin: ORIGIN, reason, verifyAt: VERIFY_AT })
    expect(refused.message).toBe(`Admin refuses ${ORIGIN} until it is proven: ${sentence}`)
    // The SDK prints at most 500 characters of a message.
    expect(refused.message.length).toBeLessThan(500)
  })

  test('a reason of the proof added in Admin later is said in its own words', async () => {
    const refused = await publishRefusedBy(
      declared(
        4001,
        'DOMAIN_ORIGIN_NOT_PROVEN',
        { origin: ORIGIN, reason: 'proof-expired', verifyAt: 'javascript:alert(1)' },
        'Renew the proof of this origin.',
      ),
    )
    expect(refused.code).toBe('REGISTRY_ORIGIN_NOT_PROVEN')
    // An address that is not one a person opens in a browser is not relayed.
    expect(refused.details).toEqual({ origin: ORIGIN, reason: 'proof-expired' })
    expect(refused.message).toBe(
      `Admin refuses ${ORIGIN} until it is proven: Renew the proof of this origin. (proof-expired) Domains are verified in the Astrale Console.`,
    )
  })

  test.each([1003, 3002, 4001, 4002])(
    'a refusal Admin adds later, of family %i, keeps its code, message and reason',
    async (family) => {
      const details = { reason: 'legal-review', since: '2027-01-01' }
      const refused = await publishRefusedBy(
        declared(family, 'DOMAIN_ON_HOLD', details, 'This Domain is on hold.'),
      )
      expect(refused.code).toBe('REGISTRY_REFUSED')
      expect(refused.message).toBe(
        'Admin refused: DOMAIN_ON_HOLD (legal-review): This Domain is on hold.',
      )
      expect(refused.details).toEqual({
        status: family,
        refusal: { code: 'DOMAIN_ON_HOLD', message: 'This Domain is on hold.', details },
      })
    },
  )

  test('a new reason of a known conflict is never called worth a rerun', async () => {
    const refused = await publishRefusedBy(
      declared(4001, 'DOMAIN_CONFLICT', { reason: 'archived' }, 'This Domain is archived.'),
    )
    expect(refused.code).toBe('REGISTRY_REFUSED')
    expect(refused.message).toBe(
      'Admin refused: DOMAIN_CONFLICT (archived): This Domain is archived.',
    )
    expect(refused.details?.retryable).toBeUndefined()
  })

  test("Admin's text reaches a message without control characters, and bounded", async () => {
    const refused = await publishRefusedBy(
      declared(
        4001,
        'DOMAIN_ON_HOLD',
        { reason: 'a\u001b[31mb' },
        `on\u001b[2J\nhold\u009b1m\u202e${'x'.repeat(5_000)}`,
      ),
    )
    expect(refused.message).toStartWith('Admin refused: DOMAIN_ON_HOLD (a [31mb): on [2J hold 1m x')
    expect(refused.message.length).toBeLessThan(500)
  })

  test("Admin's release refusals keep their meaning", async () => {
    const cases: Array<[unknown, string, Record<string, unknown>]> = [
      [
        declared(4001, 'RELEASE_DIGEST_MISMATCH', { expected: 'sha256:a', served: 'sha256:b' }),
        'PUBLICATION_RELEASE_MISMATCH',
        { expected: 'sha256:a', served: 'sha256:b' },
      ],
      [
        declared(1003, 'RELEASE_INVALID', { reason: 'deployment-label-invalid' }),
        'PUBLICATION_RELEASE_MISMATCH',
        { reason: 'deployment-label-invalid' },
      ],
      [
        declared(1003, 'RELEASE_INVALID', { reason: 'bundle-absent' }),
        'PUBLICATION_RELEASE_UNREACHABLE',
        { reason: 'bundle-absent' },
      ],
      [
        declared(5001, 'RELEASE_UNAVAILABLE', { reason: 'timeout' }),
        'PUBLICATION_RELEASE_UNREACHABLE',
        { retryable: true, reason: 'timeout' },
      ],
      [
        declared(1003, 'VERSION_INVALID', { version: '1.6.0' }),
        'PUBLICATION_VERSION_INVALID',
        { version: '1.6.0' },
      ],
      [
        // A concurrent change failed Admin's one guarded commit; a rerun decides again.
        declared(4001, 'DOMAIN_CONFLICT', { reason: 'changed-concurrently' }),
        'REGISTRY_UNAVAILABLE',
        { retryable: true, reason: 'changed-concurrently' },
      ],
      [
        // A commit the Kernel did not submit: Admin's retryable BACKEND_UNAVAILABLE whose reason
        // is the Kernel's submission code; nothing was written.
        declared(5001, 'MUTATION_CAPACITY_EXHAUSTED', {}),
        'REGISTRY_UNAVAILABLE',
        { status: 5001, reason: 'MUTATION_CAPACITY_EXHAUSTED', retryable: true },
      ],
      [
        // Admin can pass on the refusal a read met after its commit.
        declared(5001, 'SERVER_DRAINING', { retryAfterMs: 1_000 }),
        'REGISTRY_UNAVAILABLE',
        { status: 5001, reason: 'SERVER_DRAINING', delivery: 'unknown', retryable: true },
      ],
      [
        // Any other server refusal of a change, such as a lost commit Admin could not settle.
        new ResponseError(5001 as never, 'down', 'inv' as never),
        'REGISTRY_UNAVAILABLE',
        { status: 5001, delivery: 'unknown', retryable: true },
      ],
      [
        new ResponseError(5000 as never, 'outcome is unknown', 'inv' as never),
        'REGISTRY_UNAVAILABLE',
        { status: 5000, delivery: 'unknown', retryable: true },
      ],
      [
        // What an older Host answers of a change that ran out of time: it may have applied.
        new ResponseError(4005 as never, 'too late', 'inv' as never),
        'REGISTRY_UNAVAILABLE',
        { status: 4005, delivery: 'unknown', retryable: true },
      ],
      [
        // A request this CLI built and the Kernel refused: a rerun cannot help.
        new ResponseError(4001 as never, 'invalid', 'inv' as never),
        'REGISTRY_UNAVAILABLE',
        { status: 4001 },
      ],
    ]
    for (const [cause, code, details] of cases) {
      const admin = fakeAdmin({
        caller: 'publisher',
        domains: [domain({ publications: [] })],
        publishRefusal: () => cause,
      })
      const error = await refusalOf(connectAdminRegistry(admin.context).publish(request('1.6.0')))
      expect({ code: error.code, details: error.details }).toEqual({ code, details })
      if (details.delivery === 'unknown') {
        expect(error.message).toContain('the change may have applied')
        expect(error.message).toContain('Rerun the same command')
      }
    }
    // A deployment Admin cannot find.
    const absent = fakeAdmin({ caller: 'publisher', domains: [domain({ publications: [] })] })
    const error = await refusalOf(connectAdminRegistry(absent.context).publish(request('1.6.0')))
    expect({ code: error.code, details: error.details }).toEqual({
      code: 'PUBLICATION_RELEASE_UNREACHABLE',
      details: { reason: 'release-absent' },
    })
  })

  /** A publish whose call goes over the wire to `wire`, its reads answered by the fake Admin. */
  async function publishOver(wire: ReturnType<typeof routedDomain>) {
    const admin = fakeAdmin({ caller: 'publisher', domains: [domain({ publications: [] })] })
    try {
      return await refusalOf(
        connectAdminRegistry({ ...admin.context, session: wire.session } as never).publish(
          request('1.6.0'),
        ),
      )
    } finally {
      wire.session.close()
    }
  }

  test.each(['SERVER_DRAINING', 'CAPACITY_EXHAUSTED', 'INSTANCE_MAINTENANCE'])(
    'a change refused %s says nothing changed only when nothing was dispatched',
    async (reason) => {
      const passedOn = await publishOver(routedDomain({ domain: () => refusedForNow(reason) }))
      expect(passedOn.message).toContain('the change may have applied')
      expect(passedOn.message).not.toContain('nothing changed')
      expect(passedOn.details).toMatchObject({ reason, delivery: 'unknown', retryable: true })

      const refused = await publishOver(
        routedDomain({ domain: () => refusedForNow(reason, true, 10_000) }),
      )
      expect(refused.message).toContain('nothing changed')
      expect(refused.details).toEqual({ status: 5001, reason, retryable: true })
    },
  )

  test('a definite refusal after a send that proves nothing says the change may have applied', async () => {
    const denied = { error: { code: 2004, message: 'Access denied.' } }
    const again = await publishOver(
      routedDomain({
        kernel: (send) => (send === 1 ? refusedForNow('INSTANCE_MAINTENANCE') : denied),
        domain: () => ({ value: null }),
      }),
    )
    expect(again.code).toBe('REGISTRY_FORBIDDEN')
    expect(again.message).toBe(
      'Admin refused this caller: the change needs domain_admin on the Domain. That answers the last send only. An earlier one was refused for now, and the change may have applied. Rerun the same command: it is idempotent.',
    )
    expect(again.details).toEqual({ status: 2004, delivery: 'unknown' })

    const once = await publishOver(
      routedDomain({
        domain: (send) => (send === 1 ? refusedForNow('SERVER_DRAINING', true) : denied),
      }),
    )
    expect(once.message).not.toContain('may have applied')
    expect(once.details).toEqual({ status: 2004 })
  })

  test('a declaration of the Kernel is worth that of a Domain', async () => {
    const denied = { error: { code: 2004, message: 'Access denied.' } }
    const kernel = (later: WireAnswer) =>
      publishOver(
        routedDomain({
          kernel: (send) => (send === 1 ? refusedForNow('SERVER_DRAINING', true) : later),
          domain: () => ({ value: null }),
        }),
      )
    expect((await kernel(refusedForNow('SERVER_DRAINING', true, 10_000))).message).toBe(
      'Admin could not make the change now; nothing changed. Rerun the same command.',
    )
    const refused = await kernel(denied)
    expect(refused.message).toBe(
      'Admin refused this caller: the change needs domain_admin on the Domain.',
    )
    expect(refused.details).toEqual({ status: 2004 })
  })

  test('no answer to the last send speaks for one before it', async () => {
    const after = (last: () => WireAnswer) =>
      publishOver(
        routedDomain({
          kernel: (send) => (send === 1 ? refusedForNow('INSTANCE_MAINTENANCE') : last()),
          domain: () => ({ value: null }),
        }),
      )
    const notSubmitted = {
      error: {
        code: 5001,
        message: 'Unavailable.',
        data: { code: 'MUTATION_BACKEND_UNAVAILABLE', details: {} },
      },
    }
    const refusedConnection = Object.assign(new Error('refused'), { code: 'ConnectionRefused' })
    for (const last of [
      () => notSubmitted,
      () => {
        throw refusedConnection
      },
    ]) {
      const { message, details } = await after(last)
      expect(message).toContain('the change may have applied')
      expect(message).not.toContain('nothing changed')
      expect(details).toMatchObject({ delivery: 'unknown', retryable: true })
    }
    // A failure known to precede its own send still says nothing of an earlier one.
    const unsent = TransportError.invocation('refused', { phase: 'connect', delivery: 'not-sent' })
    expect(registryFailure(unsent, 'change').message).toBe('Admin did not answer.')
    markSentAgain(unsent)
    expect(registryFailure(unsent, 'change').message).toContain('the change may have applied')
  })

  test('a change whose first read is refused sent nothing that could apply', async () => {
    const failure = declared(5001, 'SERVER_DRAINING', { retryAfterMs: 1_000 })
    for (const change of [
      (registry: ReturnType<typeof failingQuery>) => registry.publish(request('1.6.0')),
      (registry: ReturnType<typeof failingQuery>) => registry.yank(ORIGIN, '1.5.0'),
    ]) {
      const error = await refusalOf(change(failingQuery(failure)))
      expect(error.message).toBe('Admin cannot answer now; rerun the same command.')
    }
  })

  test('a lost reply says the change may have applied and that a rerun is safe', async () => {
    const admin = fakeAdmin({ caller: 'publisher', domains: [domain({ publications: [] })] })
    const context = {
      ...admin.context,
      session: {
        ...admin.context.session,
        call: async () => {
          throw TransportError.invocation('reset', { phase: 'receive', delivery: 'unknown' })
        },
      },
    }
    const error = await refusalOf(connectAdminRegistry(context as never).publish(request('1.6.0')))
    expect(error.code).toBe('REGISTRY_UNAVAILABLE')
    expect(error.message).toContain('Rerun the same command')
    expect(error.details).toEqual({
      reason: 'transport',
      phase: 'receive',
      delivery: 'unknown',
      retryable: true,
    })
  })
})

describe('registry yank (Versioning [.74285] [.72368])', () => {
  test('yank changes once, then answers unchanged; --undo puts the version back', async () => {
    const admin = fakeAdmin({ caller: 'publisher', domains: [domain()] })
    const registry = connectAdminRegistry(admin.context)

    const yanked = await registry.yank(ORIGIN, '1.5.0')
    expect(yanked.format).toBe('astrale.registry-yank-result')
    expect(yanked.status).toBe('changed')
    expect(yanked.publication.yanked).toBe(true)
    expect(admin.calls.at(-1)).toEqual({
      target: '@p150::admin.astrale.ai:class.Publication.method.yank',
      input: {},
    })

    expect((await registry.yank(ORIGIN, '1.5.0')).status).toBe('unchanged')

    const restored = await registry.yank(ORIGIN, '1.5.0', { undo: true })
    expect(restored.status).toBe('changed')
    expect(restored.publication.yanked).toBe(false)
    expect(admin.calls.at(-1)!.target).toBe(
      '@p150::admin.astrale.ai:class.Publication.method.unyank',
    )
    expect((await registry.yank(ORIGIN, '1.5.0', { undo: true })).status).toBe('unchanged')
  })

  test('an installer is REGISTRY_FORBIDDEN; an unknown version or Domain is not found', async () => {
    const admin = fakeAdmin({ caller: 'installer', domains: [domain()] })
    const registry = connectAdminRegistry(admin.context)
    expect((await refusalOf(registry.yank(ORIGIN, '1.5.0'))).code).toBe('REGISTRY_FORBIDDEN')

    const missing = await refusalOf(registry.yank(ORIGIN, '9.9.9'))
    expect(missing.code).toBe('PUBLICATION_NOT_FOUND')
    expect(missing.details).toEqual({ origin: ORIGIN, version: '9.9.9' })

    admin.as('outsider')
    expect((await refusalOf(registry.yank(ORIGIN, '1.5.0'))).code).toBe('REGISTRY_DOMAIN_NOT_FOUND')
  })
})

describe('registry bundle: read from the published deployment (AM-241)', () => {
  const output = () => join(mkdtempSync(join(tmpdir(), 'astrale-registry-bundle-')), 'bundle.json')
  const deployed = (over: Partial<FakeAdminOptions>) =>
    fakeAdmin({ caller: 'installer', domains: [domain()], releases: [r150], ...over })

  test("writes the bundle the deployment's release describes once its digest matches", async () => {
    const admin = deployed({})
    const file = output()
    const result = await connectAdminRegistry(admin.context).bundle(ORIGIN, '1.5.0', file)
    expect(result).toEqual({
      format: 'astrale.registry-bundle',
      version: 1,
      publication: { origin: ORIGIN, version: '1.5.0' },
      bundle: {
        digest: digestOf(r150.bytes),
        mediaType: BUNDLE_MEDIA_TYPE,
        size: r150.bytes.length,
      },
    })
    expect(Buffer.from(readFileSync(file)).equals(Buffer.from(r150.bytes))).toBe(true)
    // One Admin Query for the Publication, then the deployment's release and its bundle, in
    // place: no Admin download, no redirect followed.
    expect(admin.queries).toHaveLength(1)
    expect(admin.calls).toEqual([])
    expect(admin.fetches).toEqual([
      { url: `${r150.url}/.well-known/astrale/release.json`, redirect: 'manual' },
      { url: r150.document.schema.bundle.href, redirect: 'manual' },
    ])
    // The release is asked for as JSON, the bundle by its own media type.
    expect(admin.accepts).toEqual(['application/json', `${BUNDLE_MEDIA_TYPE}, */*;q=0.1`])
    expect(readdirSync(join(file, '..'))).toEqual(['bundle.json'])
  })

  test('a file that takes fewer bytes than it is given still receives the whole bundle', async () => {
    // Every write takes at most 3 bytes: the bundle must still reach the file whole.
    const probe = await open(join(mkdtempSync(join(tmpdir(), 'astrale-registry-probe-')), 'p'), 'w')
    const handle = Object.getPrototypeOf(probe) as FileHandle
    await probe.close()
    const write = handle.write as (
      this: FileHandle,
      buffer: Uint8Array,
      offset: number,
      length: number,
    ) => ReturnType<FileHandle['write']>
    const short = spyOn(handle, 'write').mockImplementation(function (
      this: FileHandle,
      buffer: Uint8Array,
      offset = 0,
      length = buffer.byteLength - offset,
    ) {
      return write.call(this, buffer, offset, Math.min(length, 3))
    } as FileHandle['write'])
    try {
      const file = output()
      await connectAdminRegistry(deployed({}).context).bundle(ORIGIN, '1.5.0', file)
      expect(Buffer.from(readFileSync(file)).equals(Buffer.from(r150.bytes))).toBe(true)
      expect(short.mock.calls.length).toBeGreaterThan(2)
    } finally {
      short.mockRestore()
    }
  })

  test('bundle bytes whose digest does not match the release never take the output name', async () => {
    const admin = deployed({ servedBytes: new TextEncoder().encode('{"bundle":"r15x"}') })
    const file = output()
    const error = await refusalOf(connectAdminRegistry(admin.context).bundle(ORIGIN, '1.5.0', file))
    expect({ code: error.code, details: error.details }).toEqual({
      code: 'PUBLICATION_RELEASE_MISMATCH',
      details: {
        reason: 'bundle-mismatch',
        expected: { digest: digestOf(r150.bytes), size: r150.bytes.length },
        served: { digest: digestOf(new TextEncoder().encode('{"bundle":"r15x"}')), size: 17 },
      },
    })
    expect(existsSync(file)).toBe(false)
    expect(readdirSync(join(file, '..'))).toEqual([])
  })

  test('bytes beyond the described size stop the read and are refused', async () => {
    const admin = deployed({ servedBytes: new TextEncoder().encode('x'.repeat(4_096)) })
    const file = output()
    const error = await refusalOf(connectAdminRegistry(admin.context).bundle(ORIGIN, '1.5.0', file))
    expect(error.code).toBe('PUBLICATION_RELEASE_MISMATCH')
    expect(error.details).toMatchObject({ reason: 'bundle-mismatch', oversized: true })
    expect(readdirSync(join(file, '..'))).toEqual([])
  })

  test('a deployment serving another release than the Publication names is refused before its bundle', async () => {
    const admin = deployed({ servedRelease: r200.document })
    const file = output()
    const error = await refusalOf(connectAdminRegistry(admin.context).bundle(ORIGIN, '1.5.0', file))
    expect({ code: error.code, details: error.details }).toEqual({
      code: 'PUBLICATION_RELEASE_MISMATCH',
      details: { expected: r150.releaseDigest, served: r200.releaseDigest },
    })
    expect(admin.fetches).toHaveLength(1)
    expect(readdirSync(join(file, '..'))).toEqual([])
  })

  test("a deployment's other answers get publish's refusals", async () => {
    const cases: Array<[Partial<FakeAdminOptions>, string, Record<string, unknown>]> = [
      [{ releases: [] }, 'PUBLICATION_RELEASE_UNREACHABLE', { reason: 'release-absent' }],
      [
        { deploymentStatus: 503 },
        'PUBLICATION_RELEASE_UNREACHABLE',
        { reason: 'http-503', retryable: true },
      ],
      [
        { deploymentStatus: 302 },
        'PUBLICATION_RELEASE_MISMATCH',
        { reason: 'release-document-invalid' },
      ],
      [
        { servedRelease: { ...r150.document, digest: r200.releaseDigest } },
        'PUBLICATION_RELEASE_MISMATCH',
        { reason: 'release-document-invalid' },
      ],
    ]
    for (const [over, code, details] of cases) {
      const file = output()
      const error = await refusalOf(
        connectAdminRegistry(deployed(over).context).bundle(ORIGIN, '1.5.0', file),
      )
      expect({ code: error.code, details: error.details }).toEqual({ code, details })
      expect(readdirSync(join(file, '..'))).toEqual([])
    }
  })

  test('a deployment that does not answer may be retried', async () => {
    const admin = deployed({})
    const context = {
      ...admin.context,
      deployment: {
        timeoutMs: 5_000,
        fetch: async () => {
          throw new TypeError('fetch failed')
        },
      },
    }
    const file = output()
    const error = await refusalOf(connectAdminRegistry(context).bundle(ORIGIN, '1.5.0', file))
    expect({ code: error.code, details: error.details }).toEqual({
      code: 'PUBLICATION_RELEASE_UNREACHABLE',
      details: { reason: 'network', retryable: true },
    })
    expect(readdirSync(join(file, '..'))).toEqual([])
  })

  test("an output that cannot be written is the caller's error, found before any read", async () => {
    const admin = deployed({})
    const registry = connectAdminRegistry(admin.context)
    const root = mkdtempSync(join(tmpdir(), 'astrale-registry-bundle-'))

    const missing = await refusalOf(
      registry.bundle(ORIGIN, '1.5.0', join(root, 'none', 'b.json')),
      AstraleError,
    )
    expect(missing).not.toBeInstanceOf(RegistryError)
    expect(missing.code).toBe('FILE_WRITE_FAILED')
    expect(missing.message).toContain('(ENOENT)')

    const directory = await refusalOf(registry.bundle(ORIGIN, '1.5.0', root), AstraleError)
    expect(directory.code).toBe('FILE_WRITE_FAILED')
    expect(directory.message).toContain('(EISDIR)')

    expect(admin.fetches).toEqual([])
    expect(readdirSync(root)).toEqual([])
  })

  test('only a reader of the Publication learns its deployment', async () => {
    const outsider = deployed({ caller: 'outsider' })
    const hidden = await refusalOf(
      connectAdminRegistry(outsider.context).bundle(ORIGIN, '1.5.0', output()),
    )
    expect(hidden.code).toBe('REGISTRY_DOMAIN_NOT_FOUND')

    const member = deployed({
      caller: 'fleet-member',
      domains: [domain({ catalogReaders: new Set(['fleet-member']) })],
    })
    const unread = await refusalOf(
      connectAdminRegistry(member.context).bundle(ORIGIN, '1.5.0', output()),
    )
    expect(unread.code).toBe('PUBLICATION_NOT_FOUND')
    expect([...outsider.fetches, ...member.fetches]).toEqual([])
  })
})
