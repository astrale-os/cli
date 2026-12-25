import { issuer } from '@astrale-os/sdk/auth'
import { ClientSession } from '@astrale-os/sdk/client/session'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ConnectionContext } from '../../connection'

import { renderPendingResult } from '../../connection/errors'
import { pendingSentence } from '../../connection/outcome'
import { executionCommand, executionCommands } from '../execution'
import { human } from './fixtures/process'

const kernel = issuer.accept('https://kernel.example')
const receipt = {
  kind: 'astrale.execution',
  version: 2,
  id: 'execution-1',
  kernel,
  origin: 'jobs.example',
  principal: 'domain',
}
let directory: string
let file: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'astrale-observation-'))
  file = join(directory, 'receipt.json')
  await writeFile(file, JSON.stringify(receipt))
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

const status = {
  id: 'execution-1',
  function: 'function-1',
  version: `sha256:${'e'.repeat(64)}`,
  state: 'completed',
  createdAt: '2026-10-12T00:00:00Z',
  outcome: { kind: 'completed', value: 42 },
}

/** The Kernel's answer to a result read while it holds no outcome, no run existing yet included. */
const PENDING = {
  code: 4001,
  message: 'The Execution has not finished yet; ask again later.',
  data: { code: 'EXECUTION_PENDING', details: {} },
}

/**
 * A real Client session whose transport answers each Execution Method as the Kernel does. A result
 * read is answered pending at once, as while no run exists, for as long as `pending` holds.
 */
function executionSession(
  wire: unknown[],
  {
    pending = () => false,
    state = 'completed',
  }: {
    pending?: () => boolean
    /** `silent`: a status read is never answered. */ state?: string
  } = {},
) {
  return new ClientSession({
    kernel,
    policy: { maximumRouteAgeMs: 60000 },
    envelopeTransport: 'http',
    routeStore: { read: () => undefined, write: () => undefined },
    fetch: async (url, init) => {
      expect(String(url)).toBe(`${kernel}/invoke`)
      const body = JSON.parse(await new Response(init?.body).text())
      wire.push(body.call)
      const target: string =
        typeof body.call.target === 'string' ? body.call.target : body.call.target.callable
      const method = target.slice(target.lastIndexOf('.') + 1)
      if (method === 'status' && state === 'silent') {
        const { signal } = init!
        return new Promise<Response>((_resolve, reject) => {
          const stop = () => reject(signal!.reason)
          if (signal!.aborted) stop()
          else signal!.addEventListener('abort', stop)
        })
      }
      const result =
        method === 'result'
          ? { kind: 'completed', value: 42 }
          : method === 'signal'
            ? {}
            : state === 'completed'
              ? status
              : { ...status, state, outcome: undefined }
      const response = new Response(
        JSON.stringify({
          requestId: body.requestId,
          invocation: { source: kernel, id: 'read-1' },
          ...(method === 'result' && pending() ? { error: PENDING } : { result }),
        }),
        {
          headers: {
            'cache-control': 'no-store',
            'content-type': 'application/vnd.astrale+json',
          },
        },
      )
      Object.defineProperty(response, 'url', { value: String(url) })
      return response
    },
  })
}

const method = (name: string) => `@execution-1::kernel.astrale.ai:class.Execution.method.${name}`

test('a receipt file is read in the context it records, and each Method is sent once', async () => {
  const wire: unknown[] = []
  const session = executionSession(wire)
  const results: unknown[] = []
  const send = async (...args: Parameters<typeof executionCommand>) => {
    const command = await executionCommand(...args)
    expect(command.credential).toMatchObject({ principal: 'execution', receipt })
    // No identity is inferred from the receipt. The normal connection layer selects the default.
    expect(command.opts).not.toHaveProperty('as')
    results.push(await command.fn({ session } as ConnectionContext))
  }
  try {
    await send('status', file, { url: kernel, json: true })
    await send('result', file, { url: kernel, json: true })
    await send('result', file, { url: kernel, json: true, wait: true })
    await send('result', file, { url: kernel, json: true, wait: true, timeout: '5000' })
    await send('cancel', file, { url: kernel })
    await send('resume', file, { url: kernel })
    await send('signal', file, { url: kernel, value: '{"by":"billing"}' }, 'approval')
    await send('signal', file, { url: kernel }, 'consent')
    expect(wire).toEqual([
      { target: method('status'), input: {} },
      // Without --wait a result read answers at once: a wait of 0.
      { target: method('result'), input: { waitMs: 0 } },
      // --wait waits 110 s, or what --timeout bounds, less the time its answer takes.
      { target: method('result'), input: { waitMs: expect.any(Number) } },
      { target: method('result'), input: { waitMs: expect.any(Number) } },
      { target: method('cancel'), input: {} },
      { target: method('resume'), input: {} },
      { target: method('signal'), input: { name: 'approval', value: { by: 'billing' } } },
      // Without --value the promise resolves with null.
      { target: method('signal'), input: { name: 'consent', value: null } },
    ])
    const waits = wire.slice(2, 4).map((sent) => (sent as { input: { waitMs: number } }).input)
    expect(waits[0]!.waitMs).toBeGreaterThan(100_000)
    expect(waits[0]!.waitMs).toBeLessThanOrEqual(110_000)
    expect(waits[1]!.waitMs).toBeGreaterThan(2_000)
    expect(waits[1]!.waitMs).toBeLessThanOrEqual(5_000)
    expect(results.slice(0, 6)).toMatchObject([
      { id: 'execution-1', state: 'completed' },
      { kind: 'completed', value: 42 },
      { kind: 'completed', value: 42 },
      { kind: 'completed', value: 42 },
      { id: 'execution-1', state: 'completed' },
      { id: 'execution-1', state: 'completed' },
    ])
    expect(results.slice(6)).toEqual([
      { execution: 'execution-1', signal: 'approval', accepted: true },
      { execution: 'execution-1', signal: 'consent', accepted: true },
    ])
  } finally {
    session.close()
  }
})

/** @evidence TEST-CLI-CONNECTION-WAIT-BEFORE-THE-RUN */
test('--wait goes on asking while no run exists, and answers the outcome once it ran', async () => {
  const wire: { readonly input: { readonly waitMs: number } }[] = []
  // The Kernel starts the run on its next pass: until then it answers at once, whatever the wait.
  const session = executionSession(wire, { pending: () => wire.length < 3 })
  const command = await executionCommand('result', 'execution-1', { wait: true, timeout: '20000' })
  try {
    expect(await command.fn({ session } as ConnectionContext)).toEqual({
      kind: 'completed',
      value: 42,
    })
  } finally {
    session.close()
  }
  // Each read asks for what is left of --timeout, never for a wait of its own.
  const waits = wire.map(({ input }) => input.waitMs)
  expect(waits).toHaveLength(3)
  expect(waits[1]!).toBeLessThan(waits[0]!)
  expect(waits[2]!).toBeLessThan(waits[1]!)
})

test.each([
  ['pending', 'has not started yet: the Kernel recorded it, and'],
  ['running', 'is still running:'],
  ['paused', 'has not ended yet:'],
  // Its status is not answered: the read ends all the same, and claims no state.
  ['silent', 'has not ended yet:'],
])('a wait that ends on a %s Execution says so', async (state, said) => {
  const session = executionSession([], { pending: () => true, state })
  const { fn, pending } = await executionCommand('result', 'execution-1', {
    instance: 'app',
    wait: true,
    timeout: '3500',
  })
  const began = Date.now()
  const error = await fn({ session } as ConnectionContext).then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  session.close()
  // It waited: all of --timeout but the time an answer takes to come back.
  expect(Date.now() - began).toBeGreaterThanOrEqual(1_490)
  expect(Date.now() - began).toBeLessThan(3_900)
  const { all } = await human(() => renderPendingResult(error as never, pending!, false))
  for (const line of [
    `Execution execution-1 ${said} this command's wait (--timeout) ended first.`,
    'Wait for it: astrale execution result execution-1 --wait -i app',
    'Read its status: astrale execution status execution-1 -i app',
  ]) {
    expect(all).toContain(line)
  }
})

test('an Execution that expired while it was waited for is said expired, with no claim that it ran', async () => {
  for (const waited of [true, false]) {
    expect(pendingSentence('execution-1', 'expired', waited)).toBe(
      'Execution execution-1 is expired: nothing runs it now, and the Kernel holds no outcome of it.',
    )
  }
})

test('without --wait, a read before the run exists answers at once that it has not started', async () => {
  const wire: unknown[] = []
  const session = executionSession(wire, { pending: () => true, state: 'pending' })
  const { fn, pending } = await executionCommand('result', 'execution-1', { instance: 'app' })
  const error = await fn({ session } as ConnectionContext).catch((thrown: unknown) => thrown)
  session.close()
  expect(wire).toHaveLength(2)
  const { all } = await human(() => renderPendingResult(error as never, pending!, false))
  expect(all).toContain(
    'Execution execution-1 has not started yet: the Kernel recorded it, and this read did not wait (--wait).',
  )
})

/** @evidence TEST-CLI-CONNECTION-STATUS-READ-IS-BOUNDED */
test('a read that does not wait never waits for a status the Kernel does not answer', async () => {
  for (const [opts, bound] of [
    [{}, 2_600],
    [{ timeout: '800' }, 1_300],
  ] as const) {
    const session = executionSession([], { pending: () => true, state: 'silent' })
    const { fn } = await executionCommand('result', 'execution-1', opts)
    const began = Date.now()
    const error = await fn({ session } as ConnectionContext).catch((thrown: unknown) => thrown)
    expect(Date.now() - began).toBeLessThan(bound)
    session.close()
    expect(error).toMatchObject({ refusal: { reason: { code: 'EXECUTION_PENDING' } } })
    expect(error).not.toHaveProperty('state', expect.any(String))
  }
}, 20_000)

test('an Execution that ended between the last read and its status answers its outcome', async () => {
  const session = executionSession([], { pending: () => true })
  const { fn } = await executionCommand('result', 'execution-1', {})
  try {
    expect(await fn({ session } as ConnectionContext)).toEqual({ kind: 'completed', value: 42 })
  } finally {
    session.close()
  }
})

test('an Execution ID is reached as the caller itself, explicit credentials included', async () => {
  for (const opts of [{ instance: 'app' }, { creds: 'opaque' }, { anonymous: true }]) {
    const command = await executionCommand('cancel', 'execution-1', opts)
    expect(command.credential).toEqual({ principal: 'caller' })
    expect(command.label).toBe('Execution cancel: execution-1')
  }
})

test('a result read names the commands that follow its Execution while it still runs', async () => {
  const read = await executionCommand('result', file, { instance: 'app' })
  expect(read.pending).toEqual<unknown>({
    execution: 'execution-1',
    follow: `astrale execution result ${file} --wait -i app`,
    observe: `astrale execution status ${file} -i app`,
    waited: false,
  })
  expect(
    (await executionCommand('result', 'execution-1', { instance: 'app', wait: true })).pending,
  ).toEqual<unknown>({
    execution: 'execution-1',
    follow: 'astrale execution result execution-1 --wait -i app',
    observe: 'astrale execution status execution-1 -i app',
    waited: true,
  })
  // The follow-ups keep the authentication mode; an explicit credential is never printed.
  expect(
    (await executionCommand('result', 'execution-1', { instance: 'app', creds: 'secret-token' }))
      .pending,
  ).toMatchObject({
    follow: "astrale execution result execution-1 --wait -i app --creds '<credential>'",
    observe: "astrale execution status execution-1 -i app --creds '<credential>'",
  })
  expect(
    (await executionCommand('result', 'execution-1', { instance: 'app', anonymous: true })).pending,
  ).toMatchObject({ observe: 'astrale execution status execution-1 -i app --anonymous' })
  for (const method of ['status', 'cancel', 'resume'] as const) {
    expect(await executionCommand(method, file, { instance: 'app' })).not.toHaveProperty('pending')
  }
})

test('invalid waits, values, addresses, files and receipt credential overrides fail before connection', async () => {
  for (const timeout of ['-1', 'NaN', '1.5', '0']) {
    await expect(executionCommand('result', file, { wait: true, timeout })).rejects.toMatchObject({
      code: 'INVALID_FLAG',
    })
  }
  await expect(executionCommand('signal', file, { value: '{by:' }, 'approval')).rejects.toThrow(
    '--value must be a JSON value.',
  )
  await expect(executionCommand('status', join(directory, 'absent'), {})).rejects.toThrow(
    'Expected an Execution ID or the file of an execution receipt.',
  )
  // `receipt.json` is a valid Node ID: a missing receipt is still a missing file.
  await expect(executionCommand('status', 'receipt.json', {})).rejects.toThrow(
    'No receipt file at receipt.json.',
  )
  await writeFile(file, 'private malformed value')
  await expect(executionCommand('status', file, {})).rejects.toThrow(
    'The execution receipt file must contain valid JSON.',
  )
  await writeFile(file, JSON.stringify(receipt))
  for (const opts of [{ creds: 'opaque' }, { anonymous: true }]) {
    await expect(executionCommand('status', file, opts)).rejects.toMatchObject({
      code: 'EXECUTION_IDENTITY_REQUIRED',
    })
  }
})

test('the execution group offers status, result, cancel, resume and signal, never force or delete', () => {
  expect(executionCommands.map(({ name }) => name)).toEqual([
    'status',
    'result',
    'cancel',
    'resume',
    'signal',
  ])
  expect(
    executionCommands
      .flatMap(({ options }) => options ?? [])
      .some(({ flags }) => flags.includes('--force')),
  ).toBe(false)
})

test.each(['caller', 'domain'])(
  'real CLI stdout receipt roundtrip uses production credential selection (%s)',
  async (mode) => {
    const observed = join(directory, 'observed.jsonl')
    const invoke = async (args: string[]) => {
      const child = Bun.spawn(
        [process.execPath, join(import.meta.dir, 'fixtures/execution-cli.ts'), ...args],
        {
          env: {
            ...process.env,
            ASTRALE_HOME: directory,
            EXECUTION_FIXTURE_MODE: mode,
            EXECUTION_FIXTURE_OBSERVED: observed,
          },
          stdout: 'pipe',
          stderr: 'pipe',
        },
      )
      const [code, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      expect(code, stderr + stdout).toBe(0)
      return stdout
    }
    const flags = ['--url', kernel, '--as', 'alice', '--json']
    const stdout = await invoke(['call', '/:jobs.example:function.durable', ...flags])
    expect(JSON.parse(stdout)).toMatchObject({
      kind: 'astrale.execution',
      id: 'execution-1',
      principal: mode,
    })
    // Use the exact command stdout bytes, not JSON.stringify of the in-memory value.
    await writeFile(file, stdout)
    const startEvents = (await Bun.file(observed).text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    expect(startEvents.some((event) => event.kind === 'exchange')).toBe(mode === 'domain')
    await writeFile(observed, '')
    expect(JSON.parse(await invoke(['execution', 'status', file, ...flags]))).toMatchObject({
      id: 'execution-1',
      state: 'completed',
      outcome: { kind: 'completed', value: 42 },
    })
    expect(JSON.parse(await invoke(['execution', 'result', file, '--wait', ...flags]))).toEqual({
      kind: 'completed',
      value: 42,
    })
    const events = (await Bun.file(observed).text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const observations = events.filter(
      (event) => typeof event.target === 'string' && event.target.includes('class.Execution'),
    )
    expect(observations.map((event) => event.principal)).toEqual([mode, mode])
    if (mode === 'caller') {
      // A caller receipt reconstructs its context locally: only the two observations reach a server.
      expect(events).toEqual(observations)
    } else {
      expect(events.filter((event) => event.input?.kind === 'inspect')).toHaveLength(2)
    }
  },
)

test('real CLI operates an Execution by its ID as the caller, with no Domain exchange', async () => {
  const observed = join(directory, 'observed.jsonl')
  const invoke = async (args: string[]) => {
    const child = Bun.spawn(
      [process.execPath, join(import.meta.dir, 'fixtures/execution-cli.ts'), ...args],
      {
        env: { ...process.env, ASTRALE_HOME: directory, EXECUTION_FIXTURE_OBSERVED: observed },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    )
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(code, stderr + stdout).toBe(0)
    return JSON.parse(stdout)
  }
  const flags = ['--url', kernel, '--as', 'alice', '--json']
  expect(await invoke(['execution', 'cancel', 'execution-1', ...flags])).toMatchObject({
    id: 'execution-1',
    state: 'completed',
  })
  expect(
    await invoke([
      'execution',
      'signal',
      'execution-1',
      'approval',
      '--value',
      '{"by":"billing"}',
      ...flags,
    ]),
  ).toEqual({ execution: 'execution-1', signal: 'approval', accepted: true })
  const events = (await Bun.file(observed).text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  // An ID needs no receipt context: only the two Methods reach a server, as the caller.
  expect(events).toEqual([
    {
      kind: 'invoke',
      target: '@execution-1::kernel.astrale.ai:class.Execution.method.cancel',
      input: {},
      principal: 'caller',
    },
    {
      kind: 'invoke',
      target: '@execution-1::kernel.astrale.ai:class.Execution.method.signal',
      input: { name: 'approval', value: { by: 'billing' } },
      principal: 'caller',
    },
  ])
})

test('a result read before the Execution ended is still running: exit 75 and what follows it', async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, 'fixtures/execution-cli.ts'),
      'execution',
      'result',
      file,
      '--url',
      kernel,
      '--as',
      'alice',
    ],
    {
      env: {
        ...process.env,
        ASTRALE_HOME: directory,
        EXECUTION_FIXTURE_MODE: 'domain',
        EXECUTION_FIXTURE_PENDING: '1',
        EXECUTION_FIXTURE_OBSERVED: join(directory, 'observed.jsonl'),
      },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  // A redirected stdout is machine output: one JSON document on stderr.
  expect(code, stderr + stdout).toBe(75)
  expect(JSON.parse(stderr)).toMatchObject({
    execution: 'execution-1',
    state: 'pending',
    follow: `astrale execution result ${file} --wait --url ${kernel} --as alice`,
    observe: `astrale execution status ${file} --url ${kernel} --as alice`,
    reason: { code: 'EXECUTION_PENDING' },
  })
})

test('production openConnection accessor follows stale remote issuer recovery to caller', async () => {
  const observed = join(directory, 'observed.jsonl')
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, 'fixtures/execution-cli.ts'), 'probe-stale'],
    {
      env: {
        ...process.env,
        ASTRALE_HOME: directory,
        EXECUTION_FIXTURE_MODE: 'stale',
        EXECUTION_FIXTURE_OBSERVED: observed,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  expect(code, stderr + stdout).toBe(0)
  expect(JSON.parse(stdout)).toEqual({ unavailable: true, principal: 'caller' })
  const events = (await Bun.file(observed).text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  expect(events.some((event) => event.kind === 'discovery')).toBe(true)
  expect(events.some((event) => event.input?.kind === 'inspect')).toBe(true)
  expect(events.at(-1)).toMatchObject({ principal: 'caller' })
})

test('production SessionAuth propagates observation principal refusal before Execution dispatch', async () => {
  const observed = join(directory, 'observed.jsonl')
  const child = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, 'fixtures/execution-cli.ts'),
      'execution',
      'status',
      file,
      '--url',
      kernel,
      '--as',
      'alice',
      '--json',
    ],
    {
      env: {
        ...process.env,
        ASTRALE_HOME: directory,
        EXECUTION_FIXTURE_MODE: 'changed',
        EXECUTION_FIXTURE_OBSERVED: observed,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  expect(code, stderr + stdout).toBe(1)
  expect(stdout).toBe('')
  expect(JSON.parse(stderr)).toMatchObject({ error: 'EXECUTION_PRINCIPAL_CHANGED' })
  const events = (await Bun.file(observed).text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  expect(events.filter((event) => event.input?.kind === 'inspect')).toHaveLength(2)
  expect(
    events.some(
      (event) =>
        typeof event.target === 'object' && event.target.callable?.includes('class.Execution'),
    ),
  ).toBe(false)
})
