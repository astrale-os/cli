import { ResponseError } from '@astrale-os/sdk/client'
import { afterEach, beforeEach, expect, mock, test } from 'bun:test'

import type { CommandDefinition } from '../../program'

import {
  refusedForNow,
  routedDomain,
  type WireAnswer,
} from '../../__tests__/fixtures/routed-domain'
import { createPathCall } from '../../connection'
import { transportFailure } from '../../connection/__tests__/failure-fixtures'
import { ReportRefused } from '../../issues/submit'
import { captureProcess, ExitError, human } from './fixtures/process'

/** Each command's own action, over a real Session to a Domain; only what precedes its call is given. */
let wire: ReturnType<typeof routedDomain>
let answer: WireAnswer
const send = (path: string, input: unknown = {}) => wire.session.call(createPathCall(path, input))
const instance = () => send('@instance-1::admin.astrale.ai:class.Instance.method.any')

const instances = await import('../../lib/admin/instances')
mock.module('../../lib/admin/instances', () => ({
  ...instances,
  deleteOwnedInstance: instance,
  statusOwnedInstance: instance,
  statusManagedInvitation: instance,
  reconcileOwnedInvitation: instance,
}))
/** The failure of the read of the reports, when it fails. */
let unread: Error | undefined
const reporter = await import('../issue/session')
mock.module('../issue/session', () => ({
  ...reporter,
  withReporter: (_: unknown, action: (reporter: unknown) => unknown) =>
    action({
      issues: async () => {
        if (unread !== undefined) throw unread
        return {
          origin: 'issues.astrale.app',
          issues: [{ id: 'issue-1', reference: 'DEV-12' }],
        }
      },
      call: send,
    }),
}))

/** A report Admin refused while the request can still be accepted. */
let refusedReport: ReportRefused
const submit = await import('../../issues/submit')
mock.module('../../issues/submit', () => ({
  ...submit,
  submitIssue: async () => Promise.reject(refusedReport),
}))
const connection = await import('../../connection')
mock.module('../../connection', () => ({
  ...connection,
  withAdminClientSession: async (_: unknown, action: (connection: unknown) => unknown) =>
    action({ self: async () => ({ id: 'alice' }), target: { domainIssuer: 'https://admin.test' } }),
}))

const captured = captureProcess()
beforeEach(() => {
  answer = refusedForNow('SERVER_DRAINING')
  wire = routedDomain({ domain: () => answer })
})
afterEach(() => wire.session.close())

const CHECK = 'It may have run: check before repeating it.'
const commands = {
  delete: ['instance/delete', ['demo'], {}],
  edit: ['issue/edit', ['DEV-12'], { title: 'Another title' }],
  archive: ['issue/archive', ['DEV-12'], {}],
  report: ['issue/report', [undefined], { retry: '4a4c9a18-50f6-4d84-a7b7-2d83e3e45dc8' }],
  reconcile: ['instance/invitation/reconcile', ['@invitation-1'], {}],
  status: ['instance/status', ['demo'], {}],
  invitation: ['instance/invitation/status', ['@invitation-1'], {}],
  list: ['issue/list', [], {}],
  show: ['issue/show', ['DEV-12'], {}],
} as const

async function fails(name: keyof typeof commands) {
  const [module, args, options] = commands[name]
  const { default: command } = (await import(`../${module}.ts`)) as { default: CommandDefinition }
  const run = (machine: boolean) =>
    (command.action as (...args: unknown[]) => Promise<void>)(...args, {
      ...options,
      ...(machine ? { json: true } : {}),
    }).catch((error: unknown) => expect(error).toEqual(new ExitError(1)))
  const { all } = await human(() => run(false))
  captured.stderr = ''
  await run(true)
  return { lines: all.split('\n').map((line) => line.trim()), json: captured.failure() }
}

/** @evidence TEST-CLI-CONNECTION-PASSED-ON-REFUSAL-MAY-HAVE-RUN */
test.each([
  [
    'delete',
    'It may have run. Run the same command again: it continues a deletion under way, and finds no Instance once it is deleted.',
  ],
  ['edit', 'It may have run. Run the same command again: it writes the same text.'],
  [
    'archive',
    'It may have run. Run the same command again: a report already archived stays archived.',
  ],
  // A command that knows nothing more still says it.
  ['reconcile', CHECK],
] as const)('%s says that a refusal a Domain passed on may follow a run', async (name, said) => {
  const { lines, json } = await fails(name)
  expect(lines).toContain(said)
  expect(json).toMatchObject({ code: 5001, reason: { code: 'SERVER_DRAINING' }, hint: said })
  // Once for a person, once for --json: the CLI sent neither again.
  expect(wire.sends.domain).toBe(2)
})

test('a refusal declared undispatched and a definite one add nothing, and a read can be run again', async () => {
  for (const name of ['status', 'invitation'] as const) {
    expect((await fails(name)).json.hint).toBe(
      'This command only reads: it changed nothing, and you can run it again.',
    )
  }
  const ends: WireAnswer[] = [
    refusedForNow('SERVER_DRAINING', true, 10_000),
    { error: { code: 2004, message: 'Access denied.' } },
  ]
  for (const end of ends) {
    answer = end
    for (const name of ['delete', 'edit', 'archive', 'reconcile'] as const) {
      const { lines, json } = await fails(name)
      expect(lines.join('\n')).not.toContain('may have run')
      expect(json).not.toHaveProperty('hint')
    }
  }
})

test('reading the reports again is never advised against', async () => {
  const source = { source: 'https://admin.test', id: 'read' } as never
  const lost = { kind: 'invocation', delivery: 'unknown' } as const
  for (const failure of [
    new ResponseError(5002, 'Function outcome is unknown; do not retry automatically.', source),
    transportFailure('The connection closed.', 'receive', lost),
  ]) {
    unread = failure
    for (const name of ['list', 'show'] as const) {
      const { lines, json } = await fails(name)
      const again = 'This command only reads: it changed nothing, and you can run it again.'
      expect(lines).toContain(again)
      expect(lines.join('\n')).not.toMatch(/do not/iu)
      expect(json.hint).toBe(again)
    }
  }
  unread = undefined
})

test('a refused report that is kept reads as its refusal, then where it is and how to retry', async () => {
  const kept = 'The request is saved.'
  const reason = { code: 'PROJECT_ARCHIVED', details: {} }
  refusedReport = new ReportRefused(
    new ResponseError(
      4001,
      'The Project is archived.',
      { source: 'https://admin.test', id: 'report' } as ConstructorParameters<
        typeof ResponseError
      >[2],
      reason,
    ),
    kept,
  )
  const { lines, json } = await fails('report')
  expect(lines.join('\n')).toContain('RESPONSE_ERROR(4001): The Project is archived.')
  expect(lines).toContain('reason: PROJECT_ARCHIVED')
  expect(lines).toContain(kept)
  expect(json).toEqual({
    error: 'RESPONSE_ERROR',
    code: 4001,
    message: 'The Project is archived.',
    reason,
    hint: kept,
  })
})
