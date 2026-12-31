import { ResponseError, SessionError } from '@astrale-os/sdk/client'
import { invocation } from '@astrale-os/sdk/invocation'
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'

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
  provisionInstance(
    'demo.on.astrale.cloud',
    { creds: 'admin-credential', ci: true, ...opts },
    run.dependencies,
  )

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

  test('replays one operation where it resolved, through server failures, until ready', async () => {
    const chosen: unknown[] = []
    const answers = [
      // A slow Admin answers so just before the request would time out.
      () => {
        throw refusal(5002)
      },
      () => {
        throw refusal(5000)
      },
      () => pending,
      () => ready,
    ]
    const run = journey({
      createOwnedInstance: mock(async (opts, _slug, operationId, selected) => {
        chosen.push([opts.organization, opts.on])
        expect(operationId).toBe(OPERATION)
        selected?.({ organization: '@org', on: '@shared' })
        return answers.shift()!()
      }),
    })

    const result = await provision({}, run)

    expect(result.created).toEqual(ready)
    const place = ['@org', '@shared']
    expect(chosen).toEqual([[undefined, undefined], place, place, place])
    expect(run.dependencies.sleep).toHaveBeenCalledTimes(3)
  })

  test('waits longer between the repeats of a failing creation, and never past its own time', async () => {
    const timeout = new SessionError('Timed out.', { failure: 'timeout' })
    for (const failure of [refusal(5002), refusal(5000), timeout]) {
      let now = 0
      const pauses: number[] = []
      const run = journey({
        now: () => now,
        sleep: async (ms) => {
          pauses.push(ms)
          now += ms
        },
        createOwnedInstance: mock(async (_opts, _slug, operation, _selected, sending) => {
          expect(operation).toBe(OPERATION)
          sending?.()
          throw failure
        }),
      })
      await expect(provision({}, run)).rejects.toMatchObject({ failure })
      expect(pauses.slice(0, 6)).toEqual([1_000, 2_000, 4_000, 8_000, 15_000, 15_000])
      expect(Math.max(...pauses)).toBe(15_000)
      expect(now).toBeLessThan(10 * 60_000)
      expect(run.dependencies.createOwnedInstance).toHaveBeenCalledTimes(43)
    }
  })

  test('an answer of Admin between two failures starts the pauses again', async () => {
    const fail = () => {
      throw refusal(5002)
    }
    const answers = [fail, fail, () => pending, fail, () => ready]
    const pauses: number[] = []
    const run = journey({
      createOwnedInstance: mock(async () => answers.shift()!()),
      sleep: async (ms) => void pauses.push(ms),
    })
    await provision({}, run)
    expect(pauses).toEqual([1_000, 2_000, 1_000, 1_000])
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
    { opts = {}, before, kernel }: { opts?: object; before?: () => void; kernel?: WireAnswer } = {},
  ) {
    const wire = routedDomain({
      domain: (send) => answers[send - 1]!,
      ...(kernel === undefined ? {} : { kernel: () => kernel }),
    })
    let now = 0
    let attempts = 0
    const run = journey({
      now: () => now,
      sleep: async () => {},
      createOwnedInstance: mock(async (_opts, _slug, _operation, selected, sending) => {
        selected?.({ organization: '@org', on: '@shared' })
        before?.()
        sending?.()
        attempts += 1
        if (attempts > answers.length + 1) throw new Error('A creation is sent again without end.')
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
    return { text: all, json: JSON.parse(written.join('')), sends: wire.sends.domain, attempts }
  }
  const resend = `astrale instance create demo.on.astrale.cloud --operation ${OPERATION} --admin eu --organization @org --on @shared --creds '<credential>'`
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

  test('a creation the Kernel declared undispatched started nothing; else it may have', async () => {
    for (const declared of [true, undefined] as const) {
      const kernel = refusedForNow('SERVER_DRAINING', declared, 10_000)
      const { text, attempts } = await failedCreate([], { kernel })
      expect(attempts).toBe(1)
      expect(text).toContain('Retry later.')
      expect(text.includes('Outcome unknown')).toBe(declared === undefined)
    }
  })

  test('a refusal Admin passed on is not sent again, whatever time is left', async () => {
    const { sends, text } = await failedCreate([
      refusedForNow('SERVER_DRAINING'),
      { value: 'a second send' },
    ])
    expect(sends).toBe(1)
    expect(text).toContain('Outcome unknown')
  })

  test('the printed command keeps the Admin target and the identity of the creation', async () => {
    const { json } = await failedCreate([internal], {
      opts: {
        adminUrl: 'https://admin.example/api',
        domainIssuer: 'https://domain.example',
        as: 'ada',
      },
    })
    expect(json.resend).toBe(
      `astrale instance create demo.on.astrale.cloud --operation ${OPERATION} --admin-url https://admin.example/api --domain-issuer https://domain.example --organization @org --on @shared --as ada --creds '<credential>'`,
    )
  })

  /** What an interrupt says while the step `at` of a creation runs, to a person and in --json. */
  async function interruptedAt(at: 'read' | 'create' | 'again' | 'pending' | 'activate') {
    const never = new Promise<never>(() => {})
    const said = async (machine: boolean) => {
      const exit = spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const written: string[] = []
      const write = process.stderr.write
      process.stderr.write = ((chunk: string) => written.push(chunk) > 0) as typeof write
      const before = process.listeners('SIGINT')
      try {
        let reached = () => {}
        const there = new Promise<void>((resolve) => (reached = resolve))
        const stop = () => {
          reached()
          return never
        }
        const run = journey({
          createOwnedInstance: mock(async (_opts, _slug, _operation, selected, sending) => {
            selected?.({ organization: '@org', on: '@shared' })
            if (at === 'read') return stop()
            sending?.()
            if (at === 'again') throw refusal(5000)
            return at === 'create' ? stop() : at === 'pending' ? pending : ready
          }),
          ...(at === 'pending' || at === 'again' ? { sleep: mock(stop) } : {}),
          ...(at === 'activate' ? { activateInstance: stop } : {}),
        })
        const { all } = await human(async () => {
          void provision(machine ? { json: true } : { ci: false }, run)
          await there
          for (const listener of process.listeners('SIGINT'))
            if (!before.includes(listener)) (listener as () => void)()
        })
        expect(exit.mock.calls).toEqual([[130]])
        return machine ? JSON.parse(written.join('')) : all
      } finally {
        for (const listener of process.listeners('SIGINT'))
          if (!before.includes(listener)) process.off('SIGINT', listener)
        process.stderr.write = write
        exit.mockRestore()
      }
    }
    return { text: (await said(false)) as string, json: await said(true) }
  }

  test('an interrupt after the creation was sent names its operation and the command that repeats it', async () => {
    const command = `astrale instance create demo.on.astrale.cloud --operation ${OPERATION} --organization @org --on @shared --creds '<credential>'`
    const sent = await interruptedAt('create')
    expect(sent.text).toContain('Interrupted before Admin answered the creation.')
    expect(sent.text).toContain(
      `Outcome unknown: the creation may have started under operation ${OPERATION}.`,
    )
    expect(sent.text).toContain(`Get its outcome, or start it once if it never did: ${command}`)
    expect(sent.json).toEqual({
      error: 'INTERRUPTED',
      message: 'Interrupted before Admin answered the creation.',
      operation: OPERATION,
      resend: command,
    })
    // While it waits to send again a creation its first send may have started.
    expect(await interruptedAt('again')).toEqual(sent)
    for (const at of ['pending', 'activate'] as const) {
      const { text, json } = await interruptedAt(at)
      expect(text).toContain(
        'Interrupted: Admin accepted the creation, and stopping here does not cancel it.',
      )
      expect(text).toContain(`Continue it: ${command}`)
      expect(json).toMatchObject({ error: 'INTERRUPTED', operation: OPERATION, resend: command })
    }
    const unsent = await interruptedAt('read')
    expect(unsent.text).toContain('Interrupted before the creation was sent.')
    expect(unsent.json).toEqual({
      error: 'INTERRUPTED',
      message: 'Interrupted before the creation was sent.',
    })
  })

  test('a creation that started nothing names no operation to repeat', async () => {
    const readFailed = () => {
      throw refusal(5001)
    }
    for (const [answers, before] of [
      [[refusedForNow('SERVER_DRAINING', true, 10_000)], undefined],
      [[denied], undefined],
      [[denied], readFailed],
    ] as const) {
      const { text, json } = await failedCreate(answers, before === undefined ? {} : { before })
      expect(text).not.toContain('Outcome unknown')
      expect(json).not.toHaveProperty('operation')
    }
  })

  test('refuses two answers to where the instance is created, before contacting Admin', async () => {
    const run = journey()
    await expect(provision({ fleet: '@shared', on: '@eu-1' }, run)).rejects.toMatchObject({
      code: 'INVALID_FLAG',
    })
    expect(run.dependencies.createOwnedInstance).not.toHaveBeenCalled()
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
      hint: `A Fleet administrator provisions a Host first: astrale call "@astrale-fleet::admin.astrale.ai:class.Fleet.method.provisionHost" --admin -d '{"operationId":"<new-id>","id":"<host-id>","provider":{"kind":"scaleway"}}'. Then rerun \`astrale instance create demo.on.astrale.cloud --fleet '@astrale-fleet'\` without --operation.`,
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

  test('says what to do when the subscription opens no place for the instance', async () => {
    for (const [reason, message] of [
      ['no-subscription', 'has no subscription in force'],
      ['not-granted', 'does not open this place'],
    ] as const) {
      const run = journey({
        createOwnedInstance: mock(async () => {
          throw refusal(4001, { code: 'ORGANIZATION_PLACE_NOT_GRANTED', details: { reason } })
        }),
      })
      await expect(provision({}, run)).rejects.toMatchObject({
        message: expect.stringContaining(message),
        hint: expect.stringContaining('--fleet'),
      })
      expect(run.dependencies.createOwnedInstance).toHaveBeenCalledTimes(1)
    }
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
        "rerun `astrale instance create demo.on.astrale.cloud --fleet '@shared' --organization '@<organization-id>'`",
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
