import type {
  Installation,
  InstalledRelease,
  InstallRequest,
  InstallResult,
} from '@astrale-os/sdk/client/schema'

import { ResponseError } from '@astrale-os/sdk/client'
import { createSchema } from '@astrale-os/sdk/client/schema'
import { defineSchema, schema } from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'
import { Command } from 'commander'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ServedDeployment } from '../../../lib/deployment/release'
import type { ReferenceInstallDependencies } from '../release-install'

import { deploymentReleaseFor } from '../../../__tests__/fixtures/publication'
import { connectAdminRegistry } from '../../../admin/registry'
import {
  fakeAdmin,
  publication,
  release,
  type FakeDomain,
  type FakeRelease,
} from '../../../admin/registry/__tests__/fake-admin'
import { transportFailure } from '../../../connection/__tests__/failure-fixtures'
import { markSentAgain } from '../../../connection/reasons'
import { DeploymentReadError } from '../../../lib/deployment/release'
import { registerCommand } from '../../../program/registry'
import { asBinary, captureProcess, ExitError, human } from '../../__tests__/fixtures/process'
import { admitIssuerChanges, issuerChangeConsent, issuerChangeLine } from '../issuer-consent'
import { installByReference } from '../release-install'
import { savedOperations } from '../saved-operation'
import { heldOperations, IDENTITY, TARGET } from './operations.fixture'

const GENERATED = '4a4c9a18-50f6-4d84-a7b7-2d83e3e45dc8'
const RETRY = '139137b5-af47-47ce-92b2-b64a2b0c63d7'
const INVOCATION = {
  source: 'https://kernel.test',
  id: 'domain-install',
} as ConstructorParameters<typeof ResponseError>[2]
const AGENCIES = 'agencies.test'
const REVISION = schema.revision(defineSchema(AGENCIES, { name: 'Test Domain' }))
const digest = (seed: string) => `sha256:${seed.repeat(64)}` as const
const JSON_OUTPUT = { json: true } as const

const A = 'https://agencies-production-0123456789abcdef.deployments.test'
const B = 'https://employees-production-fedcba9876543210.deployments.test'
/** Immutable deployments of one line, of another line, and a pre-line issuer of the same origin. */
const LINE = 'agencies-aaaaaaaaaaaaaaaa'
const A1 = `https://${LINE}-bbbbbbbbbbbbbbbb.deployments.test`
const A2 = `https://${LINE}-cccccccccccccccc.deployments.test`
const A_OTHER_LINE = 'https://agencies-dddddddddddddddd-bbbbbbbbbbbbbbbb.deployments.test'
const A_UNLINED = 'https://agencies-v3.unlined.test'

const io = captureProcess()

function served(origin: string, url: string, seed: string): ServedDeployment {
  return {
    origin,
    issuer: url,
    revision: REVISION,
    pin: { kind: 'release', release: digest(seed), build: digest('b') },
    release: deploymentReleaseFor(defineSchema(origin, { name: 'Test Domain' }), url).document,
  }
}

/** What a published fake release serves at its deployment URL. */
function servedRelease(source: FakeRelease, origin = AGENCIES): ServedDeployment {
  return {
    ...served(origin, source.url, '0'),
    pin: { kind: 'release', release: source.releaseDigest, build: source.buildDigest },
  }
}

function installedFrom(deployment: ServedDeployment, url = deployment.issuer): InstalledRelease {
  return {
    origin: deployment.origin,
    revision: deployment.revision,
    issuer: deployment.issuer,
    url: new URL(url).origin,
    pin: deployment.pin,
    inFlight: [],
  } as unknown as InstalledRelease
}

const EXECUTION = 'execution-install-1'

/** An install that ended without a result, in `state` with `outcome` when terminal. */
function unsettled(state: string, outcome?: unknown): Installation {
  return {
    execution: EXECUTION,
    status: { id: EXECUTION, state, ...(outcome === undefined ? {} : { outcome }) },
  } as unknown as Installation
}

function committed(
  origins: readonly string[],
  replaced: readonly string[] = [],
  operation = GENERATED,
): InstallResult {
  return {
    changed: true,
    receipt: {
      operation,
      transitions: origins.map((origin, index) => ({
        intent: {
          transition: `transition-${index}`,
          operation,
          origin,
          previous: replaced.includes(origin)
            ? { origin, revision: REVISION, generation: digest('f') }
            : null,
          generation: { origin, revision: REVISION, generation: digest(String(index)) },
        },
        phase: 'cutover',
        state: 'committed',
      })),
    },
  } as unknown as InstallResult
}

/** The Kernel's refusal of its own failed read of a deployment: empty details, like a backend failure. */
const backendUnavailable = () =>
  new ResponseError(5001 as never, 'Schema backend is unavailable.', INVOCATION, {
    code: 'SCHEMA_BACKEND_FAILED',
    details: {},
  })

/** What the Kernel answers of a Domain that is not installed. */
const notInstalled = () =>
  new ResponseError(1003, 'Not installed.', INVOCATION, { code: 'SCHEMA_NOT_FOUND', details: {} })

const releases = {
  v150: release('agencies-v150'),
  v151: release('agencies-v151'),
  v152: release('agencies-v152'),
  v160rc: release('agencies-v160rc'),
  v200rc: release('agencies-v200rc'),
  v300: release('agencies-v300'),
}

/** 1.5.2 is yanked; 1.6.x and 2.0.x have pre-releases only; 3.0.0 is the only (yanked) 3.0.x. */
function agenciesRegistry(): FakeDomain {
  return {
    id: 'domain-agencies',
    origin: AGENCIES,
    admins: new Set(['publisher']),
    installers: new Set(['installer']),
    publications: [
      publication('150', '1.5.0', releases.v150),
      publication('151', '1.5.1', releases.v151),
      publication('152', '1.5.2', releases.v152, { yankedAt: '2026-10-04T11:00:00.000Z' }),
      publication('160', '1.6.0-rc.1', releases.v160rc),
      publication('200', '2.0.0-rc.1', releases.v200rc),
      publication('300', '3.0.0', releases.v300, { yankedAt: '2026-10-04T11:30:00.000Z' }),
    ],
  }
}

const everyRelease = Object.fromEntries(
  Object.values(releases).map((entry) => [entry.url, servedRelease(entry)]),
)

/**
 * One install against a fake instance Kernel session and a fake Admin registry. `served` is what
 * each deployment URL serves (absent: unreadable); `listing` answers each installed-releases read.
 */
function harness(
  options: {
    readonly served?: Readonly<Record<string, ServedDeployment | (() => Promise<ServedDeployment>)>>
    readonly listing?: (call: number) => Promise<readonly InstalledRelease[]>
    readonly lifecycle?: (request: InstallRequest) => Promise<Installation>
    readonly installation?: Installation
    /** What `installation.status` answers for each Execution id; a list answers in turn. */
    readonly executions?: Readonly<Record<string, unknown>>
    readonly install?: (request: InstallRequest) => Promise<InstallResult>
    /** What the Kernel answers for an origin the listing omits; absent: it is not installed. */
    readonly inspect?: (origin: string) => Promise<unknown>
    readonly now?: () => number
    readonly caller?: string
    readonly registry?: 'down'
    readonly domain?: FakeDomain
    /** The Kernel's `replayed` marker on its Execution answer; absent: it sends none. */
    readonly replayed?: boolean
  } = {},
) {
  const admin = fakeAdmin({
    caller: options.caller ?? 'installer',
    domains: [options.domain ?? agenciesRegistry()],
  })
  const run = {
    requests: [] as InstallRequest[],
    credentials: [] as unknown[],
    reads: [] as string[],
    sleeps: [] as number[],
    registries: 0,
    queries: () => admin.queries.length,
    operations: heldOperations(),
    deps: {} as Partial<ReferenceInstallDependencies>,
  }
  let listings = 0
  const session = {
    schema: {
      installed: async () => options.listing?.(listings++) ?? (listings++, []),
      install: async (request: InstallRequest) => {
        run.requests.push(request)
        if (options.lifecycle !== undefined) return options.lifecycle(request)
        if (options.installation !== undefined) return options.installation
        const result = await (options.install ?? (async () => committed([AGENCIES])))(request)
        return completedInstallation(result)
      },
      inspect: async (origin: string) => {
        if (options.inspect === undefined) throw notInstalled()
        return options.inspect(origin)
      },
      installation: {
        status: async (execution: string) => {
          run.reads.push(`status ${execution}`)
          const answers = options.executions?.[execution]
          if (answers === undefined) throw new Error(`No Execution ${execution}`)
          if (!Array.isArray(answers)) return answers
          const reads = run.reads.filter((read) => read === `status ${execution}`).length
          return answers[Math.min(reads, answers.length) - 1]
        },
        result: async (execution: string) => {
          run.reads.push(`result ${execution}`)
          throw new ResponseError(4001 as never, 'Pending.', INVOCATION, {
            code: 'EXECUTION_PENDING',
            details: {},
          })
        },
      },
    },
  }
  run.deps = {
    createOperationId: () => GENERATED,
    withClientSession: (async (
      _opts: unknown,
      action: (context: never) => Promise<unknown>,
      credential: unknown,
    ) => {
      run.credentials.push(credential)
      return action({ session, target: TARGET, identity: IDENTITY } as never)
    }) as unknown as ReferenceInstallDependencies['withClientSession'],
    // The fake Kernel answers the whole install at once: the Execution it names was started.
    lifecycle: ((
      fake: typeof session,
      started: (execution: string, replayed?: boolean) => void,
    ) => ({
      install: async (request: InstallRequest) => {
        const answer = await fake.schema.install(request)
        started(answer.execution, options.replayed)
        return answer
      },
    })) as unknown as ReferenceInstallDependencies['lifecycle'],
    openRegistry: async (_opts, work) => {
      run.registries += 1
      if (options.registry === 'down') {
        throw transportFailure('Admin is unreachable.', 'connect', {
          kind: 'invocation',
          delivery: 'not-sent',
        })
      }
      return work(connectAdminRegistry(admin.context))
    },
    readDeployment: async (url: string) => {
      run.reads.push(url)
      const answer = options.served?.[url]
      if (answer === undefined) throw new DeploymentReadError(`GET ${url} failed.`)
      return typeof answer === 'function' ? answer() : answer
    },
    // Offline, the advisory pre-check reads every bundle as unreachable.
    readBundle: async (_release, url) => {
      throw new DeploymentReadError(`GET ${url} bundle failed.`)
    },
    operations: run.operations,
    now: options.now ?? (() => 0),
    sleep: async (ms: number) => void run.sleeps.push(ms),
  }
  return run
}

/** agencies.test installed from `from` until an install commits it from `to`. */
function moving(from: string, to: string) {
  const target = served(AGENCIES, to, '2')
  let moved = false
  return harness({
    served: { [to]: target },
    listing: async () => [installedFrom(moved ? target : served(AGENCIES, from, '1'))],
    install: async () => {
      moved = true
      return committed([AGENCIES], [AGENCIES])
    },
  })
}

async function refused(
  references: readonly [string, ...string[]],
  opts: Parameters<typeof installByReference>[1],
  run: ReturnType<typeof harness>,
): Promise<ReturnType<typeof io.failure>> {
  await expect(
    asBinary(() => installByReference(references, opts, run.deps), opts),
  ).rejects.toBeInstanceOf(ExitError)
  return io.failure()
}

const NOT_SENT = 'This command did not send the install.'

describe('install by URL', () => {
  test('a listing of unknown outcome is not told as an install not to retry', async () => {
    const message = 'Function outcome is unknown; do not retry automatically.'
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      listing: async () => Promise.reject(new ResponseError(5002 as never, message, INVOCATION)),
    })
    const { all } = await human(async () =>
      expect(installByReference([A], {}, run.deps)).rejects.toBeInstanceOf(ExitError),
    )
    expect(all).toContain('The Kernel could not say how this request ended.')
    expect(all).toContain(NOT_SENT)
    expect(all).not.toMatch(/do not retry/iu)
  })

  test('a failure before the send says that this command did not send the install', async () => {
    const lost = transportFailure('Timed out.', 'timeout', {
      kind: 'invocation',
      delivery: 'unknown',
    })
    for (const [listed, inspected] of [
      [lost, notInstalled()],
      [backendUnavailable(), notInstalled()],
      [undefined, lost],
    ]) {
      const run = harness({
        served: { [A]: served(AGENCIES, A, '1') },
        listing: async () => (listed === undefined ? [] : Promise.reject(listed)),
        inspect: async () => Promise.reject(inspected),
      })
      const failed = await refused([A], JSON_OUTPUT, run)
      expect(failed.hint).toBe(NOT_SENT)
      expect(failed).not.toHaveProperty('operation')
      expect(run.requests).toEqual([])
    }
  })

  test('reports an install that ended without a result by its reason or its Execution', async () => {
    const refusal = { code: 'SCHEMA_MIGRATION_REQUIRED', message: 'A migration is required.' }
    for (const [answer, expected] of [
      [
        unsettled('failed', { kind: 'failed', error: refusal }),
        { error: refusal.code, message: refusal.message },
      ],
      [unsettled('cancelled', { kind: 'cancelled' }), { error: 'INSTALLATION_CANCELLED' }],
      [unsettled('paused'), { error: 'INSTALLATION_PENDING', status: { state: 'paused' } }],
    ] as const) {
      const run = harness({
        served: { [A]: served(AGENCIES, A, '1') },
        installation: answer,
      })
      expect(await refused([A], JSON_OUTPUT, run)).toMatchObject(expected)
    }
  })

  test('guards each URL by the digest it serves and installs all of them atomically, in order', async () => {
    const a = served(AGENCIES, A, '1')
    const b = served('employees.test', B, '2')
    const previousB = { ...installedFrom(b), pin: { ...b.pin, release: digest('9') } }
    const run = harness({
      served: { [A]: a, [B]: b },
      listing: async (call) => (call === 0 ? [previousB] : [installedFrom(a), installedFrom(b)]),
      install: async () => committed(['employees.test', AGENCIES]),
    })

    await installByReference([B, A], JSON_OUTPUT, run.deps)

    expect(run.credentials).toEqual([{ principal: 'caller' }])
    // Without --timeout the install waits the Kernel client's 110 s for its outcome.
    expect(run.requests).toEqual([
      {
        operation: GENERATED,
        waitMs: 110_000,
        domains: [
          // The revision the plan read for each root: installed, then not installed.
          { release: { url: B, digest: digest('2') }, currentRevision: REVISION },
          { release: { url: A, digest: digest('1') }, currentRevision: null },
        ],
      } as never,
    ])
    const report = JSON.parse(io.stdout)
    expect(report.references).toEqual([
      {
        reference: B,
        origin: 'employees.test',
        url: B,
        pin: b.pin,
        previous: { revision: REVISION, pin: previousB.pin, issuer: B },
        installed: { revision: REVISION, pin: b.pin, issuer: B },
      },
      {
        reference: A,
        origin: AGENCIES,
        url: A,
        pin: a.pin,
        previous: null,
        installed: { revision: REVISION, pin: a.pin, issuer: A },
      },
    ])
    expect(report.precheck.skipped).toEqual([
      { reference: B, reason: 'bundle-unread' },
      { reference: A, reason: 'bundle-unread' },
    ])
    expect(report).not.toHaveProperty('recovered')
    expect(report.precheck).not.toHaveProperty('command')
  })

  test('prints one line per root, its status read from the Kernel receipt', async () => {
    const a = served(AGENCIES, A, '1')
    const b = served('employees.test', B, '2')
    const previousB = { ...installedFrom(b), pin: { ...b.pin, release: digest('9') } }
    const run = harness({
      served: { [A]: a, [B]: b },
      listing: async (call) =>
        call === 0 ? [installedFrom(a), previousB] : [installedFrom(a), installedFrom(b)],
      install: async () => committed(['employees.test'], ['employees.test']),
    })

    const { lines } = await human(() => installByReference([A, B], {}, run.deps))

    expect(lines).toContain(`Domains installed (operation ${GENERATED})`)
    expect(lines).toContain('  agencies.test   unchanged  release sha256:111111111111\n')
    expect(lines).toContain(
      '  employees.test  replaced   release sha256:222222222222 (was release sha256:999999999999)',
    )
  })

  test('refuses two references to one origin before anything is sent', async () => {
    const twoDeployments = harness({
      served: { [A]: served(AGENCIES, A, '1'), [B]: served(AGENCIES, B, '2') },
    })
    expect(await refused([A, B], JSON_OUTPUT, twoDeployments)).toMatchObject({
      error: 'DUPLICATE_ORIGIN',
    })
    expect(twoDeployments.requests).toEqual([])

    const sameUrl = harness()
    expect(await refused([A, `${A}/`], JSON_OUTPUT, sameUrl)).toMatchObject({
      error: 'DUPLICATE_ORIGIN',
    })
    expect(sameUrl.credentials).toEqual([])
  })

  test.each([
    [['https://CRM.example.test'], {}, 'INVALID_DOMAIN_URL'],
    [[A], { operation: 'guessable-operation' }, 'INVALID_FLAG'],
    [[A, B], { token: 'secret' }, 'INVALID_FLAG'],
    [[`${AGENCIES}@1.5`], { token: 'secret' }, 'INVALID_FLAG'],
  ] as const)('refuses %j %j before any install (%s)', async (references, opts, error) => {
    const run = harness()
    expect(await refused(references, { ...JSON_OUTPUT, ...opts }, run)).toMatchObject({ error })
    expect(run.requests).toEqual([])
    expect(run.registries).toBe(0)
  })

  test('installs an unreadable deployment with its token, without a digest, and reports the Kernel pin', async () => {
    const a = served(AGENCIES, A, '1')
    const run = harness({ listing: async (call) => (call === 0 ? [] : [installedFrom(a)]) })

    // An unreadable deployment names no origin, so an origin-scoped consent is not refused.
    await installByReference(
      [A],
      { ...JSON_OUTPUT, token: 'secret', allowIssuerChange: ['crm.test'] },
      run.deps,
    )

    expect(run.requests[0]!.domains).toEqual([{ release: { url: A, token: 'secret' } }])
    expect(JSON.parse(io.stdout).references[0]).toMatchObject({
      origin: AGENCIES,
      pin: null,
      installed: { pin: a.pin },
    })
  })

  test('reads a deployment that is not serving yet again, then installs it once', async () => {
    const a = served(AGENCIES, A, '1')
    let reads = 0
    const run = harness({
      served: {
        [A]: async () => {
          if (++reads < 3) throw new DeploymentReadError('503', { status: 503, retryAfter: '2' })
          return a
        },
      },
    })

    await installByReference([A], JSON_OUTPUT, run.deps)

    expect(run.sleeps).toEqual([2_000, 2_000])
    expect(run.requests).toEqual([
      {
        operation: GENERATED,
        waitMs: 110_000,
        domains: [{ release: { url: A, digest: digest('1') }, currentRevision: null }],
      } as never,
    ])
  })

  test('never sends again an install the Kernel refused', async () => {
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      install: async () => {
        throw backendUnavailable()
      },
    })

    expect(await refused([A], JSON_OUTPUT, run)).toMatchObject({
      error: 'RESPONSE_ERROR',
      code: 5001,
      reason: { code: 'SCHEMA_BACKEND_FAILED' },
    })
    expect(run.requests).toHaveLength(1)
    expect(run.sleeps).toEqual([])
  })

  test('exits with a refused installed-list read and installs nothing', async () => {
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      listing: async () => {
        throw new ResponseError(1003 as never, 'Function input is invalid.', INVOCATION, {
          code: 'FUNCTION_INPUT_INVALID',
          details: {},
        })
      },
    })

    expect(await refused([A], JSON_OUTPUT, run)).toMatchObject({
      error: 'RESPONSE_ERROR',
      code: 1003,
      reason: { code: 'FUNCTION_INPUT_INVALID' },
    })
    expect(run.reads).toEqual([])
    expect(run.requests).toEqual([])
  })

  test('tells a human that a URL claims an origin it does not host (AM-19)', async () => {
    const run = harness({ served: { [A]: served(AGENCIES, A, '1') } })

    const { warnings } = await human(() => installByReference([A], {}, run.deps))

    expect(warnings).toContain(`origin ${AGENCIES} claimed by unverified deployment ${A}`)
    expect(run.requests).toHaveLength(1)
  })

  test('fails when the Kernel reports another pin than the one read before the install', async () => {
    const a = served(AGENCIES, A, '1')
    const run = harness({
      served: { [A]: a },
      listing: async (call) =>
        call === 0 ? [] : [{ ...installedFrom(a), pin: { ...a.pin, release: digest('7') } }],
    })

    expect(await refused([A], JSON_OUTPUT, run)).toMatchObject({ error: 'INSTALLED_PIN_MISMATCH' })
    expect(JSON.parse(io.stdout).references[0].installed.pin.release).toBe(digest('7'))
  })
})

describe('install by version', () => {
  test('@1.5 installs the highest stable 1.5.x that is not yanked, guarded by its release digest', async () => {
    const v151 = servedRelease(releases.v151)
    const run = harness({
      served: everyRelease,
      listing: async (call) => (call === 0 ? [] : [installedFrom(v151)]),
    })

    await installByReference([`${AGENCIES}@1.5`], JSON_OUTPUT, run.deps)

    // One index read: the Publications in one Query.
    expect(run.registries).toBe(1)
    expect(run.queries()).toBe(1)
    expect(run.reads).toEqual([releases.v151.url])
    expect(run.requests[0]!.domains).toEqual([
      {
        release: { url: releases.v151.url, digest: releases.v151.releaseDigest },
        currentRevision: null,
      },
    ] as never)
    expect(JSON.parse(io.stdout).references).toEqual([
      {
        reference: `${AGENCIES}@1.5`,
        origin: AGENCIES,
        url: releases.v151.url,
        version: '1.5.1',
        pin: v151.pin,
        previous: null,
        installed: { revision: REVISION, pin: v151.pin, issuer: releases.v151.url },
      },
    ])
  })

  test.each([
    ['@2.0.0-rc.1', { version: '2.0.0-rc.1' }],
    ['@1.5.2', { version: '1.5.2', yanked: true }],
  ] as const)('an exact version %s installs that version', async (selector, reference) => {
    const run = harness({ served: everyRelease })
    await installByReference([`${AGENCIES}${selector}`], JSON_OUTPUT, run.deps)
    expect(JSON.parse(io.stdout).references[0]).toEqual(expect.objectContaining(reference))
    if (!('yanked' in reference)) {
      expect(JSON.parse(io.stdout).references[0]).not.toHaveProperty('yanked')
    }
  })

  test.each([
    ['@1.6', 'no-stable-match'],
    ['@3.0', 'yanked-only'],
    ['@1.5.9', 'unknown-version'],
  ] as const)('%s resolves to nothing: VERSION_UNRESOLVED (%s)', async (selector, reason) => {
    const run = harness()
    expect(await refused([`${AGENCIES}${selector}`], JSON_OUTPUT, run)).toMatchObject({
      error: 'VERSION_UNRESOLVED',
      details: { origin: AGENCIES, reference: `${AGENCIES}${selector}`, reason },
    })
    expect(run.credentials).toEqual([])
  })

  test.each([
    [[`${AGENCIES}@1`], 'PUBLICATION_VERSION_INVALID'],
    [[`${AGENCIES}@^1.5`], 'PUBLICATION_VERSION_INVALID'],
    [['agencies@1.5.0'], 'INVALID_ARGUMENT'],
    [['HTTPS://agencies.test@1.5'], 'INVALID_ARGUMENT'],
    [[`${AGENCIES}@1.5`, `${AGENCIES}@1.5.0`], 'DUPLICATE_ORIGIN'],
  ] as const)('refuses %j before Admin is opened (%s)', async (references, error) => {
    const run = harness()
    expect(await refused(references, JSON_OUTPUT, run)).toMatchObject({ error })
    expect(run.registries).toBe(0)
    expect(run.credentials).toEqual([])
  })

  test('versions and URLs mix in one atomic install, in the order written', async () => {
    const employees = release('employees-url')
    const run = harness({
      served: { ...everyRelease, [employees.url]: servedRelease(employees, 'employees.test') },
      install: async () => committed(['employees.test', AGENCIES]),
    })

    await installByReference([employees.url, `${AGENCIES}@1.5`], JSON_OUTPUT, run.deps)

    expect(run.requests[0]!.domains).toEqual([
      {
        release: { url: employees.url, digest: employees.releaseDigest },
        currentRevision: null,
      },
      {
        release: { url: releases.v151.url, digest: releases.v151.releaseDigest },
        currentRevision: null,
      },
    ] as never)
    const references = JSON.parse(io.stdout).references as Record<string, unknown>[]
    expect(references.map(({ reference }) => reference)).toEqual([employees.url, `${AGENCIES}@1.5`])
    expect(references[0]).not.toHaveProperty('version')
  })

  test('an Admin that cannot answer or show the Domain fails version references only, before any Kernel call', async () => {
    // A caller without domain_installer reads the Domain as absent.
    const outsider = harness({ caller: 'outsider' })
    expect(await refused([`${AGENCIES}@1.5`], JSON_OUTPUT, outsider)).toMatchObject({
      error: 'REGISTRY_DOMAIN_NOT_FOUND',
      details: { origin: AGENCIES },
    })
    expect(outsider.credentials).toEqual([])

    const versions = harness({ registry: 'down' })
    expect(await refused([`${AGENCIES}@1.5`], JSON_OUTPUT, versions)).toMatchObject({
      error: 'REGISTRY_UNAVAILABLE',
      details: { reason: 'transport' },
      hint: NOT_SENT,
    })
    expect(versions.credentials).toEqual([])

    const urls = harness({ registry: 'down', served: everyRelease })
    await installByReference([releases.v151.url], JSON_OUTPUT, urls.deps)
    expect(urls.registries).toBe(0)
    expect(urls.requests).toHaveLength(1)
  })

  test('a version and a URL naming one deployment are refused after the registry read', async () => {
    const run = harness({ served: everyRelease })
    expect(await refused([releases.v151.url, `${AGENCIES}@1.5`], JSON_OUTPUT, run)).toMatchObject({
      error: 'DUPLICATE_ORIGIN',
    })
    expect(run.registries).toBe(1)
    expect(run.credentials).toEqual([])
  })

  test('a Publication that names no installable deployment is refused, never installed', async () => {
    const queried = { ...releases.v151, url: `${releases.v151.url}/?preview=1` }
    const run = harness({
      domain: { ...agenciesRegistry(), publications: [publication('151', '1.5.1', queried)] },
    })

    expect(await refused([`${AGENCIES}@1.5`], JSON_OUTPUT, run)).toMatchObject({
      error: 'REGISTRY_UNAVAILABLE',
      details: { reason: 'response-invalid', reference: `${AGENCIES}@1.5`, version: '1.5.1' },
    })
    expect(run.credentials).toEqual([])
  })

  test('refuses a deployment that no longer serves the release its Publication names', async () => {
    const run = harness({ served: { [releases.v151.url]: servedRelease(releases.v150) } })

    expect(await refused([`${AGENCIES}@1.5`], JSON_OUTPUT, run)).toMatchObject({
      error: 'PUBLICATION_RELEASE_MISMATCH',
      details: {
        version: '1.5.1',
        expected: releases.v151.releaseDigest,
        served: releases.v150.releaseDigest,
      },
    })
    expect(run.requests).toEqual([])
  })

  test('an unknown outcome names the same operation, with the exact version, consents and targets', async () => {
    const run = harness({
      served: everyRelease,
      listing: async () => [installedFrom(servedRelease(releases.v150))],
      install: async () => {
        throw transportFailure('Invocation outcome is unknown.', 'unknown', {
          kind: 'invocation',
          delivery: 'unknown',
        })
      },
    })

    const failure = await refused(
      [`${AGENCIES}@1.5`],
      {
        ...JSON_OUTPUT,
        operation: RETRY,
        allowIssuerChange: [AGENCIES],
        revokePrevious: true,
        instance: 'acme-prod',
        adminUrl: 'https://admin.test/api',
      },
      run,
    )
    expect(String(run.requests[0]!.operation)).toBe(RETRY)
    expect(failure).toMatchObject({
      operation: RETRY,
      resend:
        `astrale domain install ${AGENCIES}@1.5.1 ` +
        `--allow-issuer-change=${AGENCIES} --revoke-previous -i acme-prod --admin-url https://admin.test/api ` +
        `--operation ${RETRY}`,
    })
    expect(failure).not.toHaveProperty('fresh')
  })
})

describe('issuer changes need consent, planned from readable installations', () => {
  test('one refusal names every unconsented change of an install, before anything is sent', async () => {
    const B1 = 'https://employees-eeeeeeeeeeeeeeee-bbbbbbbbbbbbbbbb.deployments.test'
    const B_OTHER = 'https://employees-ffffffffffffffff-cccccccccccccccc.deployments.test'
    const run = harness({
      served: {
        [A2]: served(AGENCIES, A2, '2'),
        [B_OTHER]: served('employees.test', B_OTHER, '3'),
      },
      listing: async () => [
        installedFrom(served(AGENCIES, A1, '1')),
        installedFrom(served('employees.test', B1, '4')),
      ],
    })

    expect(await refused([A2, B_OTHER], JSON_OUTPUT, run)).toMatchObject({
      error: 'ISSUER_CHANGE_NOT_CONSENTED',
      details: {
        origins: [
          { origin: AGENCIES, installed: A1, replacement: A2, line: 'same' },
          { origin: 'employees.test', installed: B1, replacement: B_OTHER, line: 'cross' },
        ],
      },
    })
    // The bare flag consents to the same-line change only.
    io.stderr = ''
    const partial = await refused([A2, B_OTHER], { ...JSON_OUTPUT, allowIssuerChange: [''] }, run)
    expect(partial.details.origins).toEqual([
      { origin: 'employees.test', installed: B1, replacement: B_OTHER, line: 'cross' },
    ])
    expect(run.requests).toEqual([])
  })

  test('a bare flag consents to a same-line change; another line needs the origin and may revoke', async () => {
    const run = moving(A1, A2)
    await installByReference([A2], { ...JSON_OUTPUT, allowIssuerChange: [''] }, run.deps)
    expect(run.requests[0]!.domains).toEqual([
      {
        release: { url: A2, digest: digest('2') },
        currentRevision: REVISION,
        consent: { issuer: { from: A1, to: A2 } },
      },
    ] as never)
    expect(JSON.parse(io.stdout).references[0]).toMatchObject({
      previous: { issuer: A1 },
      installed: { issuer: A2 },
      consent: { from: A1, to: A2, previous: 'drain' },
    })

    const bare = moving(A1, A_OTHER_LINE)
    expect(
      await refused([A_OTHER_LINE], { ...JSON_OUTPUT, allowIssuerChange: [''] }, bare),
    ).toMatchObject({ details: { origins: [{ origin: AGENCIES, line: 'cross' }] } })

    io.stdout = ''
    const scoped = moving(A1, A_OTHER_LINE)
    await installByReference(
      [A_OTHER_LINE],
      { ...JSON_OUTPUT, allowIssuerChange: [AGENCIES], revokePrevious: true },
      scoped.deps,
    )
    expect(scoped.requests[0]!.domains[0]).toMatchObject({
      consent: { issuer: { from: A1, to: A_OTHER_LINE }, previous: 'revoke' },
    })
    expect(JSON.parse(io.stdout).references[0].consent).toEqual({
      from: A1,
      to: A_OTHER_LINE,
      previous: 'revoke',
    })
  })

  test('an installation the listing omits is read by its origin before consent is planned', async () => {
    const run = harness({
      served: { [A1]: served(AGENCIES, A1, '2') },
      inspect: async (origin) => ({
        origin,
        revision: REVISION,
        release: { identity: { issuer: A_UNLINED } },
      }),
    })
    await installByReference([A1], { ...JSON_OUTPUT, allowIssuerChange: [AGENCIES] }, run.deps)
    expect(run.requests[0]!.domains[0]).toEqual({
      release: { url: A1, digest: digest('2') },
      currentRevision: REVISION,
      consent: { issuer: { from: A_UNLINED, to: A1 } },
    })
  })

  test.each([
    ['not found', new ResponseError(3002, 'Not found.', INVOCATION), 'first install'],
    ['SCHEMA_NOT_FOUND', notInstalled(), 'first install'],
    [
      'SCHEMA_NOT_READY',
      new ResponseError(1003, 'Not ready.', INVOCATION, { code: 'SCHEMA_NOT_READY', details: {} }),
      'refused',
    ],
    ['an unavailable backend', backendUnavailable(), 'refused'],
  ] as const)('reading the origin answers %s: %s', async (_name, answer, outcome) => {
    const run = harness({
      served: { [A1]: served(AGENCIES, A1, '2') },
      inspect: async () => {
        throw answer
      },
    })
    if (outcome === 'refused') {
      await refused([A1], JSON_OUTPUT, run)
      expect(run.requests).toEqual([])
    } else {
      await installByReference([A1], JSON_OUTPUT, run.deps)
      expect(run.requests[0]!.domains[0]).not.toHaveProperty('consent')
    }
  })

  test('refuses an origin-scoped consent that names no Domain of the install', async () => {
    const run = moving(A1, A2)
    expect(
      await refused([A2], { ...JSON_OUTPUT, allowIssuerChange: ['crm.test'] }, run),
    ).toMatchObject({ error: 'INVALID_FLAG' })
    expect(run.requests).toEqual([])
  })

  test('a refusal stays a refusal, even when the installed state already matches', async () => {
    const a2 = served(AGENCIES, A2, '2')
    const run = harness({
      served: { [A2]: a2 },
      // The listing read before the install is stale: another run committed the move since.
      listing: async (call) =>
        call === 0 ? [installedFrom(served(AGENCIES, A1, '1'))] : [installedFrom(a2)],
      install: async () => {
        throw new ResponseError(1003, 'Function input is invalid.', INVOCATION, {
          code: 'SCHEMA_INPUT_INVALID',
          details: { phase: 'input', path: '/domains/0/consent', issue: 'invalid' },
        })
      },
    })
    expect(await refused([A2], { ...JSON_OUTPUT, allowIssuerChange: [''] }, run)).toMatchObject({
      error: 'RESPONSE_ERROR',
      reason: { code: 'SCHEMA_INPUT_INVALID' },
    })
    expect(io.stdout).toBe('')
  })
})

describe('issuer change lines and consent flags', () => {
  const deployment = (line: string, content: string, domain = 'astrale.app', scheme = 'https') =>
    `${scheme}://${line}-${content}.${domain}`
  const S1 = deployment('shell-aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb')
  const S2 = deployment('shell-aaaaaaaaaaaaaaaa', 'cccccccccccccccc')

  test('a change stays on its line only under the same line, routing domain and scheme', () => {
    expect(issuerChangeLine(S1, S2, S2)).toBe('same')
    // The port is not part of the line: a local Host serves each deployment on its own port.
    const local = (content: string, port: number) =>
      deployment('shell-aaaaaaaaaaaaaaaa', content, `localhost:${port}`, 'http')
    expect(
      issuerChangeLine(
        local('bbbbbbbbbbbbbbbb', 4001),
        local('cccccccccccccccc', 4002),
        local('cccccccccccccccc', 4002),
      ),
    ).toBe('same')
    const otherLine = deployment('shell-dddddddddddddddd', 'bbbbbbbbbbbbbbbb')
    for (const [to, url] of [
      [otherLine, otherLine],
      [deployment('shell-aaaaaaaaaaaaaaaa', 'cccccccccccccccc', 'other.app'), S2],
      [deployment('shell-aaaaaaaaaaaaaaaa', 'cccccccccccccccc', 'astrale.app', 'http'), S2],
      [A_UNLINED, A_UNLINED],
      ['not-a-url', S2],
      // The served issuer decides with the URL: a same-line URL serving another line is cross-line.
      [otherLine, S2],
    ]) {
      expect(issuerChangeLine(S1, to!, url!)).toBe('cross')
    }
    expect(issuerChangeLine(A_UNLINED, S1, S1)).toBe('cross')
  })

  test('the command binds an origin to --allow-issuer-change only after =', async () => {
    const program = new Command().exitOverride()
    let seen: unknown
    registerCommand(program, {
      name: 'install',
      description: 'test',
      arguments: [{ name: 'references', description: 'refs', required: false, variadic: true }],
      options: [{ flags: '--allow-issuer-change [origin]', description: 'test', repeatable: true }],
      action: (async (references: string[], opts: { allowIssuerChange?: string[] }) => {
        seen = { references, values: opts.allowIssuerChange }
      }) as never,
    })
    await program.parseAsync(
      [
        'install',
        '--allow-issuer-change',
        'https://a.test',
        '--allow-issuer-change=a.test',
        '--allow-issuer-change=https://b.test',
      ],
      { from: 'user' },
    )
    expect(seen).toEqual({
      references: ['https://a.test'],
      values: ['', 'a.test', 'https://b.test'],
    })
    expect(() => issuerChangeConsent(['https://b.test'], false)).toThrow()
  })

  test('at a terminal a typed origin consents; a decline refuses it and every change not asked', async () => {
    const change = (origin: string) => ({
      origin,
      reference: A_OTHER_LINE,
      from: A1,
      to: A_OTHER_LINE,
      line: 'cross' as const,
    })
    const asked: string[] = []
    const refusal = admitIssuerChanges(
      [change('one.test'), change('two.test'), change('three.test')],
      issuerChangeConsent([], false),
      false,
      { tty: true, env: {}, argv: [] },
      async (_banner, expected) => {
        asked.push(expected)
        return expected === 'one.test'
      },
    )
    await expect(refusal).rejects.toMatchObject({
      code: 'ISSUER_CHANGE_NOT_CONSENTED',
      details: { origins: [{ origin: 'two.test' }, { origin: 'three.test' }] },
    })
    expect(asked).toEqual(['one.test', 'two.test'])
  })
})

function completedInstallation(result: InstallResult) {
  return {
    execution: 'install-execution' as never,
    status: {
      id: 'install-execution' as never,
      function: 'install-function' as never,
      version: digest('a'),
      state: 'completed',
      createdAt: '2026-10-11T18:00:00.000Z',
      outcome: { kind: 'completed', value: result },
    },
    result,
  } satisfies Installation
}

describe('durable installations', () => {
  test('retains execution and terminal status beside the committed JSON result', async () => {
    const run = harness({ served: { [A]: served(AGENCIES, A, '1') } })
    await installByReference([A], JSON_OUTPUT, run.deps)
    expect(JSON.parse(io.stdout)).toMatchObject({
      changed: true,
      execution: 'install-execution',
      status: { state: 'completed' },
    })
  })

  for (const state of ['pending', 'running', 'paused', 'failed', 'cancelled'] as const) {
    test(`${state} never claims success or reads installed pins after the call`, async () => {
      let listings = 0
      const status = {
        ...completedInstallation(committed([AGENCIES])).status,
        state,
        outcome:
          state === 'failed'
            ? {
                kind: 'failed' as const,
                error: {
                  code: 'DATA_MIGRATION_REQUIRED',
                  message: 'Stored data requires repair.',
                  details: { count: 2 },
                },
              }
            : state === 'cancelled'
              ? { kind: 'cancelled' as const }
              : undefined,
      }
      const run = harness({
        served: { [A]: served(AGENCIES, A, '1') },
        listing: async () => {
          listings++
          return []
        },
        installation: { execution: 'install-execution' as never, status },
      })
      const opts = {
        ...JSON_OUTPUT,
        operation: RETRY,
        mode: 'maintenance' as const,
        validationScope: 'full' as const,
        validationCounts: 'exact' as const,
        wait: false,
      }
      // Still running when --no-wait returned: what the command asked for, never a success claim.
      const failure =
        state === 'pending' || state === 'running'
          ? await installByReference([A], opts, run.deps).then(() => {
              const report = JSON.parse(io.stdout)
              expect(report).not.toHaveProperty('changed')
              expect(report).not.toHaveProperty('error')
              return { ...report, error: 'INSTALLATION_PENDING' }
            })
          : await refused([A], opts, run).then((refusal) => {
              expect(io.stdout).toBe('')
              return refusal
            })
      expect(failure).toMatchObject({
        execution: 'install-execution',
        status: { state },
        operation: RETRY,
        error:
          state === 'failed'
            ? 'DATA_MIGRATION_REQUIRED'
            : state === 'cancelled'
              ? 'INSTALLATION_CANCELLED'
              : 'INSTALLATION_PENDING',
      })
      // Followed by its Execution; once it ended, tried again with a fresh operation.
      expect(failure).not.toHaveProperty('replay')
      expect(String(failure.observe)).toContain('execution status install-execution')
      if (state === 'failed' || state === 'cancelled') {
        expect(failure.fresh).toContain(
          '--mode maintenance --validation-scope full --validation-counts exact --no-wait',
        )
        expect(failure.fresh).not.toContain('--operation')
      }
      expect(run.requests).toHaveLength(1)
      expect(run.requests[0]).toMatchObject({
        operation: RETRY,
        mode: 'maintenance',
        validation: { scope: 'full', counts: 'exact' },
        waitMs: 0,
      })
      expect(listings).toBe(1)
    })
  }

  test('--mode maintenance watches the session until it awaits Root, then shows its commands', async () => {
    const draining = {
      ...completedInstallation(committed([AGENCIES])).status,
      id: EXECUTION,
      state: 'running' as const,
      outcome: undefined,
      detail: { phase: 'draining' as const, mode: 'maintenance' as const },
    }
    const awaiting = {
      ...draining,
      state: 'waiting' as const,
      detail: { phase: 'awaiting' as const, mode: 'maintenance' as const, command: 1 },
    }
    let listings = 0
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      listing: async () => {
        listings++
        return []
      },
      installation: { execution: EXECUTION as never, status: draining as never },
      executions: { [EXECUTION]: [draining, awaiting] },
    })
    await installByReference(
      [A],
      { ...JSON_OUTPUT, mode: 'maintenance', instance: 'staging', as: 'root' },
      run.deps,
    )
    // The watch reads the status alone: an outcome wait never answers a session that awaits.
    expect(run.reads).toEqual([A, `status ${EXECUTION}`, `status ${EXECUTION}`])
    expect(JSON.parse(io.stdout)).toMatchObject({
      execution: EXECUTION,
      status: { state: 'waiting', detail: { phase: 'awaiting', command: 1 } },
      operation: GENERATED,
      apply: `astrale domain installation apply ${EXECUTION} -i staging --as root`,
      cancel: `astrale execution cancel ${EXECUTION} -i staging --as root`,
    })
    // An open session installed nothing: no pins are read back.
    expect(listings).toBe(1)

    const shown = await human(() =>
      installByReference([A], { mode: 'maintenance', instance: 'staging' }, run.deps),
    )
    expect(shown.lines).toContain(
      `Maintenance session ${EXECUTION} awaits command 1 (operation ${GENERATED})`,
    )
    expect(shown.lines).toContain('The Instance is closed to other callers')
  })

  test('--mode maintenance reads the session at a quarter of the time watched, at most once a second', async () => {
    const draining = {
      ...completedInstallation(committed([AGENCIES])).status,
      id: EXECUTION,
      state: 'running' as const,
      outcome: undefined,
      detail: { phase: 'draining' as const, mode: 'maintenance' as const },
    }
    const awaiting = {
      ...draining,
      state: 'waiting' as const,
      detail: { phase: 'awaiting' as const, mode: 'maintenance' as const, command: 1 },
    }
    // Each status read takes 400 ms; the clock moves only with reads and pauses.
    let slept = 0
    const reads = () => run.reads.filter((read) => read.startsWith('status')).length
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: { execution: EXECUTION as never, status: draining as never },
      executions: { [EXECUTION]: [draining, draining, draining, draining, draining, awaiting] },
      now: () => 400 * reads() + slept,
    })
    run.deps = {
      ...run.deps,
      sleep: async (ms: number) => {
        run.sleeps.push(ms)
        slept += ms
      },
    }
    await installByReference(
      [A],
      { ...JSON_OUTPUT, mode: 'maintenance', instance: 'staging', as: 'root' },
      run.deps,
    )
    // The first read follows at once; each next one waits as long as a read took, then a quarter
    // of the time watched, then at most a second.
    expect(run.sleeps).toEqual([1, 400, 400, 501, 726, 1_000])
    expect(JSON.parse(io.stdout)).toMatchObject({
      status: { state: 'waiting', detail: { phase: 'awaiting', command: 1 } },
    })
  })

  test('--mode maintenance stops watching a session that expired: nothing more comes of it', async () => {
    const draining = {
      ...completedInstallation(committed([AGENCIES])).status,
      id: EXECUTION,
      state: 'running' as const,
      outcome: undefined,
      detail: { phase: 'draining' as const, mode: 'maintenance' as const },
    }
    const expired = { ...draining, state: 'expired' as const, detail: undefined }
    // The clock moves with the pauses, so a watch that went on would end with its time.
    let slept = 0
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: { execution: EXECUTION as never, status: draining as never },
      executions: { [EXECUTION]: [draining, expired] },
      now: () => slept,
    })
    run.deps = { ...run.deps, sleep: async (ms: number) => void (slept += ms) }
    const failure = await refused([A], { ...JSON_OUTPUT, mode: 'maintenance' }, run)
    expect(run.reads.filter((read) => read.startsWith('status'))).toHaveLength(2)
    expect(failure).toMatchObject({ error: 'INSTALLATION_EXPIRED', execution: EXECUTION })
  })

  test('--no-wait does not watch the session: an awaiting one is shown, any other is not', async () => {
    const awaiting = {
      ...completedInstallation(committed([AGENCIES])).status,
      state: 'waiting' as const,
      outcome: undefined,
      detail: { phase: 'awaiting' as const, mode: 'maintenance' as const, command: 1 },
    }
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: { execution: EXECUTION as never, status: awaiting as never },
    })
    await installByReference([A], { ...JSON_OUTPUT, mode: 'maintenance', wait: false }, run.deps)
    expect(run.reads.filter((read) => read.startsWith('status'))).toEqual([])
    expect(JSON.parse(io.stdout)).toMatchObject({
      execution: EXECUTION,
      status: { state: 'waiting' },
    })
  })

  test('a completed install names its Execution and what its class did to the data', async () => {
    for (const [detail, line] of [
      [
        { phase: 'completed', class: 'revalidate', progress: { pages: 12, interruptions: 0 } },
        'execution: install-execution (revalidate: the data was revalidated before the activation, 12 pages)',
      ],
      [
        { phase: 'completed', class: 'immediate' },
        'execution: install-execution (immediate: applied at once, without reading the data)',
      ],
      [
        { phase: 'completed', class: 'noop' },
        'execution: install-execution (noop: nothing to change)',
      ],
      [undefined, 'execution: install-execution'],
    ] as const) {
      const installation = completedInstallation(committed([AGENCIES]))
      const run = harness({
        served: { [A]: served(AGENCIES, A, '1') },
        installation: {
          ...installation,
          status: { ...installation.status, ...(detail === undefined ? {} : { detail }) },
        } as never,
      })
      const shown = await human(() => installByReference([A], {}, run.deps))
      expect(shown.lines).toContain(`Domain installed (operation ${GENERATED})`)
      expect(shown.lines).toContain(`  ${line}\n`.trimEnd())
    }
  })

  test('a wait that ended before the install did is no failure: a neutral mark, exit 0', async () => {
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: {
        ...unsettled('running'),
        status: { ...unsettled('running').status, detail: { phase: 'validating' } },
      } as never,
    })
    await installByReference([A], { ...JSON_OUTPUT, timeout: '150', instance: 'staging' }, run.deps)
    expect(JSON.parse(io.stdout)).toEqual({
      execution: EXECUTION,
      lifecycle: 'install',
      status: { id: EXECUTION, state: 'running', detail: { phase: 'validating' } },
      operation: GENERATED,
      observe: `astrale execution status ${EXECUTION} -i staging`,
      follow: `astrale execution result ${EXECUTION} --wait -i staging`,
      precheck: expect.anything(),
    })

    const shown = await human(() =>
      installByReference([A], { timeout: '150', instance: 'staging' }, run.deps),
    )
    expect(shown.all).toContain(
      `Installation ${EXECUTION} still runs on the Kernel: this command's wait (--timeout) ended first.`,
    )
    expect(shown.all).toContain(
      `Wait for it: astrale execution result ${EXECUTION} --wait -i staging`,
    )
    expect(shown.all).not.toContain('✖')
    expect(shown.all).not.toContain('installed (operation')
  })

  test('a failed install used its operation: it names the fresh command that tries again', async () => {
    const status = {
      ...completedInstallation(committed([AGENCIES])).status,
      state: 'failed' as const,
      outcome: {
        kind: 'failed' as const,
        error: { code: 'DATA_MIGRATION_REQUIRED', message: 'Repair stored data.' },
      },
    }
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: { execution: 'install-execution' as never, status },
    })
    const failure = await refused(
      [A],
      { ...JSON_OUTPUT, operation: RETRY, instance: 'staging' },
      run,
    )
    expect(failure).toMatchObject({
      execution: 'install-execution',
      operation: RETRY,
      fresh: `astrale domain install ${A} -i staging`,
      observe: 'astrale execution status install-execution -i staging',
    })
  })

  test('a refusal its code alone shows ran nothing: run it again fresh, with no claim on a record', async () => {
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      install: async () => {
        throw new ResponseError(4001 as never, 'A session is changing the schema.', INVOCATION, {
          code: 'SCHEMA_CHANGE_ACTIVE',
          details: {},
        })
      },
    })
    const failure = await refused([A], JSON_OUTPUT, run)
    expect(failure).toMatchObject({
      reason: { code: 'SCHEMA_CHANGE_ACTIVE' },
      operation: GENERATED,
      fresh: `astrale domain install ${A}`,
    })
    expect(failure).not.toHaveProperty('execution')
  })

  test('a human sees the failed execution, never already current', async () => {
    const status = {
      ...completedInstallation(committed([AGENCIES])).status,
      state: 'failed' as const,
      outcome: {
        kind: 'failed' as const,
        error: { code: 'DATA_MIGRATION_REQUIRED', message: 'Repair stored data.' },
      },
    }
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: { execution: 'install-execution' as never, status },
    })
    const shown = await human(async () => {
      await expect(installByReference([A], {}, run.deps)).rejects.toBeInstanceOf(ExitError)
    })
    expect(shown.all).toContain('DATA_MIGRATION_REQUIRED')
    expect(shown.all).toContain('install-execution')
    expect(shown.all).not.toContain('already current')
  })
})

test('an expired install says what it can hold, by what was asked for', async () => {
  const hint = async (mode?: 'maintenance') => {
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: unsettled('expired'),
    })
    const opts = { ...JSON_OUTPUT, instance: 'staging', ...(mode === undefined ? {} : { mode }) }
    const { hint } = await refused([A], opts, run)
    // Its outcome is not known: the request it sent stays saved.
    expect([...run.operations.held.keys()]).toEqual([GENERATED])
    return hint
  }
  expect(await hint()).toContain(`astrale execution cancel ${EXECUTION} -i staging`)
  expect(await hint('maintenance')).toContain('its session can hold the Instance closed')
})

describe('an interrupted wait leaves the durable Execution running', () => {
  /** A Kernel that answers the Execution (or not) and never ends it: the CLI waits until SIGINT. */
  function waiting(answer: boolean) {
    let sent = false
    const lifecycle = ((_session: unknown, started: (execution: string) => void) => ({
      install: async () => {
        if (answer) started(EXECUTION)
        sent = true
        return new Promise(() => {})
      },
    })) as unknown as ReferenceInstallDependencies['lifecycle']
    return { lifecycle, sent: () => sent }
  }

  test('Ctrl-C stops waiting, names the Execution and how to follow it, and exits 130', async () => {
    const run = harness({ served: { [A]: served(AGENCIES, A, '1') } })
    const kernel = waiting(true)
    const listeners = process.listenerCount('SIGINT')
    void installByReference(
      [A],
      { ...JSON_OUTPUT, instance: 'staging' },
      {
        ...run.deps,
        lifecycle: kernel.lifecycle,
      },
    )
    while (!kernel.sent()) await new Promise((resolve) => setTimeout(resolve, 1))
    expect(() => process.emit('SIGINT')).toThrow(new ExitError(130))
    expect(io.failure()).toEqual({
      error: 'INTERRUPTED',
      message:
        'Stopped waiting: the Kernel recorded the install, and stopping here does not cancel it.',
      execution: EXECUTION,
      lifecycle: 'install',
      operation: GENERATED,
      observe: `astrale execution status ${EXECUTION} -i staging`,
      follow: `astrale execution result ${EXECUTION} --wait -i staging`,
    })
    expect(process.listenerCount('SIGINT')).toBe(listeners)
  })

  test('interrupted before the Kernel answered, it names the operation and how to send it again', async () => {
    const run = harness({ served: { [A]: served(AGENCIES, A, '1') } })
    const kernel = waiting(false)
    void installByReference([A], JSON_OUTPUT, { ...run.deps, lifecycle: kernel.lifecycle })
    while (!kernel.sent()) await new Promise((resolve) => setTimeout(resolve, 1))
    expect(() => process.emit('SIGINT')).toThrow(new ExitError(130))
    const failure = io.failure()
    expect(failure).toMatchObject({
      error: 'INTERRUPTED',
      message: 'Interrupted before the Kernel answered the install.',
      operation: GENERATED,
      resend: `astrale domain install ${A} --operation ${GENERATED}`,
    })
    expect(failure).not.toHaveProperty('execution')
    expect(failure).not.toHaveProperty('fresh')
    // The request stays saved: what the operation names is sent again as it was.
    expect([...run.operations.held.keys()]).toEqual([GENERATED])
  })

  test('a wait that ends stops listening for Ctrl-C', async () => {
    const listeners = process.listenerCount('SIGINT')
    const run = harness({ served: { [A]: served(AGENCIES, A, '1') } })
    await installByReference([A], JSON_OUTPUT, run.deps)
    expect(process.listenerCount('SIGINT')).toBe(listeners)
  })
})

describe('published SDK durable decoder through the install command', () => {
  for (const state of ['completed', 'failed', 'waiting'] as const) {
    test(`${state}: consumes the reference and exact Execution reads before presenting`, async () => {
      const calls: string[] = []
      const result = {
        changed: false as const,
        domains: [{ origin: AGENCIES, revision: REVISION, generation: digest('a') }] as const,
      }
      const outcome =
        state === 'failed'
          ? {
              kind: 'failed' as const,
              error: {
                code: 'DATA_MIGRATION_REQUIRED',
                message: 'Repair required.',
                details: { count: 2 },
              },
            }
          : { kind: 'completed' as const, value: result }
      const status = {
        id: 'install-execution',
        function: 'install-function',
        version: digest('a'),
        state,
        createdAt: '2026-10-11T18:00:00Z',
        ...(state === 'waiting'
          ? { detail: { phase: 'awaiting', command: 1, mode: 'maintenance' } }
          : { outcome }),
      }
      const api = createSchema(
        async (call) => {
          calls.push(typeof call.target === 'string' ? call.target : String(call.target))
          if (calls.length === 1)
            return { kind: 'execution', execution: 'install-execution' } as never
          if (calls.at(-1)!.endsWith('.result')) return { kind: 'value', value: outcome } as never
          return { kind: 'value', value: status } as never
        },
        { maximumReleaseBytes: 1048576, maximumBundleBytes: 1048576 },
      )
      let listings = 0
      const run = harness({
        served: { [A]: served(AGENCIES, A, '1') },
        listing: async () => {
          listings++
          return []
        },
        lifecycle: (request) => api.install(request),
      })
      if (state === 'completed') {
        await installByReference([A], JSON_OUTPUT, run.deps)
        expect(JSON.parse(io.stdout)).toMatchObject({
          execution: 'install-execution',
          changed: false,
          status: { state },
        })
        expect(listings).toBe(2)
      } else if (state === 'waiting') {
        // A maintenance session that awaits Root is what `--mode maintenance` asked for.
        await installByReference([A], { ...JSON_OUTPUT, mode: 'maintenance' }, run.deps)
        expect(JSON.parse(io.stdout)).toMatchObject({
          execution: 'install-execution',
          status: { state, detail: { phase: 'awaiting', command: 1 } },
        })
        expect(listings).toBe(1)
      } else {
        const failure = await refused([A], JSON_OUTPUT, run)
        expect(failure).toMatchObject({
          execution: 'install-execution',
          status: { state },
          error: 'DATA_MIGRATION_REQUIRED',
        })
        expect(listings).toBe(1)
      }
      expect(calls[0]).toContain('function.install')
      expect(calls.at(-1)).toContain('Execution.method.status')
      expect(calls).toHaveLength(state === 'waiting' ? 2 : 3)
      expect(run.requests).toHaveLength(1)
    })
  }
})

test('durable dependency refusal retains its advisory precheck and exact Kernel failure', async () => {
  const status = {
    ...completedInstallation(committed([AGENCIES])).status,
    state: 'failed' as const,
    outcome: {
      kind: 'failed' as const,
      error: {
        code: 'SCHEMA_DEPENDENTS_INCOMPATIBLE',
        message: 'Dependent would break.',
        details: { origins: ['consumer.test'] },
      },
    },
  }
  const run = harness({
    served: { [A]: served(AGENCIES, A, '1') },
    installation: { execution: 'install-execution' as never, status },
  })
  const failure = await refused([A], JSON_OUTPUT, run)
  expect(failure).toMatchObject({
    error: 'SCHEMA_DEPENDENTS_INCOMPATIBLE',
    precheck: { skipped: [{ reference: A, reason: 'bundle-unread' }] },
    status: { outcome: { error: { details: { origins: ['consumer.test'] } } } },
  })
})

describe('an operation conflict refuses this install: nothing ran for it', () => {
  const conflict = (details: Record<string, string>, code = 'SCHEMA_OPERATION_CONFLICT') =>
    new ResponseError(4001 as never, 'The operation id was already used.', INVOCATION, {
      code,
      details,
    })
  /** The online install the operation already names, completed: A1 replaced by A2. */
  const online = {
    ...completedInstallation(committed([AGENCIES], [AGENCIES], RETRY)).status,
    id: EXECUTION,
  }
  const usedBy = (mode?: string) =>
    harness({
      served: { [A]: served(AGENCIES, A, '1'), [A2]: served(AGENCIES, A2, '2') },
      listing: async () => [installedFrom(served(AGENCIES, A2, '2'))],
      install: async () => {
        throw conflict({ operation: RETRY, execution: EXECUTION, ...(mode ? { mode } : {}) })
      },
      executions: { [EXECUTION]: online },
    })
  const message =
    `Operation ${RETRY} is already recorded with another request, online install ${EXECUTION}: ` +
    'it completed. Nothing was started now.'

  test('a maintenance install under the operation of a completed online install', async () => {
    const run = usedBy('online')
    const opts = { operation: RETRY, mode: 'maintenance' as const, instance: 'staging' }
    await expect(installByReference([A2], { ...JSON_OUTPUT, ...opts }, run.deps)).rejects.toEqual(
      new ExitError(5),
    )
    expect(io.stdout).toBe('')
    expect(io.failure()).toMatchObject({
      reason: { code: 'SCHEMA_OPERATION_CONFLICT' },
      hint: message,
      operation: RETRY,
      conflict: {
        execution: EXECUTION,
        lifecycle: 'install',
        mode: 'online',
        state: 'completed',
        outcome: { kind: 'completed' },
      },
      observe: `astrale execution status ${EXECUTION} -i staging`,
      fresh: `astrale domain install ${A2} --mode maintenance -i staging`,
    })
    const shown = await human(async () => {
      await expect(installByReference([A2], opts, run.deps)).rejects.toEqual(new ExitError(5))
    })
    expect(shown.all).toContain(`SCHEMA_OPERATION_CONFLICT: ${message}`)
    expect(shown.all).toContain(
      `Read that request's run: astrale execution status ${EXECUTION} -i staging`,
    )
    expect(shown.all).toContain(
      'If it is not what you asked for, run this install with a fresh operation: ' +
        `astrale domain install ${A2} --mode maintenance -i staging`,
    )
    // The operation's outcome is known: nothing of this request is left to send again.
    expect(run.operations.held.size).toBe(0)
    // Never that request's outcome as this command's answer.
    for (const claim of ['Domain installed', 'Maintenance session', 'was already recorded as']) {
      expect(shown.all).not.toContain(claim)
    }
  })

  test('another release under a used operation is refused, never compared with the other result', async () => {
    const run = usedBy('online')
    const shown = await human(async () => {
      await expect(
        installByReference([A], { operation: RETRY, allowIssuerChange: [AGENCIES] }, run.deps),
      ).rejects.toEqual(new ExitError(5))
    })
    expect(shown.all).toContain(`SCHEMA_OPERATION_CONFLICT: ${message}`)
    expect(shown.all).not.toContain('INSTALLED_PIN_MISMATCH')
    expect(shown.all).not.toContain('installed (operation')
    expect(run.requests).toHaveLength(1)
  })

  test('a conflict naming no Execution: nothing ran, and no other operation is advised', async () => {
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      install: async () => {
        throw conflict({}, 'IDEMPOTENCY_KEY_CONFLICT')
      },
    })
    await expect(
      installByReference([A], { ...JSON_OUTPUT, operation: RETRY }, run.deps),
    ).rejects.toEqual(new ExitError(5))
    const failure = io.failure()
    expect(failure).toMatchObject({
      hint: `Operation ${RETRY} is already recorded with another request. Nothing was started now.`,
    })
    expect(failure).not.toHaveProperty('fresh')
    expect(failure).not.toHaveProperty('conflict')
    expect(io.stdout).toBe('')
  })
})

describe('the Kernel says whether its answer replays the operation', () => {
  test('a replay marked by the Kernel says so once, and --json carries its marker', async () => {
    const run = harness({ served: { [A]: served(AGENCIES, A, '1') }, replayed: true })
    await installByReference([A], { ...JSON_OUTPUT, operation: RETRY }, run.deps)
    expect(JSON.parse(io.stdout)).toMatchObject({ execution: 'install-execution', replayed: true })
    const shown = await human(() => installByReference([A], { operation: RETRY }, run.deps))
    expect(shown.lines).toContain(
      `Operation ${RETRY} was already recorded as install-execution: this is its recorded outcome.`,
    )
  })

  test('an answer the Kernel marks new, or does not mark, never says it ran before', async () => {
    for (const replayed of [false, undefined]) {
      const run = harness({
        served: { [A]: served(AGENCIES, A, '1') },
        ...(replayed === undefined ? {} : { replayed }),
      })
      io.stdout = ''
      await installByReference([A], { ...JSON_OUTPUT, operation: RETRY }, run.deps)
      const report = JSON.parse(io.stdout)
      if (replayed === undefined) expect(report).not.toHaveProperty('replayed')
      else expect(report.replayed).toBe(false)
      const shown = await human(() => installByReference([A], { operation: RETRY }, run.deps))
      expect(shown.lines).not.toContain('was already recorded as')
    }
  })
})

describe('the revision each install was planned from', () => {
  const revisionOf = (run: ReturnType<typeof harness>) =>
    (run.requests[0]!.domains[0] as { readonly currentRevision?: unknown }).currentRevision

  test.each([
    ['a URL', A, { [A]: served(AGENCIES, A, '1') }],
    ['a version', `${AGENCIES}@1.5`, everyRelease],
    ['a version whose deployment the CLI cannot read', `${AGENCIES}@1.5`, {}],
  ] as const)('%s carries what the plan found installed, null when nothing is', async (...row) => {
    const [, reference, serving] = row
    const opts = { ...JSON_OUTPUT, allowIssuerChange: [AGENCIES] }
    const first = harness({ served: serving })
    await installByReference([reference], opts, first.deps)
    expect(revisionOf(first)).toBeNull()

    // Listed, then registered without the deployment pin the listing needs.
    const listed = harness({
      served: serving,
      listing: async () => [installedFrom(served(AGENCIES, A2, '4'))],
    })
    await installByReference([reference], opts, listed.deps).catch(() => undefined)
    expect(revisionOf(listed)).toBe(REVISION)
    const unlisted = harness({
      served: serving,
      inspect: async (origin) => ({ origin, revision: REVISION }),
    })
    await installByReference([reference], opts, unlisted.deps)
    expect(revisionOf(unlisted)).toBe(REVISION)
  })

  test('a URL that names no origin carries no revision: the plan could not look one up', async () => {
    const run = harness()
    await installByReference([A], JSON_OUTPUT, run.deps)
    expect(run.requests[0]!.domains[0]).not.toHaveProperty('currentRevision')
  })

  test('a maintenance install carries it too', async () => {
    const run = harness({ served: { [A]: served(AGENCIES, A, '1') } })
    await installByReference([A], { ...JSON_OUTPUT, mode: 'maintenance' }, run.deps)
    expect(revisionOf(run)).toBeNull()
  })

  test('an Instance that changed since: nothing installed, plan again, and no unknown outcome', async () => {
    const details = { phase: 'guard', origin: AGENCIES, expected: null, actual: REVISION }
    const error = {
      code: 'SCHEMA_REVISION_CONFLICT',
      message: 'Domain revision conflicts with current state.',
      details,
    }
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: unsettled('failed', { kind: 'failed', error }),
    })
    const sentence =
      `${AGENCIES} changed on this Instance since this install was planned ` +
      `(expected not installed, found revision ${REVISION}): nothing was installed. ` +
      'Run the install again to plan it from what is installed now.'
    await expect(installByReference([A], JSON_OUTPUT, run.deps)).rejects.toEqual(new ExitError(2))
    const failure = io.failure()
    expect(failure).toMatchObject({
      error: 'SCHEMA_REVISION_CONFLICT',
      hint: expect.stringContaining(sentence),
      execution: EXECUTION,
      fresh: `astrale domain install ${A}`,
    })
    expect(failure).not.toHaveProperty('resend')
    const shown = await human(async () => {
      await expect(installByReference([A], {}, run.deps)).rejects.toEqual(new ExitError(2))
    })
    expect(shown.all).toContain(sentence)
    expect(shown.all).toContain(`Try again with a fresh operation: astrale domain install ${A}`)
    expect(shown.all).not.toContain('--operation')
    expect(run.operations.held.size).toBe(0)
  })
})

describe('an operation names one saved request until its outcome is known', () => {
  const lost = () => {
    throw transportFailure('The connection closed.', 'receive', {
      kind: 'invocation',
      delivery: 'unknown',
    })
  }
  /** An install whose first answer is lost; `answers` then answers each send in turn. */
  function interrupted(answers: readonly (() => Promise<Installation>)[], replayed?: boolean) {
    let sends = 0
    let installed: readonly InstalledRelease[] = [installedFrom(served(AGENCIES, A1, '1'))]
    const run = harness({
      served: { [A2]: served(AGENCIES, A2, '2'), [B]: served('employees.test', B, '3') },
      listing: async () => installed,
      lifecycle: async () => (sends++ === 0 ? lost() : answers[sends - 2]!()),
      ...(replayed === undefined ? {} : { replayed }),
    })
    const opts = { ...JSON_OUTPUT, allowIssuerChange: [AGENCIES], instance: 'staging' }
    return {
      run,
      opts,
      send: async () => {
        await expect(installByReference([A2], opts, run.deps)).rejects.toEqual(new ExitError(1))
        // Whatever installs afterwards, the saved request is not planned again.
        installed = [
          { ...installedFrom(served(AGENCIES, A2, '2')), revision: digest('9') as never },
        ]
        const { operation, resend } = io.failure()
        expect(resend).toBe(
          `astrale domain install ${A2} --allow-issuer-change=${AGENCIES} -i staging --operation ${GENERATED}`,
        )
        expect(operation).toBe(GENERATED)
        expect([...run.operations.held.keys()]).toEqual([GENERATED])
        run.reads.length = 0
      },
    }
  }
  const completed = async () =>
    completedInstallation(committed([AGENCIES], [AGENCIES])) as Installation

  test('sent again after the first completed: the same request, its recorded outcome, exit 0', async () => {
    const { run, opts, send } = interrupted([completed], true)
    await send()
    await installByReference([A2], { ...opts, operation: GENERATED }, run.deps)

    expect(run.requests).toHaveLength(2)
    expect(run.requests[1]).toEqual(run.requests[0]!)
    // Nothing was read or planned again: neither the deployment, nor its Bundle.
    expect(run.reads).toEqual([])
    const report = JSON.parse(io.stdout)
    expect(report).toMatchObject({
      changed: true,
      execution: 'install-execution',
      replayed: true,
      savedRequest: true,
      references: [
        { reference: A2, origin: AGENCIES, consent: { from: A1, to: A2, previous: 'drain' } },
      ],
    })
    expect(report).not.toHaveProperty('precheck')
    expect(run.operations.held.size).toBe(0)
  })

  test('a person reads that the saved request is sent, and that nothing is planned again', async () => {
    const { run, send } = interrupted([completed], true)
    await send()
    const opts = { instance: 'staging', operation: GENERATED, allowIssuerChange: [AGENCIES] }
    const shown = await human(() => installByReference([A2], opts, run.deps))
    expect(shown.all).toContain(
      `Operation ${GENERATED} has a saved request: sending it again as it was. Nothing is read or planned again.`,
    )
    expect(shown.all).toContain(
      `Operation ${GENERATED} was already recorded as install-execution: this is its recorded outcome.`,
    )
    expect(shown.all).not.toContain('Pre-check')
  })

  test('a recorded outcome is not this run: a release installed since is said, never a failure', async () => {
    const { run, send } = interrupted([completed], true)
    await send()
    const moved = { ...installedFrom(served(AGENCIES, A2, '7')) }
    const session = { schema: { installed: async () => [moved] } }
    const withClientSession = (async (
      _opts: unknown,
      action: (context: never) => Promise<unknown>,
    ) => action({ session, target: TARGET, identity: IDENTITY } as never)) as never
    const lifecycle = ((_session: unknown, started: (id: string, replayed: boolean) => void) => ({
      install: async () => (started('install-execution', true), completed()),
    })) as never
    const opts = { instance: 'staging', operation: GENERATED }
    const shown = await human(() =>
      installByReference([A2], opts, { ...run.deps, withClientSession, lifecycle }),
    )
    expect(shown.all).toContain(
      `${AGENCIES} is now installed from another release (release ${digest('7').slice(0, 19)}): it changed since this operation ran.`,
    )
  })

  test('sent again after the first ended failed: its recorded failure, exit 2, and a new plan', async () => {
    const error = { code: 'DATA_MIGRATION_REQUIRED', message: 'Repair stored data.' }
    const failed = async () => unsettled('failed', { kind: 'failed', error })
    const { run, opts, send } = interrupted([failed], true)
    await send()
    await expect(
      installByReference([A2], { ...opts, operation: GENERATED }, run.deps),
    ).rejects.toEqual(new ExitError(2))
    const failure = io.failure()
    expect(failure).toMatchObject({
      error: error.code,
      replayed: true,
      savedRequest: true,
      fresh: `astrale domain install ${A2} --allow-issuer-change=${AGENCIES} -i staging`,
    })
    expect(failure).not.toHaveProperty('resend')
    expect(run.operations.held.size).toBe(0)
  })

  test('sent again while the first is recorded and has not started: it stays saved', async () => {
    const pending = async () => unsettled('pending')
    const refusal = async () => {
      throw new ResponseError(4001 as never, 'A session is changing the schema.', INVOCATION, {
        code: 'SCHEMA_CHANGE_ACTIVE',
        details: {},
      })
    }
    const { run, opts, send } = interrupted([refusal, pending, completed])
    await send()
    const again = { ...opts, operation: GENERATED }
    // Refused before the Kernel looked the operation up: that says nothing of the first one.
    await expect(installByReference([A2], again, run.deps)).rejects.toEqual(new ExitError(5))
    expect(io.failure()).toMatchObject({
      reason: { code: 'SCHEMA_CHANGE_ACTIVE' },
      savedRequest: true,
      resend: expect.stringContaining(`--operation ${GENERATED}`),
    })
    expect(io.failure()).not.toHaveProperty('execution')
    expect(run.operations.held.size).toBe(1)

    await installByReference([A2], again, run.deps)
    expect(JSON.parse(io.stdout)).toMatchObject({
      status: { state: 'pending' },
      savedRequest: true,
    })
    expect(run.operations.held.size).toBe(1)

    await installByReference([A2], again, run.deps)
    expect(run.operations.held.size).toBe(0)
    for (const request of run.requests) expect(request).toEqual(run.requests[0]!)
  })

  test.each([
    ['another root', [B], {}],
    ['one more root', [A2, B], {}],
    ['another mode', [A2], { mode: 'maintenance' }],
    ['another consent', [A2], { revokePrevious: true }],
  ] as const)('asked for %s, it is refused here: nothing is sent', async (_name, roots, asked) => {
    const { run, opts, send } = interrupted([])
    await send()
    await expect(
      installByReference(roots, { ...opts, ...asked, operation: GENERATED }, run.deps),
    ).rejects.toEqual(new ExitError(5))
    expect(io.failure()).toEqual({
      error: 'OPERATION_MISMATCH',
      message:
        `Operation ${GENERATED} is the install of ${A2} on ${TARGET.kernelIssuer} as ${IDENTITY}, ` +
        'whose outcome is not known yet, and this command asks for something else. Nothing was sent.',
      hint:
        'Run that install with this --operation first: it returns the recorded outcome, or starts ' +
        'it once if it never did.',
    })
    expect(run.requests).toHaveLength(1)
    expect(run.operations.held.size).toBe(1)
  })

  test('on another Instance or as another identity, it is refused here too', async () => {
    for (const other of [
      { target: { ...TARGET, kernelIssuer: 'https://other.test' }, identity: IDENTITY },
      { target: TARGET, identity: 'someone-else' },
    ]) {
      const { run, opts, send } = interrupted([])
      await send()
      const withClientSession = (async (
        _opts: unknown,
        action: (context: never) => Promise<unknown>,
      ) => action({ session: {}, ...other } as never)) as never
      await expect(
        installByReference(
          [A2],
          { ...opts, operation: GENERATED },
          { ...run.deps, withClientSession },
        ),
      ).rejects.toEqual(new ExitError(5))
      expect(io.failure()).toMatchObject({ error: 'OPERATION_MISMATCH' })
      expect(run.requests).toHaveLength(1)
    }
  })

  test('with no saved request it is planned as any install, with its revision', async () => {
    const run = harness({ served: { [A]: served(AGENCIES, A, '1') } })
    await installByReference([A], { ...JSON_OUTPUT, operation: RETRY }, run.deps)
    expect(run.requests[0]).toMatchObject({
      operation: RETRY,
      domains: [{ currentRevision: null }],
    } as never)
    const report = JSON.parse(io.stdout)
    expect(report).toHaveProperty('precheck')
    expect(report).not.toHaveProperty('savedRequest')
    expect(run.operations.log).toEqual([`save ${RETRY}`, `forget ${RETRY}`])
  })

  test('a refusal before any Execution drops it, and so does an install that never left', async () => {
    const refusal = new ResponseError(4001 as never, 'Busy.', INVOCATION, {
      code: 'SCHEMA_CHANGE_ACTIVE',
      details: {},
    })
    const unsent = transportFailure('Send failed.', 'send', {
      kind: 'invocation',
      delivery: 'not-sent',
    })
    for (const error of [refusal, unsent]) {
      const run = harness({
        served: { [A]: served(AGENCIES, A, '1') },
        install: async () => {
          throw error
        },
      })
      await refused([A], JSON_OUTPUT, run)
      expect(run.operations.log).toEqual([`save ${GENERATED}`, `forget ${GENERATED}`])
    }
  })

  test('the delivery token is sent each time and never saved', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'astrale-operations-'))
    try {
      let sends = 0
      const run = harness({
        lifecycle: async () => (sends++ === 0 ? lost() : completed()),
      })
      const deps = { ...run.deps, operations: savedOperations(directory) }
      const opts = { ...JSON_OUTPUT, token: 'delivery-secret', creds: 'credential-secret' }
      await expect(installByReference([A], opts, deps)).rejects.toEqual(new ExitError(1))
      expect(io.failure().resend).toBe(
        `astrale domain install ${A} --token '<token>' --creds '<credential>' --operation ${GENERATED}`,
      )
      const [file] = await readdir(directory)
      const written = await readFile(join(directory, file!), 'utf8')
      expect(JSON.parse(written)).toMatchObject({ request: { domains: [{ release: { url: A } }] } })
      expect(written).not.toContain('secret')
      expect(written).not.toContain('token')

      await installByReference([A], { ...opts, operation: GENERATED }, deps)
      expect(run.requests.map(({ domains }) => domains[0])).toEqual([
        { release: { url: A, token: 'delivery-secret' } },
        { release: { url: A, token: 'delivery-secret' } },
      ] as never)
      expect(await readdir(directory)).toEqual([])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

describe('a refusal the Kernel states a cause of is worded by that cause', () => {
  /** An install whose Execution the Kernel ended failed with `error`: what a human and a machine read. */
  async function ended(error: { code: string; message: string; details?: unknown }) {
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      installation: unsettled('failed', { kind: 'failed', error }),
    })
    const shown = await human(async () => {
      await expect(installByReference([A], {}, run.deps)).rejects.toEqual(new ExitError(2))
    })
    await expect(installByReference([A], JSON_OUTPUT, run.deps)).rejects.toEqual(new ExitError(2))
    return { text: shown.all, json: io.failure() }
  }

  test('a dependency cycle is a cycle, never a missing dependency', async () => {
    const details = {
      phase: 'dependency',
      origin: 'crm.test',
      dependency: AGENCIES,
      cause: 'DEPENDENCY_CYCLE',
    }
    const error = {
      code: 'SCHEMA_DEPENDENCY_MISSING',
      message: 'Domain schema is invalid.',
      details,
    }
    const { text, json } = await ended(error)
    const hint =
      'These Domains depend on each other in a cycle: remove one of these dependencies, then install again.'
    expect(text).toContain(
      `crm.test requires ${AGENCIES}, which requires crm.test, directly or through other Domains\n  ${hint}`,
    )
    expect(text).not.toContain('installed and ready')
    expect(text).toContain('✖ SCHEMA_DEPENDENCY_MISSING: Domain schema is invalid.')
    expect(text).toContain(`Try again with a fresh operation: astrale domain install ${A}`)
    // What the Kernel stated passes through as it is; the CLI adds its hint alone.
    expect(json).toMatchObject({
      error: 'SCHEMA_DEPENDENCY_MISSING',
      message: 'Domain schema is invalid.',
      status: { outcome: { kind: 'failed', error } },
      hint,
    })
  })

  test('a change the Instance superseded: its message, the operation used, a fresh one', async () => {
    const message =
      'This Instance was changed, or validated again, after this change was requested, so this one was not applied. Check what is installed. If you still want this change, send it again as a new operation.'
    const said = (text: string) => text.slice(text.indexOf('✖'))
    const before = await ended({ code: 'SCHEMA_CHANGE_SUPERSEDED', message, details: {} })
    const after = await ended({
      code: 'SCHEMA_CHANGE_SUPERSEDED',
      message,
      details: { cause: 'CHANGE_SUPERSEDED' },
    })
    expect(after.text).toBe(before.text)
    expect(said(after.text)).toBe(`✖ SCHEMA_CHANGE_SUPERSEDED: ${message}`)
    expect(after.text).toContain(
      [
        '  The install ran and was refused: nothing was installed.',
        `  execution: ${EXECUTION} (failed)`,
        `  operation: ${GENERATED} is used: this failure is its final outcome.`,
        `  Read this run: astrale execution status ${EXECUTION}`,
        `  Try again with a fresh operation: astrale domain install ${A}`,
      ].join('\n'),
    )
    expect(after.json).not.toHaveProperty('hint')
    expect(after.json).toMatchObject({ fresh: `astrale domain install ${A}`, operation: GENERATED })
  })

  test('an Instance too large: the size the change could reach beside its limits', async () => {
    const error = {
      code: 'SCHEMA_ACTIVATION_FAILED',
      message:
        'With this change, the Domains of this Instance would be too large for it to open again. Nothing was changed. Uninstall a Domain that is no longer needed, then request the change again.',
      family: 'LIMIT_EXCEEDED',
      details: {
        cause: 'INSTANCE_TOO_LARGE',
        proposedOpeningDocument: {
          entries: 28593,
          bytes: 571200,
          entryLimit: 28592,
          byteLimit: 67108864,
        },
      },
    }
    const { text, json } = await ended(error)
    expect(text).toContain(
      [
        '  entries: up to 28593 with this change; the limit is 28592',
        '  size: up to 557.8 KiB (571200 bytes) with this change; the limit is 64 MiB (67108864 bytes)',
        '  The install ran and was refused: nothing was installed.',
      ].join('\n'),
    )
    expect(text).toContain(`✖ SCHEMA_ACTIVATION_FAILED: ${error.message}`)
    // `--json` keeps the figures as the Kernel sent them, and adds nothing.
    expect(json).toMatchObject({ error: error.code, status: { state: 'failed' } })
    expect(json.status).toEqual({
      id: EXECUTION,
      state: 'failed',
      outcome: { kind: 'failed', error },
    })
    expect(json).not.toHaveProperty('hint')
  })

  /** What `--json` keeps of an install, with `opts`, the Kernel answered at once with `error`. */
  const answered = (error: Error, opts: { readonly operation?: string } = {}) =>
    refused(
      [A],
      { ...JSON_OUTPUT, ...opts },
      harness({
        served: { [A]: served(AGENCIES, A, '1') },
        install: async () => {
          throw error
        },
      }),
    )
  const backend = (status: number, details?: object) =>
    new ResponseError(
      status as never,
      'Schema backend is unavailable.',
      INVOCATION,
      details === undefined ? undefined : ({ code: 'SCHEMA_BACKEND_FAILED', details } as never),
    )

  test('refused at once on a proof, the install did not start; any other answer may have', async () => {
    expect(await answered(backend(5001, { cause: 'DEPLOYMENT_UNREACHABLE' }))).toMatchObject({
      execution: null,
      operation: GENERATED,
      fresh: `astrale domain install ${A}`,
    })
    for (const error of [
      backend(5001, { cause: 'RECORD_UNAVAILABLE' }),
      backend(5001, { cause: 'CAUSE_OF_A_LATER_KERNEL' }),
      backend(5001, {}),
      backend(5000),
      backend(5002, { cause: 'RECORD_UNAVAILABLE' }),
      transportFailure('The connection closed.', 'receive', {
        kind: 'invocation',
        delivery: 'unknown',
      }),
    ]) {
      const failure = await answered(error)
      expect(failure).toMatchObject({
        operation: GENERATED,
        resend: `astrale domain install ${A} --operation ${GENERATED}`,
      })
      expect(failure).not.toHaveProperty('fresh')
    }
  })

  test('refused at once with a cause that proves nothing, the install may have started and stays saved', async () => {
    for (const cause of ['RECORD_UNAVAILABLE', 'CAUSE_OF_A_LATER_KERNEL']) {
      const run = harness({
        served: { [A]: served(AGENCIES, A, '1') },
        install: async () => {
          throw backend(5001, { cause })
        },
      })
      const { all } = await human(async () => {
        await expect(asBinary(() => installByReference([A], {}, run.deps))).rejects.toEqual(
          new ExitError(1),
        )
      })
      expect(all).toContain(
        `Outcome unknown: the install may have started under operation ${GENERATED}.`,
      )
      expect(all).toContain(`astrale domain install ${A} --operation ${GENERATED}`)
      expect(all).not.toMatch(/Not started|This call started nothing/u)
      expect([...run.operations.held.keys()]).toEqual([GENERATED])
    }
  })

  test('the pre-check proposes nothing beside an outcome it does not know', async () => {
    const dependents = () =>
      new ResponseError(4001 as never, 'Refused.', INVOCATION, {
        code: 'SCHEMA_DEPENDENTS_INCOMPATIBLE',
        details: {},
      })
    expect(await answered(dependents())).toHaveProperty('precheck')
    const resent = dependents()
    markSentAgain(resent)
    const failure = await answered(resent)
    expect(failure).toMatchObject({ resend: expect.stringContaining('--operation') })
    expect(failure).not.toHaveProperty('precheck')
  })

  test('a position outside the request does not prove that nothing was recorded', async () => {
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      install: async () => {
        throw backend(5001, { path: '/domains/99' })
      },
    })
    const failure = await refused([A], JSON_OUTPUT, run)
    expect(failure).toMatchObject({ resend: expect.stringContaining('--operation') })
    expect(failure).not.toHaveProperty('execution')
    expect(run.operations.held.size).toBe(1)
  })

  test('under an operation the person named, a cause stated at once leaves the outcome unknown', async () => {
    const named = { operation: RETRY }
    const resend = `astrale domain install ${A} --operation ${RETRY}`
    // Whatever this send did, a request sent before under the same operation may have started.
    for (const cause of ['RECORD_UNAVAILABLE', 'DEPLOYMENT_UNREACHABLE']) {
      const failure = await answered(backend(5001, { cause }), named)
      expect(failure).toMatchObject({ operation: RETRY, resend })
      expect(failure).not.toHaveProperty('execution')
    }
    const run = harness({
      served: { [A]: served(AGENCIES, A, '1') },
      install: async () => {
        throw backend(5001, { cause: 'RECORD_UNAVAILABLE' })
      },
    })
    const { all } = await human(async () => {
      await expect(asBinary(() => installByReference([A], named, run.deps))).rejects.toBeInstanceOf(
        ExitError,
      )
    })
    expect(all).toContain(`Outcome unknown: the install may have started under operation ${RETRY}.`)
    expect(all).not.toMatch(/Not started|This call started nothing/u)
    // A refusal its code alone shows did not start, as before.
    const busy = new ResponseError(4001 as never, 'Busy.', INVOCATION, {
      code: 'SCHEMA_CHANGE_ACTIVE',
      details: {},
    })
    const refusedNamed = await answered(busy, named)
    expect(refusedNamed).toMatchObject({ operation: RETRY, resend })
    expect(refusedNamed).not.toHaveProperty('execution')
  })

  test('an issuer change refused under the consent this install sent: none covers the issuer of this Kernel', async () => {
    const refusal = new ResponseError(
      1003 as never,
      'Domain upgrade is incompatible.',
      INVOCATION,
      {
        code: 'SCHEMA_UPGRADE_INCOMPATIBLE',
        details: {
          phase: 'upgrade',
          origin: AGENCIES,
          issue: 'issuer-changed',
          installedIssuer: A1,
          replacementIssuer: A2,
          cause: 'ISSUER_CHANGED',
        } as never,
      },
    )
    /** An install of A2 planned from a listing that shows `listed` installed. */
    const run = (listed: string) =>
      harness({
        served: { [A2]: served(AGENCIES, A2, '2') },
        listing: async () => [installedFrom(served(AGENCIES, listed, '1'))],
        install: async () => {
          throw refusal
        },
      })
    const consented = run(A1)
    const sent = await refused([A2], { ...JSON_OUTPUT, allowIssuerChange: [AGENCIES] }, consented)
    expect(consented.requests[0]!.domains[0]).toHaveProperty('consent')
    expect(sent.hint).toBe(
      `Installing it changes the issuer of ${AGENCIES}, and no consent covers a change to or from the issuer of this Kernel: install ${AGENCIES} from a deployment of its installed issuer.`,
    )
    // Planned from a listing that already shows the served issuer, the install sent no consent.
    const unconsented = run(A2)
    const asked = await refused([A2], JSON_OUTPUT, unconsented)
    expect(unconsented.requests[0]!.domains[0]).not.toHaveProperty('consent')
    expect(asked.hint).toBe(
      `Installing it changes the issuer of ${AGENCIES}. Consent by installing its deployment URL with ` +
        `--allow-issuer-change=${AGENCIES} (--allow-issuer-change covers a new deployment of the same ` +
        'line), or confirm it at a terminal.',
    )
  })

  test('refused at once: by its cause, and an unknown one by what it states', async () => {
    /** What a human reads, and what `--json` keeps, of an install the Kernel refused at once. */
    async function atOnce(details: Readonly<Record<string, unknown>>) {
      const refusal = () =>
        new ResponseError(5001 as never, 'Schema backend is unavailable.', INVOCATION, {
          code: 'SCHEMA_BACKEND_FAILED',
          details: details as never,
        })
      const run = (error: ResponseError) =>
        harness({
          served: { [A]: served(AGENCIES, A, '1') },
          install: async () => {
            throw error
          },
        })
      const shown = await human(async () => {
        await expect(
          asBinary(() => installByReference([A], {}, run(refusal()).deps), {}),
        ).rejects.toBeInstanceOf(ExitError)
      })
      return { text: shown.all, json: await refused([A], JSON_OUTPUT, run(refusal())) }
    }

    const known = await atOnce({ cause: 'DEPLOYMENT_UNREACHABLE', path: '/domains/0' })
    expect(known.text).toContain(`  Domain: ${A} (domain 1 of the request)`)
    expect(known.text).toContain(
      "The deployment or its issuer did not answer, or answered with an error, or this Instance could not check the release's signature: check that the deployment is up and install again; if it persists, report it with its cause, DEPLOYMENT_UNREACHABLE.",
    )
    expect(known.json).toMatchObject({
      reason: { code: 'SCHEMA_BACKEND_FAILED', details: { cause: 'DEPLOYMENT_UNREACHABLE' } },
    })

    const concerns = [{ key: 'crm.test:core.n1', at: 'title', rule: 'SOMETHING_LATER' }]
    const unknown = await atOnce({ cause: 'SOMETHING_LATER', origin: 'crm.test', concerns })
    expect(unknown.text).toContain(
      [
        '  cause: SOMETHING_LATER',
        '  Domain: crm.test',
        '  element: crm.test:core.n1 at title (SOMETHING_LATER)',
      ].join('\n'),
    )
    expect(unknown.text).not.toContain('deployment did not answer')
    expect(unknown.json).toMatchObject({
      reason: {
        code: 'SCHEMA_BACKEND_FAILED',
        details: { cause: 'SOMETHING_LATER', origin: 'crm.test', concerns },
      },
    })
  })
})

describe('what the Kernel answers of an install it could not start or finish', () => {
  const STARTED_NOTHING =
    'This call started nothing; if you sent it before, that install or uninstall may still be running. Send it again later with the same key.'
  const refusal = (code: number, message: string, reason: string, details: object) =>
    new ResponseError(code as never, message, INVOCATION, { code: reason, details } as never)
  const deploymentDown = (entry: number) =>
    refusal(
      5001,
      `Domain ${entry + 1} of the request could not be read: check that its address is right and that it answers. ${STARTED_NOTHING}`,
      'SCHEMA_BACKEND_FAILED',
      { cause: 'DEPLOYMENT_UNREACHABLE', path: `/domains/${entry}` },
    )
  const failedRun = (code: string, message: string, details: object) => ({
    installation: {
      execution: EXECUTION,
      status: {
        id: EXECUTION,
        state: 'failed',
        detail: { phase: 'rejected' },
        outcome: { kind: 'failed', error: { code, message, details } },
      },
    } as unknown as Installation,
  })
  const thrown = (error: Error) => ({
    install: async () => {
      throw error
    },
  })

  /** What a person reads, and what `--json` keeps, of an install the Kernel answers so. */
  async function answered(
    answer: Parameters<typeof harness>[0],
    exit: number,
    opts: Parameters<typeof installByReference>[1] = {},
    references: readonly [string, ...string[]] = [A],
  ) {
    const run = () =>
      harness({
        served: { [A]: served(AGENCIES, A, '1'), [B]: served('employees.test', B, '2') },
        ...answer,
      })
    const { all } = await human(async () => {
      await expect(
        asBinary(() => installByReference(references, opts, run().deps)),
      ).rejects.toEqual(new ExitError(exit))
    })
    const machine = { ...opts, ...JSON_OUTPUT }
    return { text: all, json: await refused(references, machine, run()) }
  }

  test('a move refused for the authority the Domain keeps shows the sentence and the link as they are', async () => {
    const message = 'Domain installation requirements are not satisfied.'
    const denials = [
      {
        kind: 'create',
        edges: [
          {
            class: 'kernel.astrale.ai:class.extends_with',
            target: 'kernel.astrale.ai:core.identity.registrar',
          },
        ],
      },
    ]
    for (const cause of [{ cause: 'REQUIREMENTS_UNSATISFIED' }, {}]) {
      const details = { ...cause, denials }
      const run = failedRun('SCHEMA_REQUIREMENTS_UNSATISFIED', message, details)
      const { text, json } = await answered(run, 2)
      expect(text).toContain(`✖ SCHEMA_REQUIREMENTS_UNSATISFIED: ${message}`)
      expect(text).toContain(
        'denied: create kernel.astrale.ai:class.extends_with toward kernel.astrale.ai:core.identity.registrar',
      )
      expect(json).toMatchObject({ message, status: { outcome: { error: { details } } } })
    }
  })

  test('a maintenance install whose deployment does not answer ran and failed: it names the address', async () => {
    const message =
      'Domain 1 of the request could not be read. Nothing was applied. Check that its address is right and that it answers, then send a new request.'
    const run = failedRun('SCHEMA_BACKEND_FAILED', message, {
      cause: 'DEPLOYMENT_UNREACHABLE',
      path: '/domains/0',
    })
    const { text } = await answered(run, 2, { mode: 'maintenance' })
    expect(text).toContain(`✖ SCHEMA_BACKEND_FAILED: ${message}`)
    expect(text).toContain(`  Domain: ${A} (domain 1 of the request)`)
    expect(text).toContain(`execution: ${EXECUTION} (failed; rejected)`)
    expect(text).toContain(
      `Try again with a fresh operation: astrale domain install ${A} --mode maintenance`,
    )
    expect(text).not.toMatch(/Not started|Outcome unknown/u)
  })

  test('a release that is not valid names the address it was read from', async () => {
    const run = failedRun('SCHEMA_ARTIFACT_INVALID', 'Domain schema is invalid.', {
      phase: 'release',
      cause: 'RESPONSE_INVALID',
      path: '/domains/1',
    })
    const { text } = await answered(run, 2, {}, [A, B])
    expect(text).toContain('✖ SCHEMA_ARTIFACT_INVALID: Domain schema is invalid.')
    expect(text).toContain(`  Domain: ${B} (domain 2 of the request)`)
  })

  test('the recorded end of an operation counts the Domains as its first request did', async () => {
    const run = failedRun('SCHEMA_ARTIFACT_INVALID', 'Domain schema is invalid.', {
      phase: 'release',
      cause: 'RESPONSE_INVALID',
      path: '/domains/1',
    })
    const named = { operation: RETRY }
    // The Kernel compares the Domains whatever their order, so another order may be recorded.
    for (const replayed of [{ replayed: true }, {}]) {
      const { text } = await answered({ ...run, ...replayed }, 2, named, [A, B])
      expect(text).toContain('  Domain: /domains/1 in the request')
      expect(text).not.toContain('of the request)')
    }
    const first = await answered({ ...run, replayed: false }, 2, named, [A, B])
    expect(first.text).toContain(`  Domain: ${B} (domain 2 of the request)`)
  })

  test('a call that started nothing did not start, whatever did not answer', async () => {
    const storage = refusal(
      5001,
      `The Kernel's storage did not answer. ${STARTED_NOTHING}`,
      'SCHEMA_BACKEND_FAILED',
      { path: '/domains/0' },
    )
    for (const error of [deploymentDown(0), storage]) {
      const { text, json } = await answered(thrown(error), 1)
      expect(text).toContain(
        `Not started: the Kernel refused this install before creating an Execution, so operation ${GENERATED} was not used.`,
      )
      expect(text).not.toContain('Outcome unknown')
      expect(json).toMatchObject({ execution: null, fresh: `astrale domain install ${A}` })
    }
  })

  test('under an operation the person named, only a call sent before may have started it', async () => {
    const { text, json } = await answered(thrown(deploymentDown(0)), 1, { operation: RETRY })
    expect(text).toContain(
      `Outcome unknown: the install may have started under operation ${RETRY}. This call started nothing; one sent before it may have.`,
    )
    expect(json).toMatchObject({
      resend: `astrale domain install ${A} --operation ${RETRY}`,
    })
    expect(json).not.toHaveProperty('execution')
    // An answer that does not say what this call did claims nothing of it.
    const silent = new ResponseError(5000 as never, 'Internal application error.', INVOCATION)
    const unknown = await answered(thrown(silent), 1, { operation: RETRY })
    expect(unknown.text).toContain('Outcome unknown: the install may have started')
    expect(unknown.text).not.toContain('This call started nothing')
  })

  /** @evidence TEST-CLI-CONNECTION-UNKNOWN-OUTCOME-FOLLOWS-EXECUTION */
  test('an unknown outcome that names its Execution says how to follow it', async () => {
    const message = 'Function outcome is unknown; do not retry automatically.'
    const unknown = (details: object) => refusal(5002, message, 'FUNCTION_OUTCOME_UNKNOWN', details)
    const target = { instance: 'staging' }
    const resend = `astrale domain install ${A} -i staging --operation ${GENERATED}`
    const { text, json } = await answered(thrown(unknown({ execution: EXECUTION })), 1, target)
    expect(text).toContain(
      [
        `  Outcome unknown: the Kernel recorded this install as ${EXECUTION}, and its run may have started.`,
        `  operation: ${GENERATED}`,
        `  Wait for it: astrale execution result ${EXECUTION} --wait -i staging`,
        `  Read this run: astrale execution status ${EXECUTION} -i staging`,
      ].join('\n'),
    )
    expect(json).toMatchObject({
      execution: EXECUTION,
      observe: `astrale execution status ${EXECUTION} -i staging`,
      follow: `astrale execution result ${EXECUTION} --wait -i staging`,
      resend,
    })
    expect(json).not.toHaveProperty('fresh')
    // An answer that names none, or nothing that is an Execution id, keeps the operation alone.
    for (const details of [{}, { execution: 7 }, { execution: '' }]) {
      const plain = await answered(thrown(unknown(details)), 1, target)
      expect(plain.text).toContain(
        `Outcome unknown: the install may have started under operation ${GENERATED}.`,
      )
      expect(plain.json).toMatchObject({ resend })
      expect(plain.json).not.toHaveProperty('execution')
    }
  })
})
