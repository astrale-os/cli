import { issuer } from '@astrale-os/sdk/auth'
import { NodeId } from '@astrale-os/sdk/graph/node'
import { Path } from '@astrale-os/sdk/graph/path'
import { expect, test } from 'bun:test'

import type { ConnectionContext } from '../../connection'

import { acceptExecutionReceipt, parseExecutionReceipt } from '../../connection/execution'
import { CAUSE_WORDING } from '../../connection/reasons'
import { present } from '../../lib/terminal/output'
import { executionCommand, executionReceipt } from '../execution'

function context(principal: () => string = () => 'domain') {
  return {
    target: { kernelIssuer: issuer.accept('https://kernel.example') },
    credentialPrincipal: principal,
  } as unknown as ConnectionContext
}
const started = NodeId('execution-1')

test('a started Execution yields a nonsecret portable receipt across JSON round trips', () => {
  const receipt = executionReceipt(
    context(),
    Path.parse('/:jobs.example:function.durable'),
    started,
  )
  const wire = JSON.parse(JSON.stringify(receipt))
  expect(wire).toEqual({
    kind: 'astrale.execution',
    version: 2,
    id: 'execution-1',
    kernel: 'https://kernel.example',
    origin: 'jobs.example',
    principal: 'domain',
  })
  expect(acceptExecutionReceipt(wire)).toEqual(receipt)
})

test('the receipt records the selected credential principal and the declaring Domain of a method', () => {
  const receipt = executionReceipt(
    context(() => 'caller'),
    Path.parse('@job::jobs.example:class.Job.method.complete'),
    started,
  )
  expect(receipt).toMatchObject({ origin: 'jobs.example', principal: 'caller' })
})

test('receipt rejects earlier versions, unknown fields and path-shaped origins', () => {
  const receipt = executionReceipt(
    context(),
    Path.parse('/:jobs.example:function.durable'),
    started,
  )
  for (const changes of [
    { version: 1 },
    { caller: 'alice' },
    { id: '@execution-1' },
    { credential: 'not-accepted' },
    { origin: 'jobs.example:function.durable' },
    { kernel: 'not-an-issuer' },
    { kernel: 'https://kernel.example/' },
    { kernel: 'https://KERNEL.example' },
    { kernel: 'https://kernel.example:443' },
  ]) {
    expect(() => acceptExecutionReceipt({ ...receipt, ...changes })).toThrow()
  }
})

test('an unrecordable start context retains only the Execution ID and forbids a second call', () => {
  const failure = () => {
    throw new Error('private failure details')
  }
  for (const [ctx, path] of [
    [context(failure), Path.parse('/:jobs.example:function.durable')],
    [context(), Path.parse('@durable-function')],
  ] as const) {
    expect(() => executionReceipt(ctx, path, started)).toThrow(
      expect.objectContaining({
        code: 'EXECUTION_RECEIPT_INVALID',
        message:
          'The Kernel recorded the call as Execution execution-1, but its observation receipt could not be constructed.',
        hint: 'Retain Execution ID execution-1 and reconstruct its receipt from the initiating context. Do not call again.',
      }),
    )
  }
})

test('invalid receipts are rejected without echoing their contents', () => {
  expect(() => parseExecutionReceipt('private-content-not-json')).toThrow(
    'The execution receipt file must contain valid JSON.',
  )
  const receipt = executionReceipt(
    context(),
    Path.parse('/:jobs.example:function.durable'),
    started,
  )
  try {
    acceptExecutionReceipt({ ...receipt, id: 'private input: not a NodeId' })
    throw new Error('expected invalid receipt')
  } catch (error) {
    expect(String(error)).toBe('TypeError: Expected an astrale.execution version 2 receipt.')
    expect(error).not.toHaveProperty('input')
  }
})

/** What `execution <method>` prints of the status or result `answer`, as its command presents it. */
async function printed(method: 'status' | 'result', answer: unknown): Promise<string> {
  const command = await executionCommand(method, 'execution-1', { format: 'yaml' })
  const session = { execution: { status: async () => answer, result: async () => answer } }
  const result = await command.fn({ session } as unknown as ConnectionContext)
  let written = ''
  const write = process.stdout.write
  process.stdout.write = ((chunk: string) => (written += chunk).length > 0) as typeof write
  try {
    present(result, command.opts)
  } finally {
    process.stdout.write = write
  }
  return written
}

test('the status of a failed install shows the failure the Kernel recorded, as it recorded it', async () => {
  const error = {
    code: 'SCHEMA_ARTIFACT_INVALID',
    message: 'Domain schema is invalid.',
    details: { phase: 'release', path: '/domains/0', cause: 'TOKEN_REQUIRED' },
  }
  const outcome = { kind: 'failed', error }
  const status = {
    id: 'execution-1',
    function: 'install-function',
    version: `sha256:${'0'.repeat(64)}`,
    state: 'failed',
    createdAt: '2026-12-19T10:00:00.000Z',
    detail: { phase: 'rejected', class: 'install' },
    outcome,
  }
  const token = CAUSE_WORDING.TOKEN_REQUIRED(error.details, undefined).hint!
  for (const [method, answer] of [
    ['status', status],
    ['result', outcome],
  ] as const) {
    const text = await printed(method, answer)
    expect(text).toContain('code: SCHEMA_ARTIFACT_INVALID')
    expect(text).toContain('cause: TOKEN_REQUIRED')
    expect(text).not.toContain(token)
  }
})

test('the status of a repair session shows the code its last attempt was interrupted with', async () => {
  const status = {
    id: 'execution-1',
    function: 'install-function',
    version: `sha256:${'0'.repeat(64)}`,
    state: 'waiting',
    createdAt: '2026-12-19T10:00:00.000Z',
    detail: {
      phase: 'awaiting',
      instance: 'repair',
      command: 2,
      report: {
        attempt: 1,
        destination: 'target',
        result: 'interrupted',
        reason: 'SCHEMA_BACKEND_FAILED',
      },
    },
  }
  const text = await printed('status', status)
  expect(text).toContain('result: interrupted')
  expect(text).toContain('reason: SCHEMA_BACKEND_FAILED')
  // No sentence of a cause: the attempt states none.
  for (const wording of Object.values(CAUSE_WORDING)) {
    const { hint } = wording({}, undefined)
    if (hint !== undefined) expect(text).not.toContain(hint)
  }
})
