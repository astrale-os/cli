import { ResponseError } from '@astrale-os/sdk/client'
import { invocation } from '@astrale-os/sdk/invocation'
import { afterEach, describe, expect, mock, test } from 'bun:test'

import type { IdentityStore } from '../../identity/index'

import {
  refusedForNow,
  routedDomain,
  type WireAnswer,
} from '../../__tests__/fixtures/routed-domain'
import { human } from '../../commands/__tests__/fixtures/process'
import { createPathCall } from '../../connection'
import { formatKernelError } from '../../connection/errors'
import { AstraleError, AuthError } from '../../errors'
import { provisionInstance, selectInstanceCreateIdentity } from '../instance/provision'

const originalError = console.error
afterEach(() => {
  console.error = originalError
})

const OPERATION = 'cli.instance.create.fixed'
const ready = {
  id: '@created-instance',
  slug: 'demo',
  operationId: OPERATION,
  url: 'https://demo.example.test/api',
  state: 'ready' as const,
  organizationId: 'org_demo',
}
const pending = { ...ready, url: '', state: 'provisioning' as const, phase: 'reserve-tenant' }

const refusal = (code: number, reason?: { code: string; details: Record<string, string> }) =>
  new ResponseError(
    code as never,
    'Admin refused.',
    invocation.acceptInvocationId({ source: 'https://admin.example/api', id: 'request-1' }),
    reason,
  )

/** A provisioning journey whose every step succeeds unless a test replaces it. */
function journey(overrides: Partial<Parameters<typeof provisionInstance>[2]> = {}) {
  const events: string[] = []
  const dependencies = {
    createOwnedInstance: mock(async () => ready),
    operationId: mock(() => OPERATION),
    now: () => 0,
    sleep: mock(async () => {}),
    activateInstance: async () => {
      events.push('activate')
      return { status: 'completed' as const, user: 'owner' }
    },
    bookmarkCreatedInstance: mock(async () => {
      events.push('bookmark')
      return { name: 'demo', entry: { url: ready.url } }
    }),
    importInstanceRootIdentity: mock(async () => {
      events.push('root')
      return { name: 'demo-root' } as never
    }),
    ...overrides,
  }
  return { events, dependencies }
}

const provision = (opts: Partial<Parameters<typeof provisionInstance>[1]>, run = journey()) =>
  provisionInstance('demo', { creds: 'admin-credential', ci: true, ...opts }, run.dependencies)

describe('instance creation journey', () => {
  test('activates the owner, then bookmarks, then imports the root; a root failure is not fatal', async () => {
    const run = journey()
    const result = await provision({}, run)
    expect(run.events).toEqual(['activate', 'bookmark', 'root'])
    expect(result.access).toEqual({ status: 'completed', user: 'owner' })
    expect(run.dependencies.bookmarkCreatedInstance).toHaveBeenCalledWith({
      slug: 'demo',
      url: ready.url,
      organizationId: ready.organizationId,
    })
    expect(run.dependencies.importInstanceRootIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ creds: 'admin-credential', timeout: '120000' }),
      ready.id,
      { bookmark: false, replace: 'same-issuer' },
    )

    const warnings: string[] = []
    console.error = (...values: unknown[]) => void warnings.push(values.map(String).join(' '))
    const failure = new Error('retained material temporarily unavailable')
    const failing = journey({
      importInstanceRootIdentity: async () => {
        throw failure
      },
    })
    const recovered = await provision({}, failing)
    expect(recovered.created).toBe(ready)
    expect(recovered.rootIdentityError).toBe(failure)
    expect(warnings.join('\n')).toContain('astrale instance root import demo')
  })

  test('an owner activation still unavailable after its retries leaves access pending, with the rerun warning', async () => {
    const warnings: string[] = []
    console.error = (...values: unknown[]) => void warnings.push(values.map(String).join(' '))
    const run = journey({
      activateInstance: async () => {
        throw new AstraleError(
          'OWNER_ACTIVATION_UNAVAILABLE',
          'Admin could not confirm this owner activation.',
        )
      },
    })

    const result = await provision({}, run)

    expect(result.created).toBe(ready)
    expect(result.access).toEqual({ status: 'pending', code: 'OWNER_ACTIVATION_UNAVAILABLE' })
    expect(run.dependencies.bookmarkCreatedInstance).not.toHaveBeenCalled()
    expect(warnings.join('\n')).toContain(
      'exists, but human access is pending. Rerun your original instance create command',
    )
  })

  test('replays one operation in the Fleet it resolved, through server failures, until ready', async () => {
    const fleets: Array<string | undefined> = []
    const answers = [
      () => {
        throw refusal(5000)
      },
      () => pending,
      () => ready,
    ]
    const run = journey({
      createOwnedInstance: mock(async (opts, _slug, operationId, selected) => {
        fleets.push(opts.fleet)
        expect(operationId).toBe(OPERATION)
        selected?.('@shared')
        return answers.shift()!()
      }),
    })

    const result = await provision({}, run)

    expect(result.created).toEqual(ready)
    expect(fleets).toEqual([undefined, '@shared', '@shared'])
    expect(run.dependencies.sleep).toHaveBeenCalledTimes(2)
  })

  test('reuses an explicit operation and refuses a malformed one before contacting Admin', async () => {
    const create = mock(async () => ready)
    const run = journey({ createOwnedInstance: create })
    await provision({ operation: 'lab:instance.create.recovery-01' }, run)
    expect(run.dependencies.operationId).not.toHaveBeenCalled()
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      'demo',
      'lab:instance.create.recovery-01',
      expect.any(Function),
      expect.any(Function),
    )

    for (const operation of ['contains spaces', '-leading', `a${'b'.repeat(256)}`]) {
      const refused = journey()
      await expect(provision({ operation }, refused)).rejects.toMatchObject({
        code: 'INVALID_INPUT',
      })
      expect(refused.dependencies.createOwnedInstance).not.toHaveBeenCalled()
    }
  })

  /** A creation whose every send reaches `answers` over a real Session, as a person and --json read it. */
  async function failedCreate(
    answers: readonly WireAnswer[],
    { opts = {}, before }: { opts?: object; before?: () => void } = {},
  ) {
    const wire = routedDomain({ timeoutMs: 100, domain: (send) => answers[send - 1]! })
    let now = 0
    const run = journey({
      now: () => now,
      sleep: async () => {},
      createOwnedInstance: mock(async (_opts, _slug, _operation, selected, sending) => {
        selected?.('@shared')
        before?.()
        sending?.()
        if (wire.sends.domain === answers.length - 1) now = Number.MAX_SAFE_INTEGER
        return (await wire.session.call(
          createPathCall('/:admin.example:function.create', {}),
        )) as never
      }),
    })
    const error = await provision(opts, run).catch((thrown: unknown) => thrown)
    wire.session.close()
    const { all } = await human(() => formatKernelError(error, false))
    const written: string[] = []
    const write = process.stderr.write
    process.stderr.write = ((chunk: string) => written.push(chunk) > 0) as typeof write
    try {
      await formatKernelError(error, true)
    } finally {
      process.stderr.write = write
    }
    return { text: all, json: JSON.parse(written.join('')), sends: wire.sends.domain }
  }
  const resend = `astrale instance create demo --operation ${OPERATION} --admin eu --fleet @shared --organization @org --creds '<credential>'`
  const denied = { error: { code: 2004, message: 'Access denied.' } }
  const internal = { error: { code: 5000, message: 'Internal error.' } }

  /** @evidence TEST-CLI-INSTANCE-CREATE-KEEPS-ITS-OPERATION */
  test('a creation that may have started names its operation and the command that repeats it', async () => {
    const opts = { admin: 'eu', organization: '@org' }
    for (const answers of [
      // A refusal Admin passed on: it is never sent again by itself.
      [refusedForNow('SERVER_DRAINING')],
      [internal],
      // The last answer is definite, the send before it was not.
      [internal, denied],
    ]) {
      const { text, json, sends } = await failedCreate(answers, { opts })
      expect(sends).toBe(answers.length)
      expect(text).toContain(
        `Outcome unknown: the creation may have started under operation ${OPERATION}.`,
      )
      expect(text).toContain(`Get its outcome, or start it once if it never did: ${resend}`)
      expect(json).toMatchObject({ operation: OPERATION, resend })
    }
  })

  test('a creation that started nothing names no operation to repeat', async () => {
    const readFailed = () => {
      throw refusal(5002)
    }
    for (const [answers, before] of [
      [[refusedForNow('SERVER_DRAINING', true, 1_000)], undefined],
      [[denied], undefined],
      [[denied], readFailed],
    ] as const) {
      const { text, json } = await failedCreate(answers, before === undefined ? {} : { before })
      expect(text).not.toContain('Outcome unknown')
      expect(json).not.toHaveProperty('operation')
    }
  })

  test('stops at a declared refusal of the failed operation and points at a new one', async () => {
    const capacity = journey({
      createOwnedInstance: mock(async () => {
        throw refusal(4001, {
          code: 'INSTANCE_CAPACITY_UNAVAILABLE',
          details: { fleet: '@astrale-fleet' },
        })
      }),
    })
    await expect(provision({ fleet: '@astrale-fleet' }, capacity)).rejects.toMatchObject({
      code: 'INSTANCE_CAPACITY_UNAVAILABLE',
      hint: `A Fleet administrator provisions a Host first: astrale call "@astrale-fleet::admin.astrale.ai:class.Fleet.method.provisionHost" --admin -d '{"operationId":"<new-id>","id":"<host-id>","provider":{"kind":"scaleway"}}'. Then rerun \`astrale instance create demo --fleet '@astrale-fleet'\` without --operation.`,
    })
    expect(capacity.dependencies.createOwnedInstance).toHaveBeenCalledTimes(1)
    expect(capacity.dependencies.sleep).not.toHaveBeenCalled()

    const conflict = journey({
      createOwnedInstance: mock(async () => {
        throw refusal(4001, {
          code: 'OPERATION_CONFLICT',
          details: { reason: 'Instance route publication was refused.' },
        })
      }),
    })
    await expect(provision({ operation: 'lab.failed' }, conflict)).rejects.toMatchObject({
      code: 'OPERATION_CONFLICT',
      message:
        'Creation operation lab.failed cannot continue: Instance route publication was refused.',
    })
  })

  test('names the Organization to choose when Admin cannot tell which one the Instance is for', async () => {
    const refused = (reason: string) =>
      journey({
        createOwnedInstance: mock(async () => {
          throw refusal(4001, { code: 'INSTANCE_ORGANIZATION_REQUIRED', details: { reason } })
        }),
      })
    const several = refused('not-named')
    await expect(provision({ fleet: '@shared' }, several)).rejects.toMatchObject({
      code: 'INSTANCE_ORGANIZATION_REQUIRED',
      hint: expect.stringContaining(
        "rerun `astrale instance create demo --fleet '@shared' --organization '@<organization-id>'`",
      ),
    })
    expect(several.dependencies.createOwnedInstance).toHaveBeenCalledTimes(1)
    await expect(
      provision({ organization: '@other' }, refused('not-administered')),
    ).rejects.toMatchObject({ message: expect.stringContaining('do not administer') })
    await expect(
      provision({ organization: '@ended' }, refused('subscription-ended')),
    ).rejects.toMatchObject({ message: expect.stringContaining('has ended') })
  })

  test('returns a still-provisioning receipt without bookmarking when the window ends', async () => {
    let now = 0
    const run = journey({
      createOwnedInstance: mock(async () => pending),
      now: () => (now += 10 * 60_000),
    })
    expect(await provision({}, run)).toEqual({ created: pending, slug: 'demo' })
    expect(run.events).toEqual([])
  })

  test('creates only as a WorkOS identity, the selected one or the default', () => {
    const identity = (source: 'key' | 'idp') => ({
      subject: source,
      createdAt: '2026-06-08T00:00:00.000Z',
      source,
    })
    const store: IdentityStore = {
      default: 'local',
      identities: { local: identity('key'), workos: identity('idp') },
    }
    expect(() => selectInstanceCreateIdentity(store)).toThrow(AuthError)
    expect(selectInstanceCreateIdentity(store, { as: 'workos' })).toBe('workos')
  })
})
