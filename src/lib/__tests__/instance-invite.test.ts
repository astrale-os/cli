import { issuer } from '@astrale-os/sdk/auth'
import { ResponseError } from '@astrale-os/sdk/client'
import { NodeId } from '@astrale-os/sdk/graph/node'
import { describe, expect, test } from 'bun:test'

import type { ConnectionContext, withClientSession } from '../../connection'

import { refusedForNow, routedDomain } from '../../__tests__/fixtures/routed-domain'
import { human } from '../../commands/__tests__/fixtures/process'
import { formatKernelError } from '../../connection/errors'
import { AstraleError } from '../../errors'
import {
  inviteThroughShell,
  inviteToInstance,
  parseExpiresInDays,
  probeShellInvitation,
  SHELL_INVITATION_SEND,
  shellInvitationSupport,
  ShellCannotInvite,
  SHELL_USER_CREATE,
} from '../instance/invite'

const USER = '@019a0000-0000-7000-8000-000000000001'
const MEMBER = NodeId('019a0000-0000-7000-8000-0000000000aa')
const ADMIN = NodeId('019a0000-0000-7000-8000-0000000000bb')
const EXECUTION = NodeId('019a0000-0000-7000-8000-0000000000ee')
const KERNEL = issuer.accept('https://demo.eu.astrale.ai/api')
const INVOCATION = { source: KERNEL, id: 'invite' } as ConstructorParameters<
  typeof ResponseError
>[2]

interface Fixture {
  /** The Shell has no workspace profile Roles (before shell#444). */
  readonly noProfiles?: boolean
  readonly created?: unknown
  readonly held?: readonly NodeId[]
  readonly sent?: unknown
  /** The installed Shell Schema Bundle the caller reads, or the failure of that read. */
  readonly bundle?: unknown
  readonly bundleFailure?: unknown
  readonly refuse?: {
    readonly step: 'create' | 'grant' | 'send'
    readonly code: number
    readonly data?: ConstructorParameters<typeof ResponseError>[3]
  }
}

function fixture(input: Fixture = {}) {
  const calls: { target: string; input: unknown }[] = []
  const mutations: unknown[] = []
  const queries: unknown[] = []
  const refuse = (step: 'create' | 'grant' | 'send') => {
    if (input.refuse?.step === step) {
      throw new ResponseError(
        input.refuse.code as ConstructorParameters<typeof ResponseError>[0],
        'Refused by the Kernel.',
        INVOCATION,
        input.refuse.data,
      )
    }
  }
  const shell = {
    target: { url: 'https://demo.eu.astrale.ai', kernelIssuer: KERNEL, slug: 'demo' },
    credentialPrincipal: () => 'domain' as const,
    session: {
      async call(request: { target: { raw: string }; input: unknown }) {
        calls.push({ target: request.target.raw, input: request.input })
        refuse('create')
        return input.created ?? { user: USER, created: true }
      },
      async dispatch(request: { target: { raw: string }; input: unknown }) {
        calls.push({ target: request.target.raw, input: request.input })
        refuse('send')
        return input.sent ?? { kind: 'execution', execution: EXECUTION }
      },
    },
  } as unknown as Pick<ConnectionContext, 'session' | 'target' | 'credentialPrincipal'>
  const bundleReads: string[] = []
  const caller = {
    session: {
      schema: {
        async bundle(origin: string) {
          bundleReads.push(origin)
          if (input.bundleFailure !== undefined) throw input.bundleFailure
          return { domain: {}, bundle: input.bundle ?? shellBundle() }
        },
      },
    },
    graph: {
      async get(target: { readonly name: string }) {
        if (input.noProfiles) return null
        return target.name === 'workspace.admin' ? { id: ADMIN } : { id: MEMBER }
      },
      async query(document: { exists: { where: { node: { ids: NodeId[] } } } }) {
        queries.push(document)
        const { ids } = document.exists.where.node
        return { exists: (input.held ?? []).some((id) => ids.includes(id)) }
      },
      async mutate(mutation: unknown) {
        refuse('grant')
        mutations.push(mutation)
        return { createdNodes: {} }
      },
    },
  } as unknown as Pick<ConnectionContext, 'graph' | 'session'>
  return { shell, caller, calls, mutations, queries, bundleReads }
}

/** A Shell Schema Bundle declaring the invitation callables with the given inputs. */
function shellBundle(
  methods: {
    readonly create?: unknown
    readonly send?: unknown
  } = {
    create: { email: {}, name: {}, operationId: {} },
    send: { user: {}, expiresInDays: {} },
  },
): unknown {
  const method = (properties: unknown) =>
    properties === undefined
      ? undefined
      : { input: { type: 'object', properties }, output: { mode: 'value', schema: {} } }
  const create = method(methods.create)
  const send = method(methods.send)
  return {
    format: 'astrale.domain.bundle',
    version: 1,
    root: {
      origin: 'shell.astrale.ai',
      functions: {},
      classes: {
        User: { methods: create === undefined ? {} : { create } },
        ...(send === undefined ? {} : { Invitation: { methods: { send } } }),
      },
    },
  }
}

describe('--expires-in-days', () => {
  test('reads a whole number of days from 1 to 30', () => {
    expect(parseExpiresInDays(undefined)).toBeUndefined()
    expect(parseExpiresInDays('1')).toBe(1)
    expect(parseExpiresInDays('30')).toBe(30)
  })

  test.each(['0', '31', '07', '1.5', '-3', 'seven', ''])('refuses %p', (raw) => {
    expect(() => parseExpiresInDays(raw)).toThrow(AstraleError)
  })
})

describe('instance invite through the Instance Shell', () => {
  test('creates the account, grants member and starts Invitation.send', async () => {
    const { shell, caller, calls, mutations } = fixture()
    const invitation = await inviteThroughShell(shell, caller, {
      email: 'person@example.com',
      profile: 'member',
    })
    expect(calls).toEqual([
      {
        target: SHELL_USER_CREATE.raw,
        input: { email: 'person@example.com', name: 'person@example.com' },
      },
      { target: SHELL_INVITATION_SEND.raw, input: { user: USER } },
    ])
    expect(String(SHELL_INVITATION_SEND.raw)).toBe('/:shell.astrale.ai:class.Invitation:send')
    expect(String(SHELL_USER_CREATE.raw)).toBe('/:shell.astrale.ai:class.User:create')
    expect(mutations).toEqual([
      {
        operations: [
          expect.objectContaining({
            op: 'edge.create',
            class: 'kernel.astrale.ai:class.extends_with',
            target: MEMBER,
            props: {},
          }),
        ],
      },
    ])
    expect(invitation).toMatchObject({
      instance: 'demo',
      email: 'person@example.com',
      user: USER,
      created: true,
      profile: 'member',
      granted: true,
      status: 'pending',
      execution: {
        kind: 'astrale.execution',
        id: EXECUTION,
        kernel: KERNEL,
        origin: 'shell.astrale.ai',
        principal: 'domain',
      },
    })
  })

  test('keeps a profile the account already holds and grants admin on request', async () => {
    const held = fixture({ held: [MEMBER], created: { user: USER, created: false } })
    await expect(
      inviteThroughShell(held.shell, held.caller, { email: 'a@example.com', profile: 'member' }),
    ).resolves.toMatchObject({ granted: false, created: false })
    expect(held.mutations).toEqual([])
    // One question about the one Role, however many the account holds.
    expect(held.queries).toEqual([
      {
        query: 'astrale.query/7',
        exists: {
          nodes: [{ path: USER }],
          where: {
            op: 'exists',
            via: ['kernel.astrale.ai:class.extends_with'],
            direction: 'outgoing',
            node: { op: 'id', ids: [MEMBER] },
          },
        },
      },
    ])

    const admin = fixture({ held: [MEMBER] })
    await inviteThroughShell(admin.shell, admin.caller, {
      email: 'a@example.com',
      profile: 'admin',
      name: 'Ada Lovelace',
    })
    expect(admin.calls[0]?.input).toEqual({ email: 'a@example.com', name: 'Ada Lovelace' })
    expect(admin.mutations).toEqual([{ operations: [expect.objectContaining({ target: ADMIN })] }])
  })

  test('reports an invitation Admin accepted at once without an Execution', async () => {
    const { shell, caller } = fixture({ sent: { kind: 'value', value: { status: 'accepted' } } })
    const invitation = await inviteThroughShell(shell, caller, {
      email: 'member@example.com',
      profile: 'member',
    })
    expect(invitation.status).toBe('accepted')
    expect(invitation.execution).toBeUndefined()
  })

  test.each(['create', 'grant', 'send'] as const)(
    'turns an access denial at %s into who to ask',
    async (step) => {
      const { shell, caller } = fixture({ refuse: { step, code: 2004 } })
      const failure = await inviteThroughShell(shell, caller, {
        email: 'person@example.com',
        profile: 'member',
      }).catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(AstraleError)
      expect((failure as AstraleError).code).toBe('INVITATION_NOT_ALLOWED')
      expect((failure as AstraleError).message).toContain('allowed to invite in this Instance')
      expect((failure as AstraleError).hint).toContain('creator')
    },
  )

  test('a refused credential: no account in the Instance, or a sign-in to renew', async () => {
    const { shell, caller } = fixture({ refuse: { step: 'create', code: 2002 } })
    await expect(
      inviteThroughShell(shell, caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toMatchObject({
      code: 'INSTANCE_ACCOUNT_MISSING',
      hint: expect.stringMatching(/ask an administrator for an invitation.*astrale auth login/u),
    })
  })

  test('passes any other Kernel failure through', async () => {
    const { shell, caller } = fixture({ refuse: { step: 'send', code: 5000 } })
    await expect(
      inviteThroughShell(shell, caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toBeInstanceOf(ResponseError)
  })

  test('sends expiresInDays only when it is given', async () => {
    const given = fixture()
    const invitation = await inviteThroughShell(given.shell, given.caller, {
      email: 'person@example.com',
      profile: 'member',
      expiresInDays: 14,
    })
    expect(given.calls[1]).toEqual({
      target: SHELL_INVITATION_SEND.raw,
      input: { user: USER, expiresInDays: 14 },
    })
    expect(invitation.expiresInDays).toBe(14)

    const absent = fixture()
    const plain = await inviteThroughShell(absent.shell, absent.caller, {
      email: 'person@example.com',
      profile: 'member',
    })
    expect(absent.calls[1]?.input).toEqual({ user: USER })
    expect('expiresInDays' in plain).toBe(false)
  })

  const unknownField = {
    code: 'FUNCTION_INPUT_INVALID',
    details: {
      issues: [
        {
          code: 'VALUE_SCHEMA_INSTANCE_INVALID',
          path: '/expiresInDays',
          message:
            'Value does not satisfy its complete V1 schema at false: The false schema rejects every value.',
        },
      ],
    },
  }

  test('says when the Shell does not know expiresInDays, rather than dropping it', async () => {
    const { shell, caller } = fixture({ refuse: { step: 'send', code: 1003, data: unknownField } })
    const failure = await inviteThroughShell(shell, caller, {
      email: 'person@example.com',
      profile: 'member',
      expiresInDays: 14,
    }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(AstraleError)
    expect((failure as AstraleError).code).toBe('EXPIRES_IN_DAYS_UNSUPPORTED')
    expect((failure as AstraleError).message).toBe(
      "This Instance's Shell does not support --expires-in-days yet; retry without it.",
    )
  })

  test('passes an input refusal through when expiresInDays was not sent', async () => {
    const { shell, caller } = fixture({ refuse: { step: 'send', code: 1003, data: unknownField } })
    await expect(
      inviteThroughShell(shell, caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toBeInstanceOf(ResponseError)
  })

  test('says a re-run finishes an invitation whose workflow endpoint was unavailable', async () => {
    const { shell, caller } = fixture({
      refuse: {
        step: 'send',
        code: 5001,
        data: { code: 'WORKFLOW_ENDPOINT_UNAVAILABLE', details: {} },
      },
    })
    const failure = await inviteThroughShell(shell, caller, {
      email: 'person@example.com',
      profile: 'member',
    }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(AstraleError)
    expect((failure as AstraleError).code).toBe('INVITATION_SEND_UNAVAILABLE')
    expect((failure as AstraleError).message).toContain('person@example.com is ready')
    expect((failure as AstraleError).hint).toContain('run the same command again')
  })

  test('a refusal User.create passed on may follow a run, and a rerun is safe', async () => {
    const { shell, caller } = fixture()
    for (const [declared, said] of [
      [
        undefined,
        'It may have run. Run the same command again: it finds the account by its email and finishes the invitation.',
      ],
      [true, undefined],
    ] as const) {
      const wire = routedDomain({
        domain: () => refusedForNow('SERVER_DRAINING', declared, 10_000),
      })
      const failure = await inviteThroughShell({ ...shell, session: wire.session }, caller, {
        email: 'person@example.com',
        profile: 'member',
      }).catch((error: unknown) => error)
      const { all } = await human(() => formatKernelError(failure, false))
      expect(wire.sends.domain).toBe(1)
      if (said === undefined) expect(all).not.toContain('may have run')
      else expect(all).toContain(said)
      wire.session.close()
    }
  })

  test('an invitation its Shell did not confirm is not said to have failed to start', async () => {
    for (const [code, reason] of [
      [5001, 'SERVER_DRAINING'],
      [5002, 'FUNCTION_OUTCOME_UNKNOWN'],
    ] as const) {
      const { shell, caller } = fixture({
        refuse: { step: 'send', code, data: { code: reason, details: {} } },
      })
      await expect(
        inviteThroughShell(shell, caller, { email: 'person@example.com', profile: 'member' }),
      ).rejects.toMatchObject({
        code: 'INVITATION_SEND_UNAVAILABLE',
        message:
          'The account of person@example.com is ready in the Instance, but its Shell did not confirm that the invitation started.',
        hint: 'It may have started: check whether the email arrived before you run the same command again. That keeps the account and its profile, and starts the invitation or, if it had started, sends its email again.',
      })
    }
  })

  test('an invitation that was not confirmed keeps what the Kernel answered in --json', async () => {
    const written = async (data: { code: string; details: Record<string, string> }) => {
      const { shell, caller } = fixture({ refuse: { step: 'send', code: 5002, data } })
      const failure = await inviteThroughShell(shell, caller, {
        email: 'person@example.com',
        profile: 'member',
      }).catch((error: unknown) => error)
      const lines: string[] = []
      const write = process.stderr.write
      process.stderr.write = ((chunk: string) => lines.push(chunk) > 0) as typeof write
      try {
        await formatKernelError(failure, true)
      } finally {
        process.stderr.write = write
      }
      return JSON.parse(lines.join(''))
    }
    const named = { code: 'FUNCTION_OUTCOME_UNKNOWN', details: { execution: 'run-1' } }
    expect(await written(named)).toMatchObject({
      error: 'INVITATION_SEND_UNAVAILABLE',
      details: { code: 5002, reason: named, execution: 'run-1' },
    })
    const unnamed = await written({ code: 'FUNCTION_OUTCOME_UNKNOWN', details: {} })
    expect(unnamed.details).toMatchObject({ code: 5002 })
    expect(unnamed.details).not.toHaveProperty('execution')
  })

  /** An invitation whose Shell answers the step `refused` over a real Session. */
  async function invitedOver(refused: 'call' | 'dispatch', from: 'kernel' | 'domain') {
    const { shell, caller } = fixture()
    const refusal = refusedForNow('SERVER_DRAINING', true, 10_000)
    const wire = routedDomain({
      domain: () => refusal,
      ...(from === 'kernel' ? { kernel: () => refusal } : {}),
    })
    const { session } = shell
    const failure = await inviteThroughShell(
      {
        ...shell,
        session: {
          call: session.call.bind(session),
          dispatch: session.dispatch.bind(session),
          [refused]: wire.session[refused].bind(wire.session),
        } as never,
      },
      caller,
      { email: 'person@example.com', profile: 'member' },
    ).catch((error: unknown) => error)
    wire.session.close()
    return (await human(() => formatKernelError(failure, false))).all
  }

  test('a declaration of the Kernel proves nothing of the durable Invitation.send', async () => {
    expect(await invitedOver('dispatch', 'domain')).toContain(
      'The account of person@example.com is ready in the Instance, but its Shell could not start the invitation.',
    )
    expect(await invitedOver('dispatch', 'kernel')).toContain(
      'its Shell did not confirm that the invitation started.',
    )
    // User.create is a plain Function: declared by either, it did not run.
    for (const from of ['kernel', 'domain'] as const) {
      expect(await invitedOver('call', from)).not.toContain('may have run')
    }
  })

  test('refuses an account that is not an exact Node', async () => {
    const { shell, caller } = fixture({ created: { user: '/:shell.astrale.ai', created: true } })
    await expect(
      inviteThroughShell(shell, caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toThrow('Shell User.create answered an account that is not an exact Node.')
  })
})

const INVITATION = {
  id: '@invitation-node',
  email: 'person@example.com',
  state: 'pending',
  access: 'member',
  instance: '@instance-node',
  createdAt: '2026-11-28T21:00:00.000Z',
} as const

/** Run `inviteToInstance` on one fixture, recording the sessions opened and the Admin calls. */
async function invite(
  shellFixture: ReturnType<typeof fixture>,
  request: Parameters<typeof inviteToInstance>[2],
  options: Parameters<typeof inviteToInstance>[0] = { as: 'alice', instance: 'other' },
) {
  const opened: { options: unknown; credential: unknown }[] = []
  const admin: unknown[][] = []
  const connect = (async (connection, action, credential) => {
    opened.push({ options: connection, credential })
    const { shell, caller } = shellFixture
    return action(
      (credential?.principal === 'caller'
        ? { ...shell, ...caller }
        : { ...caller, ...shell }) as ConnectionContext,
    )
  }) as typeof withClientSession
  const outcome = await inviteToInstance(options, 'demo', request, {
    connect,
    adminInvite: (async (...args: unknown[]) => {
      admin.push(args)
      return INVITATION
    }) as never,
    adminIdentifier: async (instance) => (instance === 'demo' ? 'demo-slug' : instance),
  }).catch((error: unknown) => ({ error }))
  return { outcome, opened, admin }
}

describe('Shell invitation probe', () => {
  test('a current Shell declares both callables, expiresInDays included', () => {
    expect(shellInvitationSupport(shellBundle())).toEqual({ supported: true, expiresInDays: true })
    expect(
      shellInvitationSupport(shellBundle({ create: { email: {}, name: {} }, send: { user: {} } })),
    ).toEqual({ supported: true, expiresInDays: false })
  })

  test.each([
    ['no User.create', shellBundle({ send: { user: {} } }), 'it has no User.create'],
    [
      'no Invitation.send',
      shellBundle({ create: { email: {}, name: {} } }),
      'it has no Invitation.send',
    ],
    [
      'another User.create input',
      shellBundle({ create: { user: {} }, send: { user: {} } }),
      'its User.create takes another input',
    ],
    [
      'another Invitation.send input',
      shellBundle({ create: { email: {}, name: {} }, send: { invitee: {} } }),
      'its Invitation.send takes another input',
    ],
  ])('%s is unsupported', (_name, bundle, reason) => {
    expect(shellInvitationSupport(bundle)).toEqual({ supported: false, reason })
  })

  test('reads the Shell origin bundle through the caller', async () => {
    const current = fixture()
    await expect(probeShellInvitation(current.caller, 'member')).resolves.toMatchObject({
      supported: true,
    })
    expect(current.bundleReads).toEqual(['shell.astrale.ai'])
  })

  test.each([2004, 3001, 3002])(
    'a Bundle read refused with %p falls back to the profile Role',
    async (code) => {
      const refused = new ResponseError(code as never, 'Refused.', INVOCATION)
      await expect(
        probeShellInvitation(fixture({ bundleFailure: refused }).caller, 'member'),
      ).resolves.toEqual({ supported: true })
      await expect(
        probeShellInvitation(
          fixture({ bundleFailure: refused, noProfiles: true }).caller,
          'member',
        ),
      ).resolves.toEqual({ supported: false, reason: 'it has no workspace.member profile' })
    },
  )

  test('surfaces a network failure rather than guessing', async () => {
    const network = new TypeError('fetch failed')
    await expect(
      probeShellInvitation(fixture({ bundleFailure: network }).caller, 'member'),
    ).rejects.toBe(network)
  })

  test('surfaces a Kernel failure that says nothing about the Shell', async () => {
    const unavailable = new ResponseError(5000 as never, 'Unavailable.', INVOCATION)
    await expect(
      probeShellInvitation(fixture({ bundleFailure: unavailable }).caller, 'member'),
    ).rejects.toBe(unavailable)
  })

  test('says when the Instance has no Shell installed', async () => {
    const absent = new ResponseError(1003 as never, 'No schema.', INVOCATION, {
      code: 'SCHEMA_NOT_FOUND',
      details: {},
    })
    await expect(
      probeShellInvitation(fixture({ bundleFailure: absent }).caller, 'member'),
    ).rejects.toMatchObject({ code: 'SHELL_NOT_INSTALLED' })
  })
})

describe('instance invite path selection', () => {
  test('a supported Shell: probe as the caller, then Shell calls as the callable', async () => {
    const current = fixture()
    const { outcome, opened, admin } = await invite(
      current,
      { email: 'person@example.com', profile: 'member' },
      { url: 'https://elsewhere.example', instance: 'other', as: 'alice' },
    )
    expect(outcome).toMatchObject({ path: 'shell', user: USER, status: 'pending' })
    expect(opened).toEqual([
      { options: { as: 'alice', instance: 'demo' }, credential: { principal: 'caller' } },
      {
        options: { as: 'alice', instance: 'demo' },
        credential: { principal: 'callable', path: SHELL_INVITATION_SEND },
      },
    ])
    expect(current.bundleReads).toEqual(['shell.astrale.ai'])
    expect(admin).toEqual([])
  })

  test('an unsupported Shell goes through Admin with the mapped input, writing nothing', async () => {
    const old = fixture({ bundle: shellBundle({}) })
    const { outcome, opened, admin } = await invite(old, {
      email: 'person@example.com',
      profile: 'member',
      name: 'Ada Lovelace',
      expiresInDays: 14,
    })
    expect(admin).toEqual([[{ as: 'alice' }, 'demo-slug', 'person@example.com', 14]])
    expect(outcome).toEqual({
      path: 'admin',
      reason: 'it has no User.create',
      email: 'person@example.com',
      profile: 'member',
      nameIgnored: true,
      expiresInDays: 14,
      invitation: INVITATION,
    })
    // Only the caller session was opened: no Shell call, no graph write.
    expect(opened).toEqual([
      { options: { as: 'alice', instance: 'demo' }, credential: { principal: 'caller' } },
    ])
    expect(old.calls).toEqual([])
    expect(old.mutations).toEqual([])
  })

  test('--root invites as root through the Shell, and never as the person through Admin', async () => {
    const { outcome, opened, admin } = await invite(
      fixture({ bundle: shellBundle({}) }),
      { email: 'person@example.com', profile: 'member' },
      { as: 'alice', root: true },
    )
    expect(opened.map(({ options }) => options)).toEqual([
      { as: 'alice', root: true, instance: 'demo' },
    ])
    expect(admin).toEqual([])
    expect((outcome as { error: AstraleError }).error).toMatchObject({
      code: 'SHELL_UPGRADE_REQUIRED',
      hint: expect.stringContaining('without --root'),
    })
  })

  test('the Admin path omits expiresInDays when it is not given', async () => {
    const { outcome, admin } = await invite(fixture({ bundle: shellBundle({}) }), {
      email: 'person@example.com',
      profile: 'member',
    })
    expect(admin).toEqual([[{ as: 'alice' }, 'demo-slug', 'person@example.com', undefined]])
    expect(outcome).toMatchObject({ path: 'admin', nameIgnored: false })
    expect('expiresInDays' in (outcome as object)).toBe(false)
  })

  test('--profile admin is refused on the Admin path, before Admin is called', async () => {
    const old = fixture({ bundle: shellBundle({}) })
    const { outcome, admin } = await invite(old, {
      email: 'person@example.com',
      profile: 'admin',
    })
    expect(admin).toEqual([])
    expect((outcome as { error: AstraleError }).error.code).toBe('SHELL_UPGRADE_REQUIRED')
    expect(old.calls).toEqual([])
  })

  test('a probe failure fails the command, never reaching either path', async () => {
    const network = new TypeError('fetch failed')
    const broken = fixture({ bundleFailure: network })
    const { outcome, admin, opened } = await invite(broken, {
      email: 'person@example.com',
      profile: 'member',
    })
    expect((outcome as { error: unknown }).error).toBe(network)
    expect(admin).toEqual([])
    expect(opened).toHaveLength(1)
    expect(broken.calls).toEqual([])
  })

  test('a probe the caller may not sign in for says so', async () => {
    const { outcome } = await invite(
      fixture({ bundleFailure: new ResponseError(2002 as never, 'No account.', INVOCATION) }),
      { email: 'person@example.com', profile: 'member' },
    )
    expect((outcome as { error: AstraleError }).error.code).toBe('INSTANCE_ACCOUNT_MISSING')
  })

  test('a Shell without expiresInDays refuses the flag before any write', async () => {
    const shell = fixture({
      bundle: shellBundle({ create: { email: {}, name: {} }, send: { user: {} } }),
    })
    const { outcome, admin } = await invite(shell, {
      email: 'person@example.com',
      profile: 'member',
      expiresInDays: 14,
    })
    expect((outcome as { error: AstraleError }).error.code).toBe('EXPIRES_IN_DAYS_UNSUPPORTED')
    expect(shell.calls).toEqual([])
    expect(shell.mutations).toEqual([])
    expect(admin).toEqual([])
  })

  test('a Shell the probe could not read still falls back before any write', async () => {
    const refused = new ResponseError(3001 as never, 'Not served.', INVOCATION)
    const old = fixture({ bundleFailure: refused, refuse: { step: 'create', code: 3002 } })
    const { outcome, admin } = await invite(old, { email: 'person@example.com', profile: 'member' })
    expect(outcome).toMatchObject({ path: 'admin', reason: 'it has no User.create' })
    expect(admin).toHaveLength(1)
    expect(old.mutations).toEqual([])
  })
})

describe('instance invite reactive guards', () => {
  test('a Shell without profiles refuses before any write', async () => {
    const old = fixture({ noProfiles: true })
    await expect(
      inviteThroughShell(old.shell, old.caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toBeInstanceOf(ShellCannotInvite)
    expect(old.calls).toEqual([])
    expect(old.mutations).toEqual([])
  })

  test.each([
    ['an unknown User.create', { step: 'create', code: 3002 }],
    [
      'an older User.create input',
      {
        step: 'create',
        code: 1003,
        data: { code: 'FUNCTION_INPUT_INVALID', details: { issues: [{ path: '' }] } },
      },
    ],
  ] as const)('%s refuses before any write', async (_name, refuse) => {
    const old = fixture({ refuse: refuse as Fixture['refuse'] })
    await expect(
      inviteThroughShell(old.shell, old.caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toBeInstanceOf(ShellCannotInvite)
    expect(old.mutations).toEqual([])
  })

  test('an email refusal stays the caller error, not a fallback', async () => {
    const shell = fixture({
      refuse: {
        step: 'create',
        code: 1003,
        data: { code: 'FUNCTION_INPUT_INVALID', details: { issues: [{ path: '/email' }] } },
      },
    })
    await expect(
      inviteThroughShell(shell.shell, shell.caller, { email: 'bad', profile: 'member' }),
    ).rejects.toBeInstanceOf(ResponseError)
  })
})
