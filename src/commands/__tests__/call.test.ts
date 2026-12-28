import { issuer } from '@astrale-os/sdk/auth'
import { ResponseError } from '@astrale-os/sdk/client'
import { ClientSession } from '@astrale-os/sdk/client/session'
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ConnectionContext } from '../../connection'

import { refusedForNow, routedDomain } from '../../__tests__/fixtures/routed-domain'
import { transportFailure } from '../../connection/__tests__/failure-fixtures'
import { formatKernelError } from '../../connection/errors'
import { INSTALL_CAUSES } from '../../connection/install-causes'
import { callCommand, materializeCallResult } from '../call'
import { captureProcess, cliRuns, ExitError, human, runCli } from './fixtures/process'

describe('call command target and dry run', () => {
  /** Run `call` with a dry-run connection that resolves @self to alice and never dispatches. */
  async function call(target: string, params: string[], opts: Record<string, unknown>) {
    const run = { connections: 0, credential: undefined as unknown, rendered: undefined as unknown }
    const context = {
      self: async () => ({ id: 'alice' }),
      target: {},
      session: {
        async dispatch() {
          throw new Error('dry run must not dispatch')
        },
      },
    } as unknown as ConnectionContext
    await callCommand(target, params, opts, {
      async runKernelCommand(input) {
        run.connections += 1
        run.credential = input.credential
        if (opts.dryRun !== true) return
        await input.format?.(await input.fn(context), input.opts, true)
      },
      output: (value) => void (run.rendered = plainCall(value)),
    })
    return run
  }

  test('a dry run admits --data verbatim without a Kernel connection, @self included', async () => {
    const target = '/:shipment.example:function.dispatch'
    for (const data of ['{"reference":"SHIP-1"}', '{"owner":"@self"}']) {
      const run = await call(target, [], { dryRun: true, data, json: true })
      expect(run).toMatchObject({ connections: 0, rendered: { target, input: JSON.parse(data) } })
    }
  })

  test('a dry run resolves @self in key=value params inside the command session', async () => {
    const target = '/:shipment.example:function.dispatch'
    const run = await call(target, ['owner=@self'], { dryRun: true, json: true })
    expect(run).toEqual({
      connections: 1,
      credential: { principal: 'caller' },
      rendered: { target, input: { owner: '@alice' } },
    })
  })

  test('an ordinary call selects credentials for its executable Domain', async () => {
    const run = await call('@worker::services.example:class.Worker.method.logs', ['tail=1'], {
      json: true,
    })
    expect(run.credential).toMatchObject({ principal: 'callable' })
  })
})

function plainCall(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !('target' in value) || !('input' in value)) {
    return value
  }
  const target = value.target
  return {
    target: typeof target === 'object' && target !== null && 'raw' in target ? target.raw : target,
    input: value.input,
  }
}

describe('call command result lifetime', () => {
  /** @evidence TEST-CLI-CALL-DRAINS-STREAM-IN-CONNECTION-ACTION */
  test('drains a session-backed stream before returning it for presentation', async () => {
    let sessionOpen = true
    async function* stream() {
      for (const value of ['first', 'second']) {
        if (!sessionOpen) throw new Error('session closed before stream consumption')
        yield value
      }
    }

    const sessionStream = Object.assign(stream(), { async cancel() {} })
    const materialized = await materializeCallResult({
      kind: 'stream',
      invocation: { source: 'https://kernel.test' as never, id: 'test-stream' },
      stream: sessionStream,
    })
    sessionOpen = false

    expect(materialized).toEqual({ kind: 'stream', values: ['first', 'second'] })
    expect(Object.isFrozen(materialized)).toBe(true)
    if (materialized.kind !== 'stream') throw new Error('expected a materialized stream')
    expect(Object.isFrozen(materialized.values)).toBe(true)
  })

  test('drains streaming binary bytes before the command session closes', async () => {
    let sessionOpen = true
    async function* body() {
      for (const chunk of [new Uint8Array([1, 2]), new Uint8Array([3])]) {
        if (!sessionOpen) throw new Error('session closed before binary consumption')
        yield chunk
      }
    }

    const materialized = await materializeCallResult({
      kind: 'binary',
      invocation: { source: 'https://kernel.test' as never, id: 'test-binary' },
      value: {
        body: body(),
        mediaType: 'application/octet-stream',
        status: 206,
        headers: { 'content-range': 'bytes 0-2/3' },
      },
    })
    sessionOpen = false

    expect(materialized).toMatchObject({
      kind: 'binary',
      value: {
        mediaType: 'application/octet-stream',
        status: 206,
        headers: { 'content-range': 'bytes 0-2/3' },
      },
    })
    if (materialized.kind !== 'binary') throw new Error('expected materialized binary')
    expect([...materialized.value.body]).toEqual([1, 2, 3])
    expect(Object.isFrozen(materialized.value)).toBe(true)
  })
})

describe('call command input', () => {
  const captured = captureProcess()

  test.each([
    ['{"body":"before\\u0000after"}', 'Portable strings must not contain U+0000 at /body'],
    ['{"note":{"text":"\\ud800"}}', 'Expected a Unicode-scalar string at /note/text'],
  ])('refuses %s as caller input naming its path, before any connection', async (data, why) => {
    let connections = 0
    await expect(
      callCommand(
        '/:notes.example:function.save',
        [],
        { data, json: true },
        { runKernelCommand: async () => void (connections += 1), output: () => {} },
      ),
    ).rejects.toBeInstanceOf(ExitError)
    expect(captured.failure()).toEqual({
      error: 'INVALID_INPUT',
      message: `Call input cannot be sent: ${why}.`,
    })
    expect(connections).toBe(0)
  })
})

describe('call command durable answer', () => {
  const invocation = { source: 'https://kernel.example', id: 'call-1' }

  /** The outcome `call` hands to presentation for one Kernel answer. */
  async function outcome(answer: unknown) {
    const context = {
      target: { kernelIssuer: 'https://kernel.example' },
      credentialPrincipal: () => 'domain',
      session: { dispatch: async () => answer },
    } as unknown as ConnectionContext
    let result: unknown
    await callCommand(
      '/:jobs.example:function.hold',
      ['invoice=inv-1'],
      { json: true },
      {
        async runKernelCommand(input) {
          result = await input.fn(context)
        },
        output: () => {},
      },
    )
    return result
  }

  test('prints the receipt of the Execution a durable callable started', async () => {
    expect(await outcome({ kind: 'execution', invocation, execution: 'run-1' })).toEqual({
      kind: 'execution',
      receipt: {
        kind: 'astrale.execution',
        version: 2,
        id: 'run-1',
        kernel: 'https://kernel.example',
        origin: 'jobs.example',
        principal: 'domain',
      },
      replayed: false,
    })
  })

  test('a durable answer the Kernel marks a replay says so once; the receipt is unchanged', async () => {
    const answer = { kind: 'execution', invocation, execution: 'run-1', replayed: true }
    const replayed = (await outcome(answer)) as { readonly receipt: unknown }
    expect(replayed).toMatchObject({ replayed: true })
    expect(replayed.receipt).not.toHaveProperty('replayed')
    const context = {
      target: { kernelIssuer: 'https://kernel.example' },
      credentialPrincipal: () => 'domain',
      session: { dispatch: async () => answer },
    } as unknown as ConnectionContext
    const shown = await human(() =>
      callCommand(
        '/:jobs.example:function.hold',
        ['invoice=inv-1'],
        {},
        {
          async runKernelCommand(input) {
            await input.format!(await input.fn(context), {}, false)
          },
          output: () => {},
        },
      ),
    )
    expect(shown.lines).toContain(
      'This call was already recorded as run-1: the receipt names that Execution; nothing was recorded again.',
    )
  })

  /** What `call --wait` hands to presentation, and the waits it asked of the Execution. */
  async function waited(
    ended: () => Promise<unknown>,
    opts: Record<string, unknown> = {},
    target = '/:jobs.example:function.hold',
    {
      state = 'running',
      present = false,
      silent = false,
    }: { state?: string; present?: boolean; silent?: boolean } = {},
  ) {
    const waits: unknown[][] = []
    const context = {
      target: { kernelIssuer: 'https://kernel.example' },
      credentialPrincipal: () => 'domain',
      session: {
        dispatch: async () => ({ kind: 'execution', invocation, execution: 'run-1' }),
        execution: {
          result: async (...args: unknown[]) => {
            waits.push(args)
            return ended()
          },
          status: async () => ({ id: 'run-1', state }),
        },
      },
    } as unknown as ConnectionContext
    let result: unknown
    await callCommand(
      target,
      ['invoice=inv-1'],
      { json: true, wait: true, ...opts },
      {
        async runKernelCommand(input) {
          result = await input.fn(context)
          if (!present) return
          const write = process.stdout.write
          if (silent) process.stdout.write = (() => true) as typeof write
          try {
            await input.format!(result as never, { ...input.opts }, silent)
          } finally {
            process.stdout.write = write
          }
        },
        output: () => {},
      },
    )
    return { result, waits }
  }

  test('--wait answers a completed Execution with its value, waiting 110 s without --timeout', async () => {
    const { result, waits } = await waited(async () => ({ kind: 'completed', value: { held: 1 } }))
    expect(result).toEqual({ kind: 'value', value: { held: 1 } })
    expect(waits).toEqual([['run-1', { waitMs: 110_000 }, undefined]])
  })

  test('--timeout bounds the call and its wait together', async () => {
    const { waits } = await waited(async () => ({ kind: 'completed', value: 1 }), {
      timeout: '5000',
    })
    const [[, wait, options]] = waits as [[string, { waitMs: number }, { timeoutMs: number }]]
    expect(wait.waitMs).toBeGreaterThan(4_000)
    expect(wait.waitMs).toBeLessThanOrEqual(5_000)
    expect(options).toEqual({ timeoutMs: wait.waitMs })
  })

  test('--wait fails like a plain call once the Execution failed or was cancelled', async () => {
    const error = {
      code: 'INVOICE_LOCKED',
      message: 'Invoice inv-1 is locked.',
      details: { invoice: 'inv-1' },
    }
    await expect(waited(async () => ({ kind: 'failed', error }))).rejects.toMatchObject(error)
    await expect(waited(async () => ({ kind: 'cancelled' }))).rejects.toMatchObject({
      code: 'EXECUTION_CANCELLED',
    })
  })

  test('a wait that ends first keeps the receipt, and says whether the Execution runs', async () => {
    for (const [state, said] of [
      ['running', "Execution run-1 is still running: this command's wait (--timeout) ended first."],
      [
        'pending',
        "Execution run-1 has not started yet: the Kernel recorded it, and this command's wait (--timeout) ended first.",
      ],
    ] as const) {
      const pending = async () => {
        throw new ResponseError(4001 as never, 'Pending.', 'call-1' as never, {
          code: 'EXECUTION_PENDING',
          details: {},
        })
      }
      const exit = process.exit
      process.exit = ((code?: number) => {
        throw new ExitError(code)
      }) as typeof process.exit
      const { all } = await human(async () => {
        await expect(
          waited(pending, { timeout: '2500', json: false }, undefined, { state, present: true }),
        ).rejects.toEqual(new ExitError(75))
      }).finally(() => {
        process.exit = exit
      })
      expect(all).toContain(said)
      expect(all).toContain('astrale execution result receipt.json --wait')
      // A script reads the state on stderr: stdout is the receipt, a strict document.
      const written: string[] = []
      const write = process.stderr.write
      process.stderr.write = ((chunk: string) => written.push(chunk) > 0) as typeof write
      process.exit = ((code?: number) => {
        throw new ExitError(code)
      }) as typeof process.exit
      try {
        const opts = { timeout: '2500', instance: 'staging' }
        await expect(
          waited(pending, opts, undefined, { state, present: true, silent: true }),
        ).rejects.toEqual(new ExitError(75))
      } finally {
        process.stderr.write = write
        process.exit = exit
      }
      expect(JSON.parse(written.join(''))).toMatchObject({
        reason: { code: 'EXECUTION_PENDING' },
        execution: 'run-1',
        state,
        follow: 'astrale execution result receipt.json --wait -i staging',
        observe: 'astrale execution status receipt.json -i staging',
      })
    }
  })

  test('--wait goes on asking while the Execution it started has no run yet', async () => {
    let reads = 0
    const { result, waits } = await waited(async () => {
      reads += 1
      if (reads === 1) {
        throw new ResponseError(4001 as never, 'Pending.', 'call-1' as never, {
          code: 'EXECUTION_PENDING',
          details: {},
        })
      }
      return { kind: 'completed', value: { held: 1 } }
    })
    expect(result).toEqual({ kind: 'value', value: { held: 1 } })
    expect(waits).toHaveLength(2)
  })

  /** What a person and a machine read of the failure a call ended with. */
  async function failure(call: () => Promise<unknown>) {
    const error = await call().then(
      () => undefined,
      (thrown: unknown) => thrown,
    )
    const { all } = await human(() => formatKernelError(error, false))
    const written: string[] = []
    const write = process.stderr.write
    process.stderr.write = ((chunk: string) => written.push(chunk) > 0) as typeof write
    try {
      await formatKernelError(error, true)
    } finally {
      process.stderr.write = write
    }
    return { text: all, json: JSON.parse(written.join('')) as Record<string, unknown> }
  }
  const lost = transportFailure('The connection closed.', 'receive', {
    kind: 'invocation',
    delivery: 'unknown',
  })
  const unknown = new ResponseError(5002 as never, 'Outcome unknown.', 'call-1' as never, {
    code: 'FUNCTION_OUTCOME_UNKNOWN',
    details: {},
  })

  /** @evidence TEST-CLI-CALL-KEEPS-STARTED-EXECUTION */
  test('--wait keeps the Execution it started when its result cannot be read', async () => {
    for (const error of [lost, unknown]) {
      const { text, json } = await failure(() =>
        waited(
          async () => {
            throw error
          },
          { instance: 'staging' },
        ),
      )
      expect(text).toContain(
        'The Kernel recorded the call as run-1; this command could not read its outcome.',
      )
      expect(text).toContain(
        'Save it as receipt.json, then wait for it: astrale execution result receipt.json --wait -i staging',
      )
      expect(text).not.toContain('Delivery is unknown')
      expect(text).not.toContain('It may have run')
      expect(json).toMatchObject({
        execution: 'run-1',
        receipt: { kind: 'astrale.execution', id: 'run-1', kernel: 'https://kernel.example' },
      })
    }
  })

  test('a call whose answer is lost may have run; a refused one adds nothing', async () => {
    const failed = (error: unknown) =>
      failure(() =>
        callCommand(
          '/:jobs.example:function.hold',
          ['invoice=inv-1'],
          { json: true },
          {
            runKernelCommand: async (input) => {
              const session = { dispatch: async () => Promise.reject(error) }
              await input.fn({ session } as unknown as ConnectionContext)
            },
            output: () => {},
          },
        ),
      )
    for (const error of [lost, unknown]) {
      const { text, json } = await failed(error)
      expect(text).toContain('It may have run: check before repeating it.')
      expect(json.hint).toBe('It may have run: check before repeating it.')
    }
    const refused = await failed(
      new ResponseError(4001 as never, 'Busy.', 'call-1' as never, { code: 'BUSY', details: {} }),
    )
    expect(refused.text).not.toContain('It may have run')
    expect(refused.json).not.toHaveProperty('hint')
  })

  /** @evidence TEST-CLI-CALL-NOT-SENT */
  test('a call that failed before its send says so, and only then', async () => {
    const said = 'This command did not send the call.'
    const run = (
      session: unknown,
      opts: Parameters<typeof callCommand>[2] = {},
      before?: () => Promise<never>,
    ) =>
      failure(() =>
        callCommand(
          '/:jobs.example:function.hold',
          [],
          { json: true, data: '{}', ...opts },
          {
            runKernelCommand: async (input) => {
              try {
                await before?.()
                await input.fn({ session } as unknown as ConnectionContext)
              } catch (error) {
                notSentYet = input.unsent?.()
                throw error
              }
            },
            sleep: async () => {},
            output: () => {},
          },
        ),
      )
    let notSentYet: boolean | undefined
    // The session never opened: nothing was dispatched.
    await run({}, {}, async () => Promise.reject(lost))
    expect(notSentYet).toBe(true)
    // Dispatched, but it never left this machine.
    const unsent = transportFailure('Send failed.', 'send', {
      kind: 'invocation',
      delivery: 'not-sent',
    })
    const { text, json } = await run({ dispatch: async () => Promise.reject(unsent) })
    expect(notSentYet).toBe(false)
    expect(text).toContain(said)
    expect(json.hint).toBe(said)
    // Sent once and answered: only the call sent again was not.
    let sends = 0
    const again = await run(
      {
        dispatch: async () => {
          if (++sends > 1) throw unsent
          return { kind: 'value', value: { retryAfterMs: 1 } }
        },
      },
      { wait: true },
    )
    expect(sends).toBe(2)
    expect(again.text).not.toContain(said)
  })

  test(
    'the command itself says so when it fails before it opens a session',
    async () => {
      const home = mkdtempSync(join(tmpdir(), 'astrale-call-'))
      const args = ['call', '/:jobs.example:function.hold', '--url', 'http://127.0.0.1:1/api']
      const { exitCode, stderr } = await runCli(home, [...args, '--json'])
      expect(exitCode).toBe(1)
      expect(JSON.parse(stderr)).toMatchObject({
        error: 'NO_IDENTITY',
        hint: expect.stringMatching(/This command did not send the call\.$/u),
      })
    },
    cliRuns(1),
  )

  /** @evidence TEST-CLI-CALL-RUNS-A-REFUSED-FUNCTION-ONCE */
  test('a Function refused after its write is run once, and the command does not say success', async () => {
    let runs = 0
    const wire = routedDomain({
      domain: () => (++runs === 1 ? refusedForNow('SERVER_DRAINING') : { value: 'published' }),
    })
    const answered: unknown[] = []
    const { text, json } = await failure(() =>
      callCommand(
        '/:jobs.example:function.publish',
        [],
        { json: true, data: '{}' },
        {
          runKernelCommand: async (input) =>
            void answered.push(
              await input.fn({ session: wire.session } as unknown as ConnectionContext),
            ),
          output: () => {},
        },
      ),
    )
    expect(answered).toEqual([])
    expect(json).toMatchObject({ code: 5001, reason: { code: 'SERVER_DRAINING' } })
    expect(text).toContain('It may have run: check before repeating it.')
    expect(runs).toBe(1)
    wire.session.close()
  })

  test('a call the Kernel refused may have run, declared or not: it can be a durable one', async () => {
    for (const [from, declared, said] of [
      ['kernel', true, true],
      ['kernel', undefined, true],
      ['domain', true, false],
    ] as const) {
      const refusal = refusedForNow('SERVER_DRAINING', declared, 10_000)
      const wire = routedDomain({
        domain: () => refusal,
        ...(from === 'kernel' ? { kernel: () => refusal } : {}),
      })
      const { text } = await failure(() =>
        callCommand(
          '/:jobs.example:function.publish',
          [],
          { data: '{}' },
          {
            runKernelCommand: async (input) =>
              void (await input.fn({ session: wire.session } as unknown as ConnectionContext)),
            output: () => {},
          },
        ),
      )
      wire.session.close()
      expect([from, declared, text.includes('It may have run')]).toEqual([from, declared, said])
    }
  })

  /** `call` through a real Client session, whose transport alone is replaced by one refusal. */
  function refusedCall(target: string, error: Readonly<Record<string, unknown>>) {
    const session = new ClientSession({
      kernel: issuer.accept('https://kernel.example'),
      policy: { maximumRouteAgeMs: 60_000 },
      envelopeTransport: 'http',
      routeStore: { read: () => undefined, write: () => undefined },
      fetch: async (url, init) => {
        const { requestId } = JSON.parse(await new Response(init?.body).text())
        const response = new Response(JSON.stringify({ requestId, invocation, error }), {
          headers: {
            'cache-control': 'no-store',
            'content-type': 'application/vnd.astrale+json',
          },
        })
        Object.defineProperty(response, 'url', { value: String(url) })
        return response
      },
    })
    return failure(() =>
      callCommand(
        target,
        [],
        { json: true, data: '{"function":"job-1","cron":"0 8 * * 1"}' },
        {
          runKernelCommand: async (input) =>
            void (await input.fn({ session } as unknown as ConnectionContext)),
          output: () => {},
        },
      ),
    )
  }
  const denied = { code: 2004, message: 'Access denied.' }
  const notFound = { code: 3001, message: 'Callable was not found.' }
  const refusedSchedule = (cause: string, message: string) => ({
    code: 2004,
    message,
    data: { code: 'SCHEDULE_REFUSED', details: { cause } },
  })

  test('each refusal of Schedule.create says what to do, to a person and in --json', async () => {
    const refusals = [
      [
        refusedSchedule('NOT_DURABLE', 'Only a durable Function has a Schedule.'),
        'Only a durable Function (`execution: { durable: true }`) can be scheduled.',
      ],
      [
        refusedSchedule('NOT_SCHEDULABLE', 'The Function does not consent to runtime Schedules.'),
        'The Function does not consent to runtime Schedules: it needs `schedulable: { minInterval }`.',
      ],
      [
        denied,
        'This needs the Role `schedule.creator` (a grant on `Function.schedule` does not open `Schedule.create`), and the Function itself must admit your call: ask an administrator for what is missing.',
      ],
      [
        notFound,
        'Check that `function` is the ID of a Function, and that its identity is registered if it was created at runtime. If both hold, this Kernel may not have `Schedule.create`.',
      ],
    ] as const
    for (const [error, hint] of refusals) {
      const { text, json } = await refusedCall('/:kernel.astrale.ai:class.Schedule:create', error)
      const lines = text.split('\n').map((line) => line.trim())
      expect(lines).toContainEqual(
        expect.stringContaining(`RESPONSE_ERROR(${error.code}): ${error.message}`),
      )
      expect(lines.filter((line) => line === hint)).toHaveLength(1)
      expect(json).toEqual({
        error: 'RESPONSE_ERROR',
        code: error.code,
        message: error.message,
        ...('data' in error ? { reason: error.data } : {}),
        hint,
      })
    }
  })

  test('the same codes of another callable advise nothing about Schedule.create', async () => {
    for (const target of [
      '/:jobs.example:function.hold',
      '/:jobs.example:function.hold::kernel.astrale.ai:class.Function.method.schedule',
    ]) {
      for (const error of [denied, notFound]) {
        const { text, json } = await refusedCall(target, error)
        expect(text).not.toContain('Schedule.create')
        expect(json).toEqual({ error: 'RESPONSE_ERROR', ...error })
      }
    }
  })

  describe('the cause of a refusal is read for the install and uninstall operations alone', () => {
    const INSTALL = '/:kernel.astrale.ai:function.install'
    const UNINSTALL = '/:kernel.astrale.ai:function.uninstall'
    const OTHER = '/:jobs.example:function.hold'
    /** Every code a cause is read under, and a Schema code of a later Kernel. */
    const CODES = [...new Set(Object.values(INSTALL_CAUSES)), 'SCHEMA_OF_A_LATER_KERNEL']
    const CAUSES = [...Object.keys(INSTALL_CAUSES), 'CAUSE_OF_A_LATER_KERNEL']
    /** The members the wordings read, but the cause. */
    const STATED = {
      phase: 'release',
      path: '/domains/0',
      origin: 'crm.test',
      dependency: 'mail.test',
      deployment: 'dep-1',
      issue: 'issuer-changed',
      installedIssuer: 'https://old.test',
      replacementIssuer: 'https://new.test',
    }

    /** A call of `target` the Kernel refused at once with `code` and `details`. */
    const atOnce = (target: string, code: string, details: object, status = 1003) =>
      failure(() =>
        callCommand(
          target,
          [],
          { json: true, data: '{"domains":[{}]}' },
          {
            runKernelCommand: async (input) => {
              const refusal = new ResponseError(status as never, 'Refused.', 'call-1' as never, {
                code,
                details: details as never,
              })
              const session = { dispatch: async () => Promise.reject(refusal) }
              await input.fn({ session } as unknown as ConnectionContext)
            },
            output: () => {},
          },
        ),
      )
    /** A call of `target` whose Execution `call --wait` read failed with `code` and `details`. */
    const recorded = (target: string, code: string, details: object) =>
      failure(() =>
        waited(
          async () => ({ kind: 'failed', error: { code, message: 'Refused.', details } }),
          {},
          target,
        ),
      )

    test('another call prints what the same refusal without a cause prints, at once and recorded', async () => {
      for (const code of CODES) {
        const plain = await atOnce(OTHER, code, STATED)
        const ended = await recorded(OTHER, code, STATED)
        for (const cause of CAUSES) {
          const stated = { ...STATED, cause }
          const refused = await atOnce(OTHER, code, stated)
          expect(refused.text, `${code} ${cause}`).toBe(plain.text)
          // --json passes through what the Kernel stated, and adds the hint of no cause.
          expect(refused.json, `${code} ${cause}`).toEqual({
            ...plain.json,
            reason: { code, details: stated },
          })
          const failed = await recorded(OTHER, code, stated)
          expect(failed.text, `${code} ${cause}`).toBe(ended.text)
          expect(failed.json, `${code} ${cause}`).toEqual({ ...ended.json, details: stated })
        }
      }
    })

    test('a call of the install or uninstall operation is worded by its cause', async () => {
      const token = 'The deployment asks for a delivery token: install again with --token.'
      const details = { phase: 'release', path: '/domains/0', cause: 'TOKEN_REQUIRED' }
      for (const target of [INSTALL, UNINSTALL]) {
        const refused = await atOnce(target, 'SCHEMA_ARTIFACT_INVALID', details)
        expect(refused.text).toContain(`  Domain: /domains/0 in the request\n  ${token}`)
        expect(refused.json).toMatchObject({
          reason: { code: 'SCHEMA_ARTIFACT_INVALID', details },
          hint: token,
        })
        const failed = await recorded(target, 'SCHEMA_ARTIFACT_INVALID', details)
        expect(failed.text).toContain(`  ${token}\n  Execution run-1 ended failed.`)
        expect(failed.json).toMatchObject({ details, hint: 'Execution run-1 ended failed.' })
      }
    })

    test('an install operation refused at once may have run: only a proof says this call started nothing', async () => {
      const details = { cause: 'RECORD_UNAVAILABLE' }
      const store = 'The system store of this Instance did not answer: try again later.'
      const unknown = 'It may have run: check before repeating it.'
      const before =
        'This call started nothing; one sent before it under the same operation may have: check before repeating it.'
      for (const target of [INSTALL, UNINSTALL]) {
        // A request sent before under the same operation may have started it.
        for (const [code, stated, said] of [
          [5001, { cause: 'DEPLOYMENT_UNREACHABLE', path: '/domains/0' }, before],
          [5001, { path: '/domains/0' }, before],
          [5001, details, unknown],
          [5001, { cause: 'CAUSE_OF_A_LATER_KERNEL' }, unknown],
          [5001, {}, unknown],
          [5002, details, unknown],
        ] as const) {
          const refused = await atOnce(target, 'SCHEMA_BACKEND_FAILED', stated, code)
          expect(refused.text, `${target} ${code} ${JSON.stringify(stated)}`).toContain(said)
          expect(refused.text).not.toContain(
            said === before ? unknown : 'This call started nothing',
          )
        }
        const refused = await atOnce(target, 'SCHEMA_BACKEND_FAILED', details, 5001)
        expect(refused.text).toContain('cause: RECORD_UNAVAILABLE')
        expect(refused.text).not.toContain(store)
        expect(refused.json.hint).toBe(unknown)
      }
      const other = await atOnce(OTHER, 'SCHEMA_BACKEND_FAILED', details, 5001)
      expect(other.text).toContain(unknown)
      expect(other.text).not.toContain(store)
      expect(other.json.hint).toBe(unknown)
    })
  })

  test('an install operation of unknown outcome that names its Execution says how to read it', async () => {
    const answer = (target: string) =>
      failure(() =>
        callCommand(
          target,
          ['invoice=inv-1'],
          { json: true, instance: 'staging' },
          {
            runKernelCommand: async (input) => {
              const refusal = new ResponseError(
                5002 as never,
                'Function outcome is unknown; do not retry automatically.',
                'call-1' as never,
                { code: 'FUNCTION_OUTCOME_UNKNOWN', details: { execution: 'run-1' } },
              )
              const session = { dispatch: async () => Promise.reject(refusal) }
              await input.fn({ session } as unknown as ConnectionContext)
            },
            output: () => {},
          },
        ),
      )
    const observe = 'astrale execution status run-1 -i staging'
    const follow = 'astrale execution result run-1 --wait -i staging'
    const install = await answer('/:kernel.astrale.ai:function.install')
    expect(install.text).toContain(
      [
        '  The Kernel recorded it as run-1, and its run may have started: do not repeat it to learn its outcome.',
        `  Wait for it: ${follow}`,
        `  Read this run: ${observe}`,
      ].join('\n'),
    )
    expect(install.json).toMatchObject({ execution: 'run-1', observe, follow })
    // Another callable can relay the reason of a call it made itself.
    const other = await answer('/:jobs.example:function.hold')
    expect(other.text).toContain('It may have run: check before repeating it.')
    expect(other.json).not.toHaveProperty('execution')
  })

  test('keeps an id-shaped value a value', async () => {
    expect(await outcome({ kind: 'value', invocation, value: { id: 'run-1' } })).toEqual({
      kind: 'value',
      invocation,
      value: { id: 'run-1' },
    })
  })
})

describe('call --file', () => {
  const io = captureProcess()
  const FUNCTION = '/:sextant.so:function.importBalance'

  function file(name: string, content: string): string {
    const path = join(mkdtempSync(join(tmpdir(), 'astrale-call-file-')), name)
    writeFileSync(path, content)
    return path
  }

  /** Run `call` against a fake Kernel; the caller Session uploads and reads the declared input. */
  async function call(
    params: string[],
    opts: Record<string, unknown>,
    declared?: unknown,
    refusal?: Error,
  ) {
    const run = {
      connections: 0,
      callerSessions: 0,
      uploaded: [] as { bytes: string; mediaType: string }[],
      dispatched: undefined as unknown,
      error: undefined as unknown,
      rendered: undefined as unknown,
    }
    const caller = {
      session: {
        schema: {
          async bundle() {
            if (declared === undefined) throw new Error('no bundle')
            // The shape the Kernel Schema API answers, as `introspect --bundle` prints it.
            return { domain: { origin: 'sextant.so' }, bundle: declared }
          },
        },
        content: {
          async upload(body: Blob, options: { mediaType: string }) {
            if (refusal !== undefined) throw refusal
            run.uploaded.push({ bytes: await body.text(), mediaType: options.mediaType })
            const n = run.uploaded.length
            return {
              receipt: `receipt-${n}`,
              ref: { digest: `sha256:${'0'.repeat(64)}`, mediaType: options.mediaType, size: 1 },
              expiresAt: '2026-11-02T12:15:00.000Z',
            }
          },
        },
      },
    } as unknown as ConnectionContext
    const context = {
      self: async () => ({ id: 'alice' }),
      target: {},
      session: {
        async dispatch(request: { input: unknown }) {
          run.dispatched = request.input
          return { kind: 'value', value: { ok: true } }
        },
      },
    } as unknown as ConnectionContext
    await callCommand(FUNCTION, params, opts, {
      async runKernelCommand(input) {
        run.connections += 1
        try {
          await input.format?.(await input.fn(context), input.opts, true)
        } catch (error) {
          run.error = error
        }
      },
      output: (value) => void (run.rendered = plainCall(value)),
      async withCallerSession(_opts, _admin, action) {
        run.callerSessions += 1
        return action(caller)
      },
    })
    return run
  }

  test('uploads each file as the caller and puts its receipt at its field', async () => {
    const csv = file('tb.csv', 'a,b\n')
    const pdf = file('a.pdf', '%PDF')
    const run = await call(['fiscalYear=2026'], {
      json: true,
      file: [`balance=${csv}`, `/attachments/-=${pdf}`],
    })
    expect(run.error).toBeUndefined()
    expect(run.callerSessions).toBe(1)
    expect(run.uploaded).toEqual([
      { bytes: 'a,b\n', mediaType: 'text/csv' },
      { bytes: '%PDF', mediaType: 'application/pdf' },
    ])
    expect(run.dispatched).toEqual({
      fiscalYear: 2026,
      balance: 'receipt-1',
      attachments: ['receipt-2'],
    })
  })

  test('fills a nested field of --data', async () => {
    const run = await call([], {
      json: true,
      data: '{"operations":[{"props":{}}]}',
      file: [`/operations/0/props/content=${file('n.txt', 'x')}`],
    })
    expect(run.dispatched).toEqual({ operations: [{ props: { content: 'receipt-1' } }] })
  })

  test('an upload of unknown outcome says that the call was not sent', async () => {
    const busy = new ResponseError(5001 as never, 'At capacity.', 'upload-1' as never)
    const refused = (cause?: Error) =>
      new ResponseError(
        5002 as never,
        'Outcome unknown.',
        'upload-1' as never,
        undefined,
        cause === undefined ? undefined : { cause },
      )
    const lostUpload = transportFailure('The connection closed.', 'receive', {
      kind: 'invocation',
      delivery: 'unknown',
    })
    const path = file('tb.csv', 'a,b\n')
    for (const [refusal, last, cause] of [
      [refused(busy), 'At capacity.', 5001],
      [refused(lostUpload), 'The connection closed.', 5002],
      [refused(), 'Outcome unknown.', 5002],
    ] as const) {
      const run = await call([], { json: true, file: [`balance=${path}`] }, undefined, refusal)
      expect(run.dispatched).toBeUndefined()
      expect(run.error).toMatchObject({
        code: 'FILE_UPLOAD_UNCONFIRMED',
        message: `The upload of ${path} was not confirmed: ${last}`,
        hint: 'Run the same command again: the Kernel stores the same bytes once.',
        details: { code: cause },
      })
    }
    // The last attempt was refused for good: that refusal is told, as when it was the only one.
    const denied = new ResponseError(2004 as never, 'Access denied.', 'upload-1' as never)
    const refusedLast = await call(
      [],
      { json: true, file: [`balance=${path}`] },
      undefined,
      refused(denied),
    )
    expect(refusedLast.dispatched).toBeUndefined()
    expect(refusedLast.error).toBe(denied)
    const told = await call([], { json: true, file: [`balance=${path}`] }, undefined, busy)
    expect(told.error).toBe(busy)
  })

  test('a dry run shows a placeholder and uploads nothing', async () => {
    const csv = file('tb.csv', 'a,b\n')
    const run = await call([], { json: true, dryRun: true, data: '{}', file: [`balance=${csv}`] })
    expect(run).toMatchObject({
      connections: 0,
      callerSessions: 0,
      uploaded: [],
      rendered: { target: FUNCTION, input: { balance: `<receipt of ${csv}>` } },
    })
  })

  test('refuses a missing file and a field the params already fill before connecting', async () => {
    await expect(
      call([], { json: true, data: '{}', file: ['balance=./missing.csv'] }),
    ).rejects.toThrow(ExitError)
    expect(io.failure()).toMatchObject({ error: 'FILE_MISSING' })

    const csv = file('tb.csv', 'a')
    await expect(call(['balance=x'], { json: true, file: [`balance=${csv}`] })).rejects.toThrow(
      ExitError,
    )
    expect(io.failure()).toMatchObject({ error: 'FILE_INPUT_CONFLICT' })
  })

  test('checks a declared file field before uploading', async () => {
    const declared = sextantBundle({
      type: 'object',
      properties: {
        balance: {
          type: 'string',
          'x-astrale-value-kind': 'file',
          'x-astrale-file': { maxBytes: 3, mediaTypes: ['text/csv'] },
        },
      },
    })
    const tooLarge = await call(
      [],
      { json: true, data: '{}', file: [`balance=${file('tb.csv', 'abcd')}`] },
      declared,
    )
    expect(tooLarge.error).toMatchObject({ code: 'FILE_TOO_LARGE' })
    expect(tooLarge.uploaded).toEqual([])
    expect(tooLarge.dispatched).toBeUndefined()

    const wrongType = await call(
      [],
      { json: true, data: '{}', file: [`balance=${file('tb.pdf', 'ab')}`] },
      declared,
    )
    expect(wrongType.error).toMatchObject({ code: 'FILE_MEDIA_TYPE_REFUSED' })

    const fits = await call(
      [],
      { json: true, data: '{}', file: [`balance=${file('tb.csv', 'abc')}`] },
      declared,
    )
    expect(fits.error).toBeUndefined()
    expect(fits.dispatched).toEqual({ balance: 'receipt-1' })
  })
})

/** A published bundle as a Kernel that knows file fields serves it, never admitted here. */
function sextantBundle(input: unknown): unknown {
  return {
    format: 'astrale.domain.bundle',
    version: 1,
    root: {
      origin: 'sextant.so',
      functions: { importBalance: { input, output: { mode: 'value', schema: {} } } },
      classes: {},
    },
  }
}

describe('call command --wait on retryAfterMs', () => {
  /** Run one call against answers in order; report what it returned, dispatched and slept. */
  async function run(answers: readonly unknown[], opts: Record<string, unknown>) {
    const sent: unknown[] = []
    const slept: number[] = []
    const context = {
      target: { kernelIssuer: 'https://kernel.example' },
      credentialPrincipal: () => 'caller',
      session: {
        dispatch: async (request: unknown) => {
          sent.push(request)
          return { kind: 'value', value: answers[Math.min(sent.length, answers.length) - 1] }
        },
      },
    } as unknown as ConnectionContext
    let result: unknown
    await callCommand('/:services.example:function.retire', [], opts, {
      async runKernelCommand(input) {
        result = await input.fn(context)
      },
      output: () => {},
      sleep: async (ms) => void slept.push(ms),
    })
    return { result, calls: sent.length, slept }
  }

  const retiring = (retryAfterMs: number) => ({ kind: 'retiring', retryAfterMs })

  test('calls again after each retryAfterMs until the answer carries none', async () => {
    const outcome = await run([retiring(65), retiring(8), { kind: 'retired' }], {
      json: true,
      wait: true,
    })
    expect(outcome).toEqual({
      result: { kind: 'value', value: { kind: 'retired' } },
      calls: 3,
      slept: [65, 8],
    })
  })

  test('without --wait, retryAfterMs is printed as answered', async () => {
    const outcome = await run([retiring(65), { kind: 'retired' }], { json: true })
    expect(outcome).toMatchObject({ calls: 1, slept: [], result: { value: retiring(65) } })
  })

  test('a delay past --timeout ends the wait with the last answer', async () => {
    const outcome = await run([retiring(60_000), { kind: 'retired' }], {
      json: true,
      wait: true,
      timeout: '5000',
    })
    expect(outcome).toMatchObject({ calls: 1, slept: [], result: { value: retiring(60_000) } })
  })
})
