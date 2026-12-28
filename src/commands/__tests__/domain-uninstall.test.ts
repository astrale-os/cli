import type { UninstallRequest } from '@astrale-os/sdk/client/schema'

import { ResponseError } from '@astrale-os/sdk/client'
import { acceptOperationId, createSchema } from '@astrale-os/sdk/client/schema'
import { describe, expect, test } from 'bun:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { transportFailure } from '../../connection/__tests__/failure-fixtures'
import { heldOperations, IDENTITY, TARGET } from '../domain/__tests__/operations.fixture'
import { uninstallCallInput, uninstallDomains, uninstallKernelCommand } from '../domain/uninstall'
import { captureProcess, ExitError, human, runCli } from './fixtures/process'

const io = captureProcess()

test('sends the public Kernel uninstall request as the caller, Domains sorted and unique', () => {
  expect(
    uninstallCallInput(
      ['shared.example', 'app.example', 'shared.example'],
      'destructive',
      acceptOperationId('139137b5-af47-47ce-92b2-b64a2b0c63d7'),
    ),
  ).toEqual({
    operation: acceptOperationId('139137b5-af47-47ce-92b2-b64a2b0c63d7'),
    domains: ['app.example', 'shared.example'],
    data: { mode: 'destructive' },
  })
  expect(uninstallKernelCommand(['grc.example'], { yes: true }).credential).toEqual({
    principal: 'caller',
  })
  expect(() =>
    uninstallKernelCommand(['grc.example'], { operation: 'guessable-operation', yes: true }),
  ).toThrow('--operation must be a canonical lowercase UUIDv4.')
})

test('uses one explicit operation for submission and recovery', async () => {
  const operation = '139137b5-af47-47ce-92b2-b64a2b0c63d7'
  const request: unknown[] = []
  const command = uninstallKernelCommand(['app.example', 'shared.example'], {
    destructive: true,
    url: 'https://kernel.example.test/api',
    instance: 'staging',
    as: 'operator',
    operation,
    yes: true,
  })

  expect(command.recovery).toEqual({
    operation,
    named: true,
    // The same request while its outcome is unknown.
    resend:
      `astrale domain uninstall app.example shared.example --destructive ` +
      `--yes --url https://kernel.example.test/api -i staging --as operator --operation ${operation}`,
    // A new attempt once this operation's Execution ended: the same uninstall, a fresh operation.
    fresh:
      `astrale domain uninstall app.example shared.example --destructive ` +
      `--yes --url https://kernel.example.test/api -i staging --as operator`,
    target: ['--url', 'https://kernel.example.test/api', '-i', 'staging', '--as', 'operator'],
  })
  const receipt = { operation, transitions: [{ intent: { origin: 'app.example' } }] }
  const answer = {
    execution: 'execution-1',
    status: { state: 'completed', outcome: { kind: 'completed', value: receipt } },
    result: receipt,
  }
  const uninstall = async (input: unknown) => {
    request.push(input)
    return answer
  }
  expect(await command.fn({ uninstall } as never)).toMatchObject({
    ...receipt,
    execution: 'execution-1',
    status: { state: 'completed' },
  })
  // Without --timeout the uninstall waits the Kernel client's 110 s for its outcome.
  expect(request).toEqual([
    {
      operation,
      domains: ['app.example', 'shared.example'],
      data: { mode: 'destructive' },
      waitMs: 110_000,
    },
  ])
})

test('--no-wait answers at once, and the fresh uninstall keeps it', async () => {
  const command = uninstallKernelCommand(['app.example'], { yes: true, wait: false })
  const request: { readonly waitMs?: number }[] = []
  const running = { execution: 'execution-1', status: { state: 'running' } }
  await command.fn({ uninstall: async (input: never) => (request.push(input), running) } as never)
  expect(request).toMatchObject([{ waitMs: 0 }])
  expect(command.recovery.fresh).toContain('--yes --no-wait')
})

test('requires --yes outside a TTY before connecting to a Kernel', async () => {
  const home = await mkdtemp(join(tmpdir(), 'astrale-domain-uninstall-'))
  const result = await runCli(home, ['domain', 'uninstall', 'grc.example', '--json'])
  expect(result.exitCode).toBe(1)
  expect(result.stdout).toBe('')
  expect(JSON.parse(result.stderr)).toMatchObject({
    error: 'CONFIRMATION_REQUIRED',
    message: 'Uninstalling Domain "grc.example" requires explicit confirmation.',
  })
})

for (const state of ['paused', 'failed', 'cancelled'] as const) {
  test(`uninstall ${state} never presents an Execution reference as a receipt`, async () => {
    const command = uninstallKernelCommand(['app.example'], { yes: true })
    const outcome = state === 'paused' ? {} : { outcome: { kind: state, error: {} } }
    await expect(
      command.fn({
        uninstall: async () => ({
          execution: 'uninstall-execution',
          status: { state, ...outcome },
        }),
      } as never),
    ).rejects.toThrow(`Installation uninstall-execution is ${state}.`)
  })
}

test('an uninstall still running when the wait ended answers its Execution, never a receipt', async () => {
  const command = uninstallKernelCommand(['app.example'], { yes: true })
  const running = { execution: 'uninstall-execution', status: { state: 'running' } }
  expect(await command.fn({ uninstall: async () => running } as never)).toEqual({
    running,
  } as never)
})

test('published SDK decoder resolves durable uninstall before CLI reports a receipt', async () => {
  const operation = '139137b5-af47-47ce-92b2-b64a2b0c63d7'
  const result = {
    operation,
    transitions: [
      {
        intent: {
          transition: 'remove-app',
          operation,
          origin: 'app.example',
          previous: {
            origin: 'app.example',
            revision: 'sha256:' + 'c'.repeat(64),
            generation: 'sha256:' + 'a'.repeat(64),
          },
          generation: null,
        },
        phase: 'cutover',
        state: 'committed',
      },
    ],
  }
  const outcome = { kind: 'completed', value: result }
  const calls: string[] = []
  const schema = createSchema(
    async (call) => {
      calls.push(String(call.target))
      if (calls.length === 1)
        return { kind: 'execution', execution: 'uninstall-execution' } as never
      if (calls.length === 2) return { kind: 'value', value: outcome } as never
      return {
        kind: 'value',
        value: {
          id: 'uninstall-execution',
          function: 'uninstall-function',
          version: 'sha256:' + 'b'.repeat(64),
          state: 'completed',
          createdAt: '2026-10-11T18:00:00Z',
          outcome,
        },
      } as never
    },
    { maximumReleaseBytes: 1048576, maximumBundleBytes: 1048576 },
  )
  const command = uninstallKernelCommand(['app.example'], { operation, yes: true })
  const received = await command.fn(schema)
  expect(received).toMatchObject({
    ...result,
    execution: 'uninstall-execution',
    status: { state: 'completed' },
  })
  expect(calls).toHaveLength(3)
  expect(calls[0]).toContain('function.uninstall')
})

test('the fresh uninstall quotes identity and target arguments literally', () => {
  const command = uninstallKernelCommand(['app.example'], {
    as: "O'Brien $USER",
    instance: 'qa staging',
    url: 'https://example.test/api?a=1&b=2',
    yes: true,
  })
  expect(command.recovery.fresh).toContain("-i 'qa staging'")
  expect(command.recovery.fresh).toContain("--url 'https://example.test/api?a=1&b=2'")
  if (process.platform !== 'win32')
    expect(command.recovery.fresh).toContain(`--as 'O'"'"'Brien $USER'`)
})

test('a completed uninstall names its operation and its Execution', async () => {
  const operation = '139137b5-af47-47ce-92b2-b64a2b0c63d7'
  const command = uninstallKernelCommand(['app.example'], { operation, yes: true })
  const receipt = { operation, transitions: [{ intent: { origin: 'app.example' } }] }
  const result = {
    ...receipt,
    execution: 'uninstall-execution',
    status: { state: 'completed', detail: { phase: 'completed' } },
  } as never
  const context = { lifecycle: 'uninstall' as const, recovery: command.recovery }
  const shown = await human(async () => command.format(result, {}, false, context))
  expect(shown.lines).toContain('Domain uninstalled: app.example')
  expect(shown.lines).toContain(`operation: ${operation}`)
  expect(shown.lines).toContain('execution: uninstall-execution')
  expect(shown.lines).not.toContain('already recorded')

  // The Kernel marked its answer a replay: one line says so, and --json carries its marker.
  const replayed = {
    ...context,
    started: 'uninstall-execution' as never,
    replayed: true,
  }
  const again = await human(async () => command.format(result, {}, false, replayed))
  expect(again.lines).toContain(
    `Operation ${operation} was already recorded as uninstall-execution: this is its recorded outcome.`,
  )
  const printed: string[] = []
  const write = process.stdout.write
  process.stdout.write = ((chunk: string) => printed.push(chunk) > 0) as typeof write
  try {
    command.format(result, { json: true }, true, replayed)
    command.format(result, { json: true }, true, context)
  } finally {
    process.stdout.write = write
  }
  expect(JSON.parse(printed[0]!)).toMatchObject({
    execution: 'uninstall-execution',
    replayed: true,
  })
  expect(JSON.parse(printed[1]!)).not.toHaveProperty('replayed')
})

test('a session that cannot open says that this command did not send the uninstall', async () => {
  const lost = transportFailure('Timed out.', 'timeout', {
    kind: 'acquisition',
    resource: 'release',
  })
  const run = uninstallDomains(
    ['app.example'],
    { yes: true, json: true },
    { withClientSession: async () => Promise.reject(lost), operations: heldOperations() },
  )
  await expect(run).rejects.toEqual(new ExitError(1))
  expect(io.failure()).toMatchObject({
    error: 'TIMEOUT',
    hint: 'This command did not send the uninstall.',
  })
})

describe('the uninstall command keeps its request until its outcome is known', () => {
  const RETRY = '139137b5-af47-47ce-92b2-b64a2b0c63d7'
  const INVOCATION = { source: 'https://kernel.test', id: 'uninstall' } as never
  const answered = (code: number, reason: string, details = {}) =>
    new ResponseError(code as never, 'The Kernel answers.', INVOCATION, {
      code: reason,
      details,
    } as never)
  const lost = transportFailure('The connection closed.', 'receive', {
    kind: 'invocation',
    delivery: 'unknown',
  })
  const completed = (operation: string) => {
    const receipt = { operation, transitions: [{ intent: { origin: 'app.example' } }] }
    return {
      execution: 'execution-1',
      status: { state: 'completed', outcome: { kind: 'completed', value: receipt } },
      result: receipt,
    }
  }

  /** A fake Kernel that answers each uninstall it receives in turn. */
  function kernel(...answers: readonly ((operation: string) => unknown)[]) {
    const requests: UninstallRequest[] = []
    const operations = heldOperations()
    const schema = {
      uninstallation: { status: async () => completed('recorded').status },
      installation: {},
    }
    const deps = {
      operations,
      withClientSession: async (_opts: unknown, action: (context: never) => Promise<unknown>) =>
        action({ session: { schema }, target: TARGET, identity: IDENTITY } as never),
      lifecycle: (_session: unknown, started: (id: string, replayed?: boolean) => void) => ({
        uninstall: async (request: UninstallRequest) => {
          requests.push(request)
          const answer = answers[requests.length - 1]!(request.operation)
          if (answer instanceof Error) throw answer
          started('execution-1', requests.length > 1)
          return answer
        },
      }),
    } as never
    return { requests, operations, deps }
  }
  const opts = { json: true, yes: true, instance: 'staging' } as const

  for (const [name, error] of [
    ['5002', answered(5002, 'FUNCTION_OUTCOME_UNKNOWN')],
    ['4005', answered(4005, 'DEADLINE_EXCEEDED')],
    ['4004', answered(4004, 'CANCELLED')],
    ['a dropped connection', lost],
  ] as const) {
    test(`${name}: the same operation gets the outcome, and the same request is sent`, async () => {
      const run = kernel(() => error, completed)
      await expect(uninstallDomains(['app.example'], opts, run.deps)).rejects.toEqual(
        new ExitError(1),
      )
      const failure = io.failure()
      expect(failure.resend).toBe(
        `astrale domain uninstall app.example --yes -i staging --operation ${failure.operation}`,
      )
      expect(failure).not.toHaveProperty('execution')
      expect(failure).not.toHaveProperty('fresh')
      expect(run.operations.held.size).toBe(1)

      const operation = failure.operation as string
      await uninstallDomains(['app.example'], { ...opts, operation }, run.deps)
      expect(run.requests[1]).toEqual(run.requests[0]!)
      // The Kernel takes no revision on an uninstall: none is sent.
      expect(Object.keys(run.requests[0]!).sort()).toEqual([
        'data',
        'domains',
        'operation',
        'waitMs',
      ])
      expect(JSON.parse(io.stdout)).toMatchObject({ replayed: true, savedRequest: true })
      expect(run.operations.held.size).toBe(0)
    })
  }

  test('a person reads that it may have started, never that it did not', async () => {
    const run = kernel(() => answered(5002, 'FUNCTION_OUTCOME_UNKNOWN'))
    const shown = await human(async () => {
      await expect(
        uninstallDomains(['app.example'], { yes: true, operation: RETRY }, run.deps),
      ).rejects.toEqual(new ExitError(1))
    })
    expect(shown.all).toContain(
      `Outcome unknown: the uninstall may have started under operation ${RETRY}.`,
    )
    expect(shown.all).toContain(
      `Get its outcome, or start it once if it never did: astrale domain uninstall app.example --yes --operation ${RETRY}`,
    )
    expect(shown.all).not.toMatch(/not started|fresh/iu)
  })

  test('asked for something else, the saved operation is refused here: nothing is sent', async () => {
    const run = kernel(() => lost)
    const saved = { ...opts, operation: RETRY }
    await expect(uninstallDomains(['app.example'], saved, run.deps)).rejects.toEqual(
      new ExitError(1),
    )
    for (const [origins, asked] of [
      [['other.example'], {}],
      [['app.example'], { destructive: true }],
    ] as const) {
      await expect(uninstallDomains(origins, { ...saved, ...asked }, run.deps)).rejects.toEqual(
        new ExitError(5),
      )
      expect(io.failure()).toMatchObject({
        error: 'OPERATION_MISMATCH',
        message: expect.stringContaining(
          `Operation ${RETRY} is the uninstall of app.example on ${TARGET.kernelIssuer} as ${IDENTITY}`,
        ),
      })
    }
    expect(run.requests).toHaveLength(1)
    expect(run.operations.held.size).toBe(1)
  })

  test('refused at once with a cause that proves nothing, it may have started and stays saved', async () => {
    const run = kernel(() =>
      answered(5001, 'SCHEMA_BACKEND_FAILED', { cause: 'RECORD_UNAVAILABLE' }),
    )
    const shown = await human(async () => {
      await expect(uninstallDomains(['app.example'], { yes: true }, run.deps)).rejects.toEqual(
        new ExitError(1),
      )
    })
    expect(shown.all).toContain(`  reason: SCHEMA_BACKEND_FAILED\n  cause: RECORD_UNAVAILABLE`)
    const [operation] = run.operations.held.keys()
    expect(shown.all).toContain(
      `Outcome unknown: the uninstall may have started under operation ${operation}.`,
    )
    expect(shown.all).toContain(
      `astrale domain uninstall app.example --yes --operation ${operation}`,
    )
    expect(shown.all).not.toMatch(/Not started|This call started nothing/u)
    expect(run.operations.held.size).toBe(1)
  })

  test('refused at once without a cause, or under an operation the person named, it may have started', async () => {
    const unknown = (operation: string) =>
      `Outcome unknown: the uninstall may have started under operation ${operation}.`
    const plain = kernel(() => answered(5001, 'SCHEMA_BACKEND_FAILED'))
    const first = await human(async () => {
      await expect(
        uninstallDomains(['app.example'], { yes: true, operation: RETRY }, plain.deps),
      ).rejects.toEqual(new ExitError(1))
    })
    expect(first.all).toContain(unknown(RETRY))
    // A cause stated under an operation the person named: a request sent elsewhere may use it.
    const named = kernel(() =>
      answered(5001, 'SCHEMA_BACKEND_FAILED', { cause: 'RECORD_UNAVAILABLE' }),
    )
    const elsewhere = await human(async () => {
      await expect(
        uninstallDomains(['app.example'], { yes: true, operation: RETRY }, named.deps),
      ).rejects.toEqual(new ExitError(1))
    })
    expect(elsewhere.all).toContain(unknown(RETRY))
    expect(elsewhere.all).not.toMatch(/Not started|This call started nothing/u)
    // A cause stated, but its operation was sent before: an Execution may stem from that send.
    const resent = kernel(
      () => lost,
      () => answered(5001, 'SCHEMA_BACKEND_FAILED', { cause: 'RECORD_UNAVAILABLE' }),
    )
    await expect(uninstallDomains(['app.example'], opts, resent.deps)).rejects.toEqual(
      new ExitError(1),
    )
    const operation = io.failure().operation as string
    const second = await human(async () => {
      await expect(
        uninstallDomains(['app.example'], { yes: true, operation }, resent.deps),
      ).rejects.toEqual(new ExitError(1))
    })
    expect(second.all).toContain(unknown(operation))
    expect(second.all).not.toContain('Not started')
  })

  test('an uninstall its Execution refused is worded by the cause it recorded', async () => {
    const error = {
      code: 'SCHEMA_UPGRADE_INCOMPATIBLE',
      message: 'Domain schema is incompatible.',
      details: { phase: 'upgrade', origin: 'kernel.astrale.ai', cause: 'KERNEL_RESERVED' },
    }
    const run = kernel(() => ({
      execution: 'execution-1',
      status: { state: 'failed', outcome: { kind: 'failed', error } },
    }))
    const shown = await human(async () => {
      await expect(uninstallDomains(['app.example'], { yes: true }, run.deps)).rejects.toEqual(
        new ExitError(2),
      )
    })
    expect(shown.all).toContain(
      "  Domain: kernel.astrale.ai\n  The Kernel's own Domain is never installed or uninstalled this way: remove it from the command.",
    )
    expect(shown.all).toContain('The uninstall ran and was refused')
  })

  test('a conflict with no saved request shows the recorded outcome, never a success', async () => {
    const run = kernel(() =>
      answered(4001, 'SCHEMA_OPERATION_CONFLICT', { operation: RETRY, execution: 'execution-9' }),
    )
    await expect(
      uninstallDomains(['app.example'], { ...opts, operation: RETRY }, run.deps),
    ).rejects.toEqual(new ExitError(5))
    expect(io.stdout).toBe('')
    expect(io.failure()).toMatchObject({
      hint:
        `Operation ${RETRY} is already recorded with another request, uninstall execution-9: ` +
        'it completed. Nothing was started now.',
      conflict: { execution: 'execution-9', outcome: { kind: 'completed' } },
      fresh: 'astrale domain uninstall app.example --yes -i staging',
    })
    expect(run.operations.held.size).toBe(0)
  })
})
