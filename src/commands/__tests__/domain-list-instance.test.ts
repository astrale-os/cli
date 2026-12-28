import type { GraphApi } from '@astrale-os/sdk/client'
import type { InstalledRelease } from '@astrale-os/sdk/client/schema'

import { ResponseError } from '@astrale-os/sdk/client'
import { K } from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { AdminRegistryApi } from '../../admin/registry'
import type { AstraleError } from '../../errors'
import type { InstalledListDependencies } from '../domain/installed-list'

import { deploymentFixture, recordServer } from '../../__tests__/fixtures/deployment-record'
import { nodeListAnswer } from '../../admin/__tests__/fixture'
import { connectAdminRegistry, RegistryError } from '../../admin/registry'
import {
  fakeAdmin,
  publication,
  type FakeDomain,
  type FakeRelease,
} from '../../admin/registry/__tests__/fake-admin'
import { DefaultIdentityError } from '../../errors'
import { readDeploymentRecord } from '../../lib/deployment/record'
import { stripAnsi } from '../../lib/terminal/format'
import { describeCompatibility, readCompatibility } from '../domain/compatibility'
import {
  describeInstalled,
  installedRows,
  listInstalled,
  renderInstalled,
} from '../domain/installed-list'

const KERNEL = 'https://acme-stg.instances.astrale.test/kernel'
const REVISION = `sha256:${'5'.repeat(64)}`
const digest = (seed: string) =>
  `sha256:${Buffer.from(seed).toString('hex').padEnd(64, '0').slice(0, 64)}` as `sha256:${string}`
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

/** What a Publication stores of its release (Admin keeps no bundle copy). */
type PublishedRelease = Pick<FakeRelease, 'url' | 'releaseDigest' | 'buildDigest'>

/** A Publication's release, as Admin stores it: its deployment URL is its issuer. */
function served(url: string, release: string, build: string): PublishedRelease {
  return {
    url,
    releaseDigest: digest(`release:${release}`),
    buildDigest: digest(`build:${build}`),
  }
}

function installed(
  origin: string,
  url: string,
  pin: InstalledRelease['pin'],
  issuer = url,
): InstalledRelease {
  return {
    origin,
    revision: REVISION,
    issuer,
    url,
    pin,
    inFlight: [],
  } as unknown as InstalledRelease
}

// shell.astrale.ai: the instance runs exactly the release published as 0.9.1.
const shell091 = served('https://shell-production-aaaa.platform.test', 'shell-0.9.1', 'shell-b1')
const shell092 = served('https://shell-production-bbbb.platform.test', 'shell-0.9.2', 'shell-b2')
const shell093 = served('https://shell-production-cccc.platform.test', 'shell-0.9.3', 'shell-b3')
const shellRc = served(
  'https://shell-production-dddd.platform.test',
  'shell-1.0.0-rc.1',
  'shell-b4',
)

// employees.example.com: a staging deployment of the build published as 1.5.0 from production, a
// build named elsewhere: another issuer, so the build digest alone never names it (AM-73).
const employeesBuild = digest('build:employees-1.5.0')
const employeesProduction = {
  url: 'https://employees-production-eeee.deployments.records-proof.test',
  releaseDigest: digest('release:employees-1.5.0-production'),
  buildDigest: employeesBuild,
} satisfies PublishedRelease
const employeesStaging = deploymentFixture({
  origin: 'employees.example.com',
  environment: 'staging',
  release: digest('release:employees-1.5.0-staging'),
  build: employeesBuild,
  commit: { sha: SHA, dirty: false, base: { version: '1.5.0', distance: 0 } },
})

// agencies.example.com: a preview on a tenant (opaque) line whose owner is someone else. No
// Publication names it; its public record names it, read without any Services access.
const agenciesPreview = deploymentFixture({
  origin: 'agencies.example.com',
  environment: 'staging',
  addressing: 'opaque',
  release: digest('release:agencies-preview'),
  build: digest('build:agencies-preview'),
  commit: { sha: SHA, dirty: false, base: { version: '1.4.2', distance: 7 } },
  sdkVersion: '0.6.0-beta.91',
})
const agencies150 = served(
  'https://agencies-production-ffff.platform.test',
  'agencies-1.5.0',
  'agencies-b',
)

// stories.example.com: a stable Worker (one URL, redeployed in place) runs the build published as
// 2.0.0 from that same URL under other variables: same origin, same issuer, so it is named.
const storiesUrl = 'https://stories-legacy.services.test'
const stories200 = served(storiesUrl, 'stories-2.0.0', 'stories-b')
const stories210 = served(
  'https://stories-legacy-next.services.test',
  'stories-2.1.0',
  'stories-b2',
)

// integrations.example.com: registered nowhere; its host serves the record of another release.
const integrations = deploymentFixture({
  origin: 'integrations.example.com',
  environment: 'production',
  release: digest('release:integrations-served'),
  build: digest('build:integrations'),
})

function domains(): FakeDomain[] {
  const domain = (origin: string, publications: FakeDomain['publications']): FakeDomain => ({
    id: `domain-${origin}`,
    origin,
    admins: new Set(),
    installers: new Set(['operator']),
    publications,
  })
  return [
    domain('shell.astrale.ai', [
      publication('s091', '0.9.1', shell091),
      publication('s092', '0.9.2', shell092),
      publication('s093', '0.9.3', shell093, { yankedAt: '2026-10-02T00:00:00.000Z' }),
      publication('src', '1.0.0-rc.1', shellRc),
    ]),
    domain('employees.example.com', [publication('e150', '1.5.0', employeesProduction)]),
    domain('agencies.example.com', [publication('a150', '1.5.0', agencies150)]),
    domain('stories.example.com', [
      publication('st200', '2.0.0', stories200),
      publication('st210', '2.1.0', stories210),
    ]),
  ]
}

const listing: InstalledRelease[] = [
  installed('agencies.example.com', agenciesPreview.url, {
    kind: 'release',
    release: agenciesPreview.record.releaseDigest,
    build: agenciesPreview.record.buildDigest,
  }),
  installed('employees.example.com', employeesStaging.url, {
    kind: 'release',
    release: employeesStaging.record.releaseDigest,
    build: employeesBuild,
  }),
  installed('integrations.example.com', integrations.url, {
    kind: 'release',
    release: digest('release:integrations-installed'),
    build: digest('build:integrations'),
  }),
  installed('shell.astrale.ai', shell091.url, {
    kind: 'release',
    release: shell091.releaseDigest,
    build: shell091.buildDigest,
  }),
  installed('stories.example.com', storiesUrl, {
    kind: 'release',
    release: digest('release:stories-in-place'),
    build: stories200.buildDigest,
  }),
]

// What each Domain Node records of the Kernel's judgment (kernel#2265): shell.astrale.ai fits,
// agencies.example.com does not, and the others record none (a Kernel Host before 1.0.0-beta.66 writes none).
const SINCE = '2026-12-07T22:38:12.551Z'
const shellFits = { kernel: { status: 'compatible', version: '1.0.0-beta.61', since: SINCE } }
const agenciesBreaks = {
  kernel: {
    status: 'incompatible',
    version: '1.0.0-beta.61',
    since: SINCE,
    rule: 'CALLABLE_EXECUTION_UNSUPPORTED',
    reason: 'A Function declares an execution mode this Kernel does not serve.',
  },
}
const recorded: ReadonlyMap<string, Readonly<Record<string, unknown>>> = new Map([
  ['shell.astrale.ai', shellFits],
  ['agencies.example.com', agenciesBreaks],
])

function fixture(overrides: Partial<InstalledListDependencies> = {}) {
  const admin = fakeAdmin({ caller: 'operator', domains: domains() })
  const records = recordServer([
    employeesStaging,
    agenciesPreview,
    {
      url: integrations.url,
      record: deploymentFixture({
        origin: 'integrations.example.com',
        environment: 'production',
        release: digest('release:other'),
        build: digest('build:integrations'),
        sdkVersion: '0.6.0-beta.91',
      }).record,
    },
  ])
  const opened: unknown[] = []
  const dependencies: InstalledListDependencies = {
    installed: async () => ({ kernel: KERNEL, releases: listing, compatibility: recorded }),
    registry: async <Value>(
      opts: unknown,
      work: (registry: AdminRegistryApi) => Promise<Value>,
    ) => {
      opened.push(opts)
      return work(connectAdminRegistry(admin.context))
    },
    record: (installation) => readDeploymentRecord(installation, records.fetchImpl),
    ...overrides,
  }
  return { admin, records, opened, dependencies }
}

describe('astrale domain list -i (Résolution [.79716] [.80228])', () => {
  test('a published version, a build named elsewhere and a preview owned by another line owner', async () => {
    const run = fixture()
    const list = await listInstalled(
      { instance: 'acme-stg', admin: 'admin-local', as: 'operator', json: true },
      run.dependencies,
    )
    // The Kernel listing carries no completeness marker (AM-84): it is partial by nature.
    expect(list).toMatchObject({ format: 'astrale.installed-list', kernel: KERNEL, partial: true })
    const byOrigin = Object.fromEntries(list.domains.map((domain) => [domain.origin, domain]))

    // The digest comes from the Kernel pin, the version from the registry.
    expect(byOrigin['shell.astrale.ai']).toMatchObject({
      version: '0.9.1',
      name: '0.9.1',
      // 0.9.3 is yanked and 1.0.0-rc.1 a pre-release: neither is offered.
      available: '0.9.2',
      pin: { kind: 'release', release: shell091.releaseDigest },
    })

    // Same build as 1.5.0, but published from production: no version from the build alone.
    expect(byOrigin['employees.example.com']?.version).toBeUndefined()
    expect(byOrigin['employees.example.com']?.name).toBe(`1.5.0 · ${SHA.slice(0, 7)} · staging`)
    expect(byOrigin['employees.example.com']?.available).toBeUndefined()

    // The preview's name is its CT28 deploymentName, printed verbatim, environment included.
    expect(byOrigin['agencies.example.com']?.version).toBeUndefined()
    expect(byOrigin['agencies.example.com']?.name).toBe('1.4.2 + 7 commits · a1b2c3d · staging')
    expect(byOrigin['agencies.example.com']?.available).toBe('1.5.0')

    // Same build, same origin, same issuer (a Worker redeployed in place): named, environment unknown.
    expect(byOrigin['stories.example.com']).toMatchObject({
      version: '2.0.0 · ?',
      name: '2.0.0 · ?',
      available: '2.1.0',
    })

    expect(byOrigin['integrations.example.com']).toMatchObject({ name: 'unknown' })
    expect(byOrigin['integrations.example.com']?.version).toBeUndefined()

    // The SDK version comes from the record its pin admits, and only when that record declares it.
    expect(byOrigin['agencies.example.com']?.sdkVersion).toBe('0.6.0-beta.91')
    for (const origin of ['employees.example.com', 'integrations.example.com', 'shell.astrale.ai'])
      expect(byOrigin[origin]).not.toHaveProperty('sdkVersion')

    // Rows keep the Kernel's order.
    expect(list.domains.map((domain) => domain.origin)).toEqual(
      listing.map((entry) => entry.origin),
    )
  })

  test('Admin is opened once, under --admin, never under -i/--url; records are read anonymously', async () => {
    const run = fixture()
    await listInstalled(
      { instance: 'acme-stg', url: undefined, admin: 'admin-local', as: 'operator' },
      run.dependencies,
    )
    expect(run.opened).toEqual([{ admin: 'admin-local', as: 'operator' }])
    // Reads only: one Query for every origin with a release pin, no Admin Method call.
    expect(run.admin.calls).toEqual([])
    expect(run.admin.queries).toHaveLength(1)
    expect(JSON.stringify(run.admin.queries)).not.toContain('issues.astrale.ai')
    expect(JSON.stringify(run.admin.queries)).toContain('shell.astrale.ai')
    const recorded = run.records.requests.map((request) => new URL(request.url).hostname)
    expect(recorded.sort()).toEqual(
      [agenciesPreview.url, employeesStaging.url, integrations.url]
        .map((url) => new URL(url).hostname)
        .sort(),
    )
    for (const request of run.records.requests)
      expect(request.headers.get('authorization')).toBeNull()
  })

  test('a registry that cannot be read fails the listing; versions are never dropped silently', async () => {
    const run = fixture({
      registry: async () => {
        throw new RegistryError('REGISTRY_UNAVAILABLE', 'Admin did not answer.', {
          reason: 'transport',
        })
      },
    })
    const error = await listInstalled({ instance: 'acme-stg' }, run.dependencies).catch(
      (cause: unknown) => cause,
    )
    expect((error as AstraleError).code).toBe('REGISTRY_UNAVAILABLE')
  })

  test('with no identity to read the registry as, it lists what the Kernel answers and says so', async () => {
    const nobody = new DefaultIdentityError('none')
    const run = fixture({
      registry: async () => {
        throw nobody
      },
    })
    const list = await listInstalled(
      { url: KERNEL, creds: 'instance-credential' },
      run.dependencies,
    )
    expect(list.registry).toBe('unread')
    expect(list.domains.map(({ origin }) => origin)).toEqual(listing.map(({ origin }) => origin))
    // What comes from the registry alone is absent; the public record still names a deployment.
    for (const domain of list.domains) {
      expect(domain).not.toHaveProperty('version')
      expect(domain).not.toHaveProperty('available')
    }
    expect(list.domains.find(({ origin }) => origin === 'agencies.example.com')?.name).toBe(
      '1.4.2 + 7 commits · a1b2c3d · staging',
    )
    expect(stripAnsi(renderInstalled(list))).toContain(
      'The registry was not read, so versions can be missing: this machine has no identity to read it as. Sign in: astrale auth login',
    )
    // An identity that was asked for and is missing is still a failure.
    const asked = await listInstalled({ url: KERNEL, as: 'ada' }, run.dependencies).catch(
      (error: unknown) => error,
    )
    expect(asked).toBe(nobody)
    // A listing that read the registry says nothing of it.
    expect(await listInstalled({ url: KERNEL }, fixture().dependencies)).not.toHaveProperty(
      'registry',
    )
  })

  test.each([
    ['none', undefined],
    [
      'undefaulted',
      {
        code: 'NO_IDENTITY',
        message: 'This machine has identities, but none of them is the default.',
        hint: 'Set one with `astrale identity use <name>`; `astrale identity list` shows them.',
      },
    ],
    [
      'gone',
      {
        code: 'NO_IDENTITY',
        message: 'The default identity "bob" is no longer on this machine.',
        hint: 'Set another with `astrale identity use <name>`; `astrale identity list` shows them.',
      },
    ],
  ])(
    'the registry of a real machine, default identity %s',
    async (machine, refusal) => {
      const home = await mkdtemp(join(tmpdir(), 'astrale-list-identities-'))
      try {
        const child = Bun.spawn(
          [process.execPath, join(import.meta.dir, 'fixtures/list-identities.ts'), machine],
          { env: { ...process.env, ASTRALE_HOME: home }, stdout: 'pipe', stderr: 'pipe' },
        )
        const [exit, out, err] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ])
        expect(exit, err).toBe(0)
        expect(JSON.parse(out)).toEqual(refusal ?? { registry: 'unread' })
      } finally {
        await rm(home, { recursive: true, force: true })
      }
    },
    30_000,
  )

  test('an empty listing is a list, still partial', async () => {
    const run = fixture({
      installed: async () => ({ kernel: KERNEL, releases: [], compatibility: new Map() }),
    })
    const list = await listInstalled({ instance: 'acme-stg' }, run.dependencies)
    expect(list).toEqual({
      format: 'astrale.installed-list',
      version: 1,
      kernel: KERNEL,
      partial: true,
      domains: [],
    })
    expect(renderInstalled(list)).toContain('No installed Domain is readable by this caller.')
  })

  test('the human table follows Résolution [.79737]', async () => {
    const run = fixture()
    const list = await listInstalled({ instance: 'acme-stg' }, run.dependencies)
    const rows = installedRows(list)
    expect(rows.find((row) => row.origin === 'shell.astrale.ai')).toEqual({
      origin: 'shell.astrale.ai',
      version: '0.9.1',
      digest: `${shell091.releaseDigest.slice(0, 19)}…`,
      sdk: 'unknown',
      available: '0.9.2',
      kernel: `compatible with Kernel 1.0.0-beta.61 since ${SINCE}`,
    })
    expect(rows.find((row) => row.origin === 'agencies.example.com')).toMatchObject({
      version: '1.4.2 + 7 commits · a1b2c3d · staging',
      sdk: '0.6.0-beta.91',
      available: '1.5.0',
      kernel: `incompatible with Kernel 1.0.0-beta.61 since ${SINCE}: CALLABLE_EXECUTION_UNSUPPORTED: A Function declares an execution mode this Kernel does not serve.`,
    })
    expect(rows.find((row) => row.origin === 'stories.example.com')?.kernel).toBe('not recorded')
    const plain = stripAnsi(renderInstalled(list))
    expect(plain.split('\n')[0]).toMatch(
      /^\s+ORIGIN\s+VERSION\s+DIGEST\s+SDK\s+AVAILABLE\s+KERNEL$/u,
    )
    expect(plain).toContain('built-in and local Domains never are')
  })
})

describe("each Domain's Kernel compatibility (kernel#2265)", () => {
  test('--json carries the recorded object unchanged, and nothing for a Domain without one', async () => {
    const list = await listInstalled({ instance: 'acme-stg', json: true }, fixture().dependencies)
    const byOrigin = Object.fromEntries(list.domains.map((domain) => [domain.origin, domain]))
    expect(byOrigin['shell.astrale.ai']?.compatibility).toEqual(shellFits)
    expect(byOrigin['agencies.example.com']?.compatibility).toEqual(agenciesBreaks)
    expect(byOrigin['stories.example.com']).not.toHaveProperty('compatibility')
    expect(JSON.parse(JSON.stringify(list)).domains[0].compatibility).toEqual(agenciesBreaks)
  })

  const ORIGIN = 'kernel.astrale.ai:class.Domain.property.origin'
  const key = K.classes.Domain.properties.compatibility.key
  const nodes = new Map<string, object>([
    ['fits.example', { [key]: shellFits }],
    ['unjudged.example', { [key]: {} }],
    ['older.example', {}],
    ['late.example', { [key]: agenciesBreaks }],
  ])
  const fillers = Array.from({ length: 14 }, (_, index) => `unreadable-${index}.example`)
  const asked = ['fits.example', 'unjudged.example', 'older.example', ...fillers, 'late.example']
  const recorded = {
    'fits.example': shellFits,
    'unjudged.example': {},
    'late.example': agenciesBreaks,
  }

  test('reads the listed Domain Nodes by lists of 16 origins; one without the Property or that is not readable records none', async () => {
    const lists: string[][] = []
    const graph = {
      query: async ({ list }: { list: { where: { property: string; values: string[] } } }) => {
        expect(list.where.property).toBe(ORIGIN)
        lists.push(list.where.values)
        return nodeListAnswer(
          list.where.values.flatMap((origin) => {
            const props = nodes.get(origin)
            return props === undefined
              ? []
              : [{ id: origin, class: K.classes.Domain.key, props: { ...props, [ORIGIN]: origin } }]
          }) as never,
        )
      },
      get: async () => {
        throw new Error('No Domain is read alone.')
      },
    } as unknown as Pick<GraphApi, 'get' | 'query'>
    const read = await readCompatibility(graph, [...asked, 'fits.example'])
    expect(lists).toEqual([asked.slice(0, 16), asked.slice(16)])
    expect(Object.fromEntries(read)).toEqual(recorded)
  })

  test.each([
    [5001, { code: 'INSTANCE_MAINTENANCE', details: { retryAfterMs: 1 } }],
    [4001, { code: 'INSTANCE_UNCERTIFIED', details: {} }],
  ])('reads each Node alone when no certificate covers the data (%p)', async (code, reason) => {
    const graph = {
      query: async () => {
        throw new ResponseError(code as never, 'Refused', 'call-1' as never, reason as never)
      },
      get: async ({ raw }: { raw: string }) => {
        const origin = raw.slice(2)
        const props = nodes.get(origin)
        return props === undefined ? null : { props: { ...props, [ORIGIN]: origin } }
      },
    } as unknown as Pick<GraphApi, 'get' | 'query'>
    expect(Object.fromEntries(await readCompatibility(graph, asked))).toEqual(recorded)
  })

  test('fails on any other failure of the list', async () => {
    const graph = {
      query: async () => {
        throw new Error('Kernel unavailable')
      },
    } as unknown as Pick<GraphApi, 'get' | 'query'>
    await expect(readCompatibility(graph, asked)).rejects.toThrow('Kernel unavailable')
  })

  test('a person reads compatible, incompatible with its rule and reason, or not recorded', () => {
    expect(describeCompatibility(shellFits)).toBe(
      `compatible with Kernel 1.0.0-beta.61 since ${SINCE}`,
    )
    expect(describeCompatibility(agenciesBreaks)).toBe(
      `incompatible with Kernel 1.0.0-beta.61 since ${SINCE}: CALLABLE_EXECUTION_UNSUPPORTED: A Function declares an execution mode this Kernel does not serve.`,
    )
    // An absent Property and an empty object both hold no Kernel result.
    expect(describeCompatibility(undefined)).toBe('not recorded')
    expect(describeCompatibility({})).toBe('not recorded')
  })
})

describe('naming one installation (AM-41, AM-57, AM-73)', () => {
  const pin = {
    kind: 'release' as const,
    release: shell091.releaseDigest,
    build: shell091.buildDigest,
  }
  const summary = (version: string, source: PublishedRelease, yanked = false) => ({
    version,
    url: source.url,
    releaseDigest: source.releaseDigest,
    buildDigest: source.buildDigest,
    schemaRevision: REVISION,
    dependencies: [],
    dirty: false,
    yanked,
    publishedAt: '2026-10-04T00:00:00.000Z',
  })

  test('several Publications of one release: the highest not yanked, else the highest yanked', () => {
    const entry = installed('shell.astrale.ai', shell091.url, pin)
    expect(
      describeInstalled(
        entry,
        [summary('0.9.1', shell091), summary('0.9.5', shell091, true)],
        undefined,
      ).version,
    ).toBe('0.9.1')
    expect(
      describeInstalled(
        entry,
        [summary('0.9.1', shell091, true), summary('0.9.5', shell091, true)],
        undefined,
      ).version,
    ).toBe('0.9.5')
  })
})
