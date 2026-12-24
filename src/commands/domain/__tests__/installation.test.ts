import { ResponseError } from '@astrale-os/sdk/client'
import { expect, test } from 'bun:test'
import { Command } from 'commander'

import { formatKernelError } from '../../../connection/errors'
import { registerCommand } from '../../../program/registry'
import { human } from '../../__tests__/fixtures/process'
import { installationCommand, installationCommands } from '../installation'

/** A repair session whose status announces `detail`; every Method sent to it is recorded. */
function repairSession(detail?: Readonly<Record<string, unknown>>, lost?: Error) {
  const calls: unknown[][] = []
  const signalled = (call: unknown[]) => {
    calls.push(call)
    if (lost !== undefined) throw lost
  }
  const installation = {
    status: async (...args: unknown[]) => {
      calls.push(['status', ...args])
      return {
        id: 'existing-execution',
        state: 'waiting',
        ...(detail === undefined ? {} : { detail }),
      }
    },
    apply: async (...args: unknown[]) => signalled(['apply', ...args]),
    abort: async (...args: unknown[]) => signalled(['abort', ...args]),
  }
  const install = () => {
    throw new Error('Must not start an install')
  }
  return { calls, ctx: { session: { schema: { installation, install } } } as never }
}

test('apply sends the command the session awaits, with its validation, as the caller', async () => {
  const { calls, ctx } = repairSession({ phase: 'awaiting', command: 3 })
  const command = installationCommand('apply', 'existing-execution', {
    validationScope: 'full',
    validationCounts: 'exact',
  })
  expect(command.credential).toEqual({ principal: 'caller' })
  expect(await command.fn(ctx)).toEqual<unknown>({
    execution: 'existing-execution',
    signal: 'command:3',
    accepted: true,
  })
  expect(calls).toEqual([
    ['status', 'existing-execution'],
    ['apply', 'existing-execution', { index: 3, validation: { scope: 'full', counts: 'exact' } }],
  ])
})

test('abort stops the attempt the session runs', async () => {
  const { calls, ctx } = repairSession({
    phase: 'attempting',
    attempt: { number: 2, destination: 'target' },
  })
  expect(await installationCommand('abort', 'existing-execution', {}).fn(ctx)).toEqual<unknown>({
    execution: 'existing-execution',
    signal: 'abort:2',
    accepted: true,
  })
  expect(calls).toEqual([
    ['status', 'existing-execution'],
    ['abort', 'existing-execution', 2],
  ])
})

test('a session that announces no index is refused before any signal is sent', async () => {
  const cases = [
    ['apply', { phase: 'attempting', attempt: { number: 1, destination: 'target' } }],
    ['apply', { phase: 'draining' }],
    ['apply', undefined],
    ['abort', { phase: 'awaiting', command: 2 }],
    // An attempt back to the source never reads its abort signal.
    ['abort', { phase: 'attempting', attempt: { number: 3, destination: 'previous' } }],
  ] as const
  for (const [operation, detail] of cases) {
    const { calls, ctx } = repairSession(detail)
    const command = installationCommand(operation, 'existing-execution', { instance: 'app' })
    await expect(command.fn(ctx)).rejects.toMatchObject({
      code: operation === 'apply' ? 'SESSION_NOT_AWAITING' : 'SESSION_NO_ATTEMPT',
      hint: expect.stringContaining('astrale execution status existing-execution -i app'),
    })
    expect(calls).toEqual([['status', 'existing-execution']])
  }
})

test('a signal whose answer is lost may have run: the status shows it', async () => {
  const unknown = new ResponseError(5002 as never, 'Outcome unknown.', 'signal' as never, {
    code: 'FUNCTION_OUTCOME_UNKNOWN',
    details: {},
  })
  for (const [operation, detail] of [
    ['apply', { phase: 'awaiting', command: 3 }],
    ['abort', { phase: 'attempting', attempt: { number: 2, destination: 'target' } }],
  ] as const) {
    const { calls, ctx } = repairSession(detail, unknown)
    const command = installationCommand(operation, 'existing-execution', { instance: 'app' })
    const error = await command.fn(ctx).then(
      () => undefined,
      (thrown: unknown) => thrown,
    )
    const { all } = await human(() => formatKernelError(error, false))
    expect(all).toContain(
      'It may have run: check before repeating it. astrale execution status existing-execution -i app',
    )
    expect(calls).toHaveLength(2)
  }
})

test('admission rejects an invalid Execution ID before connecting', () => {
  expect(() => installationCommand('apply', '@not-an-id', {})).toThrow('Execution ID')
})

test('only apply and abort are registered, apply with its validation flags', async () => {
  expect(installationCommands.map(({ name }) => name)).toEqual(['apply', 'abort'])
  const program = new Command()
  let seen: unknown
  registerCommand(program, {
    ...installationCommands[0]!,
    action: async (id, opts) => {
      seen = { id, opts }
    },
  })
  await program.parseAsync(['apply', 'existing-execution', '--validation-scope', 'full'], {
    from: 'user',
  })
  expect(seen).toMatchObject({ id: 'existing-execution', opts: { validationScope: 'full' } })
  expect(
    installationCommands
      .flatMap(({ options }) => options ?? [])
      .some(({ flags }) => /--(command|attempt|force)\b/.test(flags)),
  ).toBe(false)
})
