import { issuer } from '@astrale-os/sdk/auth'
import { ResponseError } from '@astrale-os/sdk/client'
import { NodeId } from '@astrale-os/sdk/graph/node'
import { describe, expect, test } from 'bun:test'

import type { ConnectionContext, withClientSession } from '../../connection'

import { AstraleError } from '../../errors'
import {
  inviteThroughShell,
  inviteToInstance,
  SHELL_INVITATION_SEND,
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
  readonly created?: unknown
  readonly held?: readonly NodeId[]
  readonly sent?: unknown
  readonly refuse?: { readonly step: 'create' | 'grant' | 'send'; readonly code: number }
}

function fixture(input: Fixture = {}) {
  const calls: { target: string; input: unknown }[] = []
  const mutations: unknown[] = []
  const refuse = (step: 'create' | 'grant' | 'send') => {
    if (input.refuse?.step === step) {
      throw new ResponseError(
        input.refuse.code as ConstructorParameters<typeof ResponseError>[0],
        'Refused by the Kernel.',
        INVOCATION,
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
  const caller = {
    graph: {
      async get(target: { readonly name: string }) {
        return target.name === 'workspace.admin' ? { id: ADMIN } : { id: MEMBER }
      },
      async neighbors(source: { raw: string }, _via: unknown, options: { direction: string }) {
        expect(source.raw).toBe(USER)
        expect(options.direction).toBe('outgoing')
        return {
          collect: async () => ({ nodes: (input.held ?? []).map((id) => ({ id })), cursor: null }),
        }
      },
      async mutate(mutation: unknown) {
        refuse('grant')
        mutations.push(mutation)
        return { createdNodes: {} }
      },
    },
  } as unknown as Pick<ConnectionContext, 'graph'>
  return { shell, caller, calls, mutations }
}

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

  test('says when the caller has no account in the Instance', async () => {
    const { shell, caller } = fixture({ refuse: { step: 'create', code: 2002 } })
    await expect(
      inviteThroughShell(shell, caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toMatchObject({ code: 'INSTANCE_ACCOUNT_MISSING' })
  })

  test('passes any other Kernel failure through', async () => {
    const { shell, caller } = fixture({ refuse: { step: 'send', code: 5000 } })
    await expect(
      inviteThroughShell(shell, caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toBeInstanceOf(ResponseError)
  })

  test('refuses an account that is not an exact Node', async () => {
    const { shell, caller } = fixture({ created: { user: '/:shell.astrale.ai', created: true } })
    await expect(
      inviteThroughShell(shell, caller, { email: 'person@example.com', profile: 'member' }),
    ).rejects.toThrow('Shell User.create answered an account that is not an exact Node.')
  })

  test('targets the named Instance, Shell calls as the callable, the grant as the caller', async () => {
    const opened: { options: unknown; credential: unknown }[] = []
    const { shell, caller } = fixture()
    const connect = (async (options, action, credential) => {
      opened.push({ options, credential })
      return action({ ...shell, ...caller } as ConnectionContext)
    }) as typeof withClientSession
    await inviteToInstance(
      { url: 'https://elsewhere.example', instance: 'other', as: 'alice' },
      'demo',
      { email: 'person@example.com', profile: 'member' },
      connect,
    )
    expect(opened).toEqual([
      {
        options: { as: 'alice', instance: 'demo' },
        credential: { principal: 'callable', path: SHELL_INVITATION_SEND },
      },
      { options: { as: 'alice', instance: 'demo' }, credential: { principal: 'caller' } },
    ])
  })
})
