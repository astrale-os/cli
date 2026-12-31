import { ResponseError } from '@astrale-os/sdk/client'
import { describe, expect, spyOn, test } from 'bun:test'
import { stripVTControlCharacters } from 'node:util'

import { formatKernelError } from '../../connection/errors'
import { failureExitCode } from '../../connection/installation-result'
import { AstraleError } from '../../errors'
import logs, {
  acceptJournalPage,
  buildJournalInput,
  followLogs,
  logsCommand,
  readInvocation,
  readLogs,
  reportJournalGap,
  selectCallerRecords,
} from '../logs'

/** The issuer of the Instance every fake Kernel below answers for. */
const INSTANCE_ISSUER = 'https://instance.test'

describe('buildJournalInput', () => {
  /** @evidence TEST-CLI-LOGS-MAPS-EXACT-JOURNAL-INPUT */
  test('maps flags to the current public journal syscall contract', () => {
    expect(
      buildJournalInput({
        topic: 'function.invoke',
        topicPrefix: 'security.',
        principal: 'caller',
        since: '2026-08-10T00:00:00Z',
        until: '2026-08-11T00:00:00Z',
        cursor: 'opaque-next',
        limit: '50',
      }),
    ).toEqual({
      topics: { exact: ['function.invoke'], prefixes: ['security.'] },
      principal: 'caller',
      since: '2026-08-10T00:00:00.000Z',
      until: '2026-08-11T00:00:00.000Z',
      cursor: 'opaque-next',
      limit: 50,
    })
  })

  test.each([
    ['2026-09-08T19:40:00.1200Z', '2026-09-08T19:40:00.120Z'],
    ['2024-03-01T00:30:00+01:00', '2024-02-29T23:30:00.000Z'],
  ])('canonicalizes both bounds without changing the instant: %s', (input, canonical) => {
    expect(buildJournalInput({ since: input, until: input })).toEqual({
      since: canonical,
      until: canonical,
      limit: 200,
    })
    expect(Date.parse(canonical)).toBe(Date.parse(input))
  })

  test.each(['2025-02-29T00:00:00Z', '2026-09-08T19:40:00', '2026-09-08T19:40:00.1234Z'])(
    'rejects invalid or unrepresentable bounds: %s',
    (input) => {
      expect(() => buildJournalInput({ since: input })).toThrow('--since')
      expect(() => buildJournalInput({ until: input })).toThrow('--until')
    },
  )

  test.each([
    [{ since: '2026-01-01T00:00:00Z', until: '1999-01-01T00:00:00Z' }, '--since'],
    [{ cursor: 'junk' }, '--cursor'],
    [{ limit: '0' }, '--limit'],
    [{ limit: 'all' }, '--limit'],
  ])('rejects %j before any journal read', (opts, flag) => {
    expect(() => buildJournalInput(opts)).toThrow(flag)
  })

  test('selects one Invocation under the issuer of the Instance read, and only with it', () => {
    expect(buildJournalInput({ invocation: ' inv-1 ' }, INSTANCE_ISSUER)).toEqual({
      invocation: { source: INSTANCE_ISSUER, id: 'inv-1' },
      limit: 200,
    })
    expect(buildJournalInput({ invocation: 'inv-1' })).toEqual({ limit: 200 })
  })

  test.each(['', 'inv 1', 'inv/1', 'x'.repeat(256)])('rejects the Invocation ID %j', (id) => {
    expect(() => buildJournalInput({ invocation: id }, INSTANCE_ISSUER)).toThrow(
      '--invocation must be an Invocation ID',
    )
  })

  /** @evidence TEST-CLI-LOGS-CALLER-NOT-SENT */
  test('never sends --caller: the journal syscall input has no caller field', () => {
    expect(buildJournalInput({ caller: 'user-1', principal: 'domain-1' })).toEqual({
      principal: 'domain-1',
      limit: 200,
    })
  })
})

describe('acceptJournalPage', () => {
  /** @evidence TEST-CLI-LOGS-ADMITS-OPAQUE-CURSOR-PAGE TEST-CLI-LOGS-ADMITS-CALLER */
  test('retains records, their recorded caller beside the principal, and an opaque cursor', () => {
    const record = {
      sequence: 7,
      occurredAt: '2026-08-11T12:00:00.000Z',
      topic: 'function.invoke',
      payload: { durationMs: 4 },
      principal: 'domain-1',
    }
    const page = { records: [{ ...record, caller: 'user-1' }, record], cursor: 'next-page' }
    expect(acceptJournalPage(page)).toEqual(page)
    expect(() => acceptJournalPage({ records: [{ ...record, caller: 7 }] })).toThrow(
      'record 0.caller must be text',
    )
  })

  /** @evidence TEST-CLI-LOGS-RETAINS-TYPED-GAP */
  test('retains the frontier and every typed gap instead of an ordinary empty page', () => {
    const frontier = { id: 'journal-1', first: 40, committed: 90, durable: 90 }
    for (const gap of [
      { kind: 'retention', frontier },
      { kind: 'recovery', from: 41, through: 44, frontier },
      { kind: 'generation', frontier: { id: 'journal-2', committed: 0, durable: 0 } },
      { kind: 'cursor', reason: 'stale' },
      { kind: 'cursor', reason: 'selection' },
      { kind: 'cursor', reason: 'visibility' },
    ] as const) {
      expect(acceptJournalPage({ records: [], frontier, gap })).toEqual({
        records: [],
        frontier,
        gap,
      })
    }
  })

  test('rejects malformed records, cursors, frontiers, gaps and invented correlation fields', () => {
    const frontier = { id: 'journal-1', committed: 9, durable: 9 }
    const record = { sequence: 1, topic: 't', occurredAt: '2026-08-19T16:51:10.049Z', payload: {} }
    expect(() => acceptJournalPage({ records: [{}] })).toThrow('record 0 is invalid')
    expect(() => acceptJournalPage({ records: [{ sequence: 1, topic: 't' }] })).toThrow(
      'record 0 is missing occurredAt',
    )
    expect(() => acceptJournalPage({ records: [], cursor: 7 })).toThrow('cursor must be text')
    for (const [correlation, message] of [
      ['opaque', 'correlation must be an object'],
      [{ authority: 'forged' }, 'correlation.authority is unsupported'],
      [{ invocationId: 'x'.repeat(257) }, 'at most 256 UTF-8 bytes'],
    ] as const) {
      expect(() => acceptJournalPage({ records: [{ ...record, correlation }] })).toThrow(message)
    }
    for (const malformed of [{ id: ' ' }, { committed: -1 }, { first: 0 }]) {
      expect(() =>
        acceptJournalPage({ records: [], frontier: { ...frontier, ...malformed } }),
      ).toThrow('frontier')
    }
    for (const gap of [
      { kind: 'retention' },
      { kind: 'recovery', from: 5, through: 4, frontier },
      { kind: 'cursor', reason: 'expired' },
      { kind: 'unknown', frontier },
      'retention',
    ]) {
      expect(() => acceptJournalPage({ records: [], frontier, gap })).toThrow('gap')
    }
  })
})

describe('selectCallerRecords', () => {
  const page = acceptJournalPage({
    records: [
      { sequence: 1, topic: 't', occurredAt: '2026-09-23T10:00:00.000Z', principal: 'domain-1' },
      {
        sequence: 2,
        topic: 't',
        occurredAt: '2026-09-23T10:00:01.000Z',
        principal: 'domain-1',
        caller: 'user-1',
      },
      { sequence: 3, topic: 't', occurredAt: '2026-09-23T10:00:02.000Z', principal: 'user-2' },
      { sequence: 4, topic: 't', occurredAt: '2026-09-23T10:00:03.000Z' },
    ],
    cursor: 'next-page',
  })

  /** @evidence TEST-CLI-LOGS-FILTERS-CALLER TEST-CLI-LOGS-CALLER-DIRECT-CALL */
  test('keeps exact effective caller matches (caller, else principal) and the page cursor', () => {
    expect(selectCallerRecords(page, 'user-1')).toEqual({
      records: [page.records[1]!],
      cursor: 'next-page',
    })
    // The Domain's own direct call matches; the call it ran for user-1 does not.
    expect(selectCallerRecords(page, 'domain-1')).toEqual({
      records: [page.records[0]!],
      cursor: 'next-page',
    })
    // A direct call, recorded without caller, matches by its principal; a record with neither
    // caller nor principal never matches.
    expect(selectCallerRecords(page, 'user-2')).toEqual({
      records: [page.records[2]!],
      cursor: 'next-page',
    })
    expect(selectCallerRecords(page, undefined)).toBe(page)
    expect(selectCallerRecords(page, '  ')).toBe(page)
  })
})

describe('follow output routing', () => {
  const inputRecord = {
    sequence: 2,
    topic: 'function.invoke',
    occurredAt: '2026-08-19T16:51:10.049Z',
    payload: { outcome: 'completed' },
    principal: 'principal-1',
    correlation: {
      invocationId: 'invocation-child',
      rootInvocationId: 'invocation-root',
      parentInvocationId: 'invocation-parent',
    },
  }
  const admittedRecord = acceptJournalPage({ records: [inputRecord] }).records[0]

  test('routes every effective machine mode through complete NDJSON records', async () => {
    for (const { opts, tty } of [
      { opts: { json: true }, tty: true },
      { opts: { format: 'json' as const }, tty: true },
      { opts: {}, tty: false },
      { opts: { format: 'yaml' as const, raw: true }, tty: true },
    ]) {
      const { stdout } = await follow(opts, [{ records: [inputRecord] }], tty)
      expect(stdout.endsWith('\n')).toBe(true)
      expect(JSON.parse(stdout)).toEqual(admittedRecord)
    }
  })

  test('keeps an unflagged TTY human-readable, the recorded caller beside the principal', async () => {
    const { stdout } = await follow(
      {},
      [{ records: [{ ...inputRecord, caller: 'caller-1' }] }],
      true,
    )
    for (const shown of ['function.invoke', 'principal-1', 'caller-1'])
      expect(stdout).toContain(shown)
    expect(stdout).not.toContain('invocation-child')
  })

  /** @evidence TEST-CLI-LOGS-CALLER-SELF */
  test('expands both @self filters once and keeps only that caller', async () => {
    // Other command suites replace the connection barrel globally. A fresh process exercises
    // the real self resolver regardless of Bun's test-file load order.
    const child = Bun.spawn(
      [
        process.execPath,
        '-e',
        `
        import { followLogs } from ${JSON.stringify(new URL('../logs.ts', import.meta.url).pathname)}
        const record = ${JSON.stringify(inputRecord)}
        const inputs = []
        let whoamiCalls = 0
        let pages = 0
        let stdout = ''
        const write = process.stdout.write.bind(process.stdout)
        process.stdout.write = (chunk) => { stdout += chunk; return true }
        try {
          await followLogs({ follow: true, json: true, caller: '@self', principal: '@self' }, {
            run: async (input) => input.fn({
              target: {},
              self: async () => { whoamiCalls++; return { id: 'user-1' } },
              session: { call: async (call) => {
                inputs.push(call.input)
                if (++pages > 1) throw new Error('end of controlled stream')
                return { records: [
                  { ...record, sequence: 3, caller: 'user-1' },
                  { ...record, sequence: 4, caller: 'user-2' },
                  { ...record, sequence: 5 },
                  { ...record, sequence: 6, principal: 'user-1' },
                ] }
              } },
            }),
            pause: async () => {},
          })
        } catch (error) {
          if (error.message !== 'end of controlled stream') throw error
        }
        write(JSON.stringify({ whoamiCalls, inputs, records: stdout.trim().split('\\n').map(JSON.parse) }))
        `,
      ],
      { stdout: 'pipe', stderr: 'pipe' },
    )
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(stderr).toBe('')
    expect(exitCode).toBe(0)
    const result = JSON.parse(stdout)
    expect(result.whoamiCalls).toBe(1)
    expect(result.records.map((record: { sequence: number }) => record.sequence)).toEqual([3, 6])
    expect(result.inputs[0]).not.toHaveProperty('caller')
    expect(result.inputs[0].principal).toBe('user-1')
  }, 10_000)

  test('rejects effective YAML before opening a Kernel session', async () => {
    let runCalls = 0
    await expect(
      followLogs(
        { follow: true, format: 'yaml' },
        {
          run: async () => {
            runCalls += 1
          },
          pause: async () => {},
        },
      ),
    ).rejects.toThrow('--follow does not support YAML')
    expect(runCalls).toBe(0)
  })
})

describe('follow continuity', () => {
  const record = (sequence: number) => ({
    sequence,
    topic: 'function.invoke',
    occurredAt: '2026-09-28T12:00:00.000Z',
    payload: {},
  })
  const frontier = (id: string, committed: number, first?: number) => ({
    id,
    ...(first === undefined ? {} : { first }),
    committed,
    durable: committed,
  })

  /** @evidence TEST-CLI-LOGS-FOLLOW-EMITS-ONCE */
  test('emits each record once while the tail is re-read without a new cursor', async () => {
    const run = await follow({ json: true }, [
      { records: [record(1), record(2)], frontier: frontier('journal-1', 2) },
      { records: [record(1), record(2), record(3)], frontier: frontier('journal-1', 3) },
      { records: [record(4)], cursor: 'after-four', frontier: frontier('journal-1', 5) },
      { records: [record(5)], frontier: frontier('journal-1', 5) },
      { records: [record(5)], frontier: frontier('journal-1', 5) },
    ])

    expect(run.sequences).toEqual([1, 2, 3, 4, 5])
    expect(run.cursors).toEqual([
      undefined,
      undefined,
      undefined,
      'after-four',
      'after-four',
      'after-four',
    ])
    expect(run.stderr).toBe('')
  })

  /** @evidence TEST-CLI-LOGS-FOLLOW-RESUMES-AFTER-RETENTION */
  test('reports a retention gap and resumes at the oldest retained record at once', async () => {
    const current = frontier('journal-1', 900, 500)
    const run = await follow({ json: true, cursor: 'evicted-cursor' }, [
      { records: [], frontier: current, gap: { kind: 'retention', frontier: current } },
      { records: [record(500), record(501)], cursor: 'after-501', frontier: current },
    ])

    expect(run.sequences).toEqual([500, 501])
    expect(run.cursors).toEqual(['evicted-cursor', undefined, 'after-501'])
    expect(run.events).toEqual(['call', 'call', 'call'])
    expect(JSON.parse(run.stderr)).toEqual({
      warning: 'JOURNAL_GAP',
      message: 'Journal records before position 500 were evicted by retention',
      gap: { kind: 'retention', frontier: current },
    })
  })

  test('restarts in a recreated journal, reports a recovery gap, ends on a refused cursor', async () => {
    const recreated = frontier('journal-2', 2)
    const restarted = await follow({ json: true }, [
      {
        records: [record(1), record(2), record(3)],
        cursor: 'journal-1-cursor',
        frontier: frontier('journal-1', 9),
      },
      { records: [], frontier: recreated, gap: { kind: 'generation', frontier: recreated } },
      { records: [record(1), record(2)], frontier: recreated },
    ])
    expect(restarted.sequences).toEqual([1, 2, 3, 1, 2])
    expect(restarted.cursors).toEqual([undefined, 'journal-1-cursor', undefined, undefined])
    expect(JSON.parse(restarted.stderr)).toMatchObject({ gap: { kind: 'generation' } })

    const current = frontier('journal-1', 7)
    const gap = { kind: 'recovery', from: 4, through: 6, frontier: current }
    const recovered = await follow({ json: true }, [
      { records: [record(3), record(7)], cursor: 'after-seven', frontier: current, gap },
    ])
    expect(recovered.sequences).toEqual([3, 7])
    expect(recovered.cursors).toEqual([undefined, 'after-seven'])
    expect(JSON.parse(recovered.stderr)).toMatchObject({
      warning: 'JOURNAL_GAP',
      message: expect.stringContaining(
        'Old Host recovery: this journal serves no record at positions 4–6',
      ),
      gap,
    })

    const refused = await follow({ json: true, cursor: 'foreign-cursor' }, [
      { records: [], frontier: current, gap: { kind: 'cursor', reason: 'stale' } },
    ])
    expect(refused.error).toMatchObject({
      code: 'JOURNAL_CURSOR_INVALID',
      details: { next: 'astrale logs --follow' },
    })
    expect(refused.stdout).toBe('')
  })

  /** @evidence TEST-CLI-LOGS-FOLLOW-REFUSED-SELECTION */
  test('ends on a cursor sent with other filters, naming the command to resend', async () => {
    const refused = await follow({ json: true, topic: 'function.invoke', cursor: 'page-one' }, [
      { records: [], gap: { kind: 'cursor', reason: 'selection' } },
    ])
    expect(refused.cursors).toEqual(['page-one'])
    expect(refused.stdout).toBe('')
    expect(refused.error).toMatchObject({
      code: 'JOURNAL_CURSOR_INVALID',
      details: {
        next: 'astrale logs <filters of the page that returned the cursor> --follow --cursor page-one',
      },
    })
  })

  /** @evidence TEST-CLI-LOGS-FOLLOW-DRAINS-WHILE-BEHIND */
  test('reads on at once while the Kernel returns new cursors and polls once caught up', async () => {
    const current = frontier('journal-1', 3)
    const run = await follow({ json: true }, [
      { records: [record(1)], cursor: 'after-one-cursor', frontier: current },
      { records: [record(2)], cursor: 'after-two-cursor', frontier: current },
      { records: [record(3)], frontier: current },
    ])

    expect(run.sequences).toEqual([1, 2, 3])
    expect(run.cursors).toEqual([
      undefined,
      'after-one-cursor',
      'after-two-cursor',
      'after-two-cursor',
    ])
    expect(run.events).toEqual(['call', 'call', 'call', 'pause', 'call'])

    // A Kernel that repeats the cursor it was sent is caught up too.
    const repeated = await follow({ json: true }, [
      { records: [record(1)], cursor: 'repeated-cursor', frontier: current },
      { records: [], cursor: 'repeated-cursor', frontier: current },
    ])
    expect(repeated.events).toEqual(['call', 'call', 'pause', 'call'])
  })

  test('warns a human reader on stderr, never on stdout', async () => {
    const current = frontier('journal-1', 900, 500)
    const warned = spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const run = await follow(
        { cursor: 'evicted-cursor' },
        [{ records: [], frontier: current, gap: { kind: 'retention', frontier: current } }],
        true,
      )
      expect(run.stdout).toBe('')
      expect(String(warned.mock.calls.flat())).toContain(
        'before position 500 were evicted by retention',
      )
    } finally {
      warned.mockRestore()
    }
  })
})

describe('journal gaps', () => {
  const frontier = {
    id: 'journal-1',
    first: 4292,
    committed: 1839221679682300,
    durable: 1839221679682300,
  }
  const read = { opts: { since: '2026-12-07T00:00:00Z' }, cursor: 'page-one' }

  /** @evidence TEST-CLI-LOGS-RENDERS-EVERY-GAP-KIND */
  test('renders every gap kind the Kernel defines, each as a notice or a refusal', () => {
    const notices = [
      [{ kind: 'retention', frontier }, 'before position 4292 were evicted by retention', true],
      [
        { kind: 'retention', frontier: { ...frontier, first: undefined } },
        'after this cursor',
        true,
      ],
      [{ kind: 'recovery', from: 5594, through: 1839221679603712, frontier }, 'Old Host', false],
      [{ kind: 'generation', frontier }, 'The journal was recreated', true],
    ] as const
    for (const [gap, message, restarts] of notices) {
      expect(reportJournalGap(gap, read)).toEqual({
        kind: 'notice',
        message: expect.stringContaining(message),
        restarts,
      })
    }
    for (const reason of ['stale', 'selection', 'visibility'] as const) {
      const report = reportJournalGap({ kind: 'cursor', reason }, read)
      expect(report.kind).toBe('refused')
      if (report.kind !== 'refused') continue
      expect(report.error).toBeInstanceOf(AstraleError)
      expect(report.error).toMatchObject({
        code: 'JOURNAL_CURSOR_INVALID',
        message: expect.stringContaining('this is not the end of the journal'),
        details: { gap: { kind: 'cursor', reason }, cursor: 'page-one' },
      })
    }
  })

  /** @evidence TEST-CLI-LOGS-LABELS-RECOVERY-GAP */
  test('labels a recovery gap as an old Host recovery over a position range, not a stop', () => {
    const report = reportJournalGap(
      { kind: 'recovery', from: 5594, through: 1839221679603712, frontier },
      read,
    )
    expect(report).toEqual({
      kind: 'notice',
      message:
        'Old Host recovery: this journal serves no record at positions 5594–1839221679603712 (a range of positions, not a count of records). Every read that starts before position 5594 reports it, whatever its time window; it does not mean the journal stopped, and the records after it are served.',
      restarts: false,
    })
  })

  /** @evidence TEST-CLI-LOGS-REFUSES-OTHER-SELECTION */
  test('explains a cursor refused for its filters and the command to resend it', () => {
    const report = reportJournalGap(
      { kind: 'cursor', reason: 'selection' },
      { opts: { instance: 'staging', limit: '50' }, cursor: 'page-one' },
    )
    if (report.kind !== 'refused') throw new Error('expected a refusal')
    const resend =
      'astrale logs -i staging <filters of the page that returned the cursor> --limit 50 --cursor page-one'
    expect(report.error.message).toBe(
      'The Kernel refused this journal cursor because the filters sent with it differ from those of the page that returned it; this is not the end of the journal.',
    )
    expect(report.error.hint).toBe(
      `Resend the cursor with exactly that page's --since, --until, --topic, --topic-prefix and --principal (this request sent no filters). Run: ${resend}`,
    )
    expect(report.error.details).toEqual({
      gap: { kind: 'cursor', reason: 'selection' },
      cursor: 'page-one',
      selection: {},
      next: resend,
    })

    const filtered = reportJournalGap(
      { kind: 'cursor', reason: 'selection' },
      { opts: { topic: 'function.invoke', since: '2026-12-06T00:00:00Z' }, cursor: 'page-one' },
    )
    if (filtered.kind !== 'refused') throw new Error('expected a refusal')
    expect(filtered.error.hint).toContain(
      '(this request sent --since 2026-12-06T00:00:00.000Z --topic function.invoke)',
    )
    expect(filtered.error.details).toMatchObject({
      selection: { since: '2026-12-06T00:00:00.000Z', topics: { exact: ['function.invoke'] } },
    })
  })

  test('sends a stale cursor back to a fresh read and a foreign one to its own identity', () => {
    const opts = { as: 'ops', topic: 'function.invoke' }
    const stale = reportJournalGap({ kind: 'cursor', reason: 'stale' }, { opts, cursor: 'old' })
    const foreign = reportJournalGap(
      { kind: 'cursor', reason: 'visibility' },
      { opts, cursor: 'old' },
    )
    if (stale.kind !== 'refused' || foreign.kind !== 'refused') throw new Error('expected refusals')
    expect(stale.error.details?.next).toBe('astrale logs --as ops --topic function.invoke')
    expect(foreign.error.details?.next).toBe(
      'astrale logs <-i, --as and filters of the read that returned the cursor> --cursor old',
    )
  })

  /** @evidence TEST-CLI-LOGS-REFUSAL-EXITS-NONZERO */
  test('reports a refused cursor as a typed failure: one JSON line on stderr, exit 1', async () => {
    const report = reportJournalGap({ kind: 'cursor', reason: 'selection' }, read)
    if (report.kind !== 'refused') throw new Error('expected a refusal')
    const { stdout, stderr } = await capture(() => formatKernelError(report.error, true))
    expect(stdout).toBe('')
    expect(JSON.parse(stderr)).toEqual({
      error: 'JOURNAL_CURSOR_INVALID',
      message: report.error.message,
      hint: report.error.hint,
      details: {
        gap: { kind: 'cursor', reason: 'selection' },
        cursor: 'page-one',
        selection: { since: '2026-12-07T00:00:00.000Z' },
        next: 'astrale logs <filters of the page that returned the cursor> --cursor page-one',
      },
    })
    expect(failureExitCode(report.error)).toBe(1)
  })
})

describe('a cursor the Kernel refuses as input', () => {
  const stale =
    'This Journal cursor cannot be continued here: it is malformed, was issued by another or newer Kernel, or was signed by a retired key. Read again without a cursor.'
  const refused = inputRefusal({ code: 'JOURNAL_CURSOR_INVALID', path: '/cursor', message: stale })

  /** @evidence TEST-CLI-LOGS-FOLLOW-REFUSED-INPUT-CURSOR */
  test('ends a follow with exit 1 and the same follow without --cursor', async () => {
    const run = await follow({ json: true, topic: 'function.invoke', cursor: 'rolled-back' }, [
      refused,
    ])
    expect(run.stdout).toBe('')
    const next = 'astrale logs --topic function.invoke --follow'
    expect(run.error).toBeInstanceOf(AstraleError)
    expect(run.error).toMatchObject({
      code: 'JOURNAL_CURSOR_INVALID',
      message: 'The Kernel refused this journal cursor; this is not the end of the journal.',
      hint: `${stale} Without the cursor, run: ${next}; --since skips the records already read.`,
      cause: refused,
      details: {
        issue: { code: 'JOURNAL_CURSOR_INVALID', path: '/cursor', message: stale },
        cursor: 'rolled-back',
        selection: { topics: { exact: ['function.invoke'] } },
        next,
      },
    })
    expect(failureExitCode(run.error as AstraleError)).toBe(1)

    // A cursor the follow read on with is refused the same way, after the records it emitted.
    const midway = await follow({ json: true }, [
      {
        records: [{ sequence: 1, topic: 't', occurredAt: '2026-12-08T00:00:00.000Z' }],
        cursor: 'after-one',
      },
      refused,
    ])
    expect(midway.sequences).toEqual([1])
    expect(midway.cursors).toEqual([undefined, 'after-one'])
    expect(midway.error).toMatchObject({
      code: 'JOURNAL_CURSOR_INVALID',
      details: { cursor: 'after-one', next: 'astrale logs --follow' },
    })
  })

  /** @evidence TEST-CLI-LOGS-READ-REFUSED-INPUT-CURSOR */
  test('fails one read with the Kernel message and passes every other input refusal through', async () => {
    const run = await readPage({ instance: 'staging', limit: '50', cursor: 'rolled-back' }, refused)
    expect(run.stdout).toBe('')
    expect(run.error).toMatchObject({
      code: 'JOURNAL_CURSOR_INVALID',
      details: { next: 'astrale logs -i staging --limit 50' },
    })
    const { stderr } = await capture(() => formatKernelError(run.error as AstraleError, true))
    expect(JSON.parse(stderr)).toMatchObject({
      error: 'JOURNAL_CURSOR_INVALID',
      hint: expect.stringContaining(stale),
    })

    const other = inputRefusal({ code: 'TOO_BIG', path: '/limit', message: 'Too big.' })
    expect((await readPage({ cursor: 'rolled-back' }, other)).error).toBe(other)
  })
})

describe('next-page command', () => {
  /** @evidence TEST-CLI-LOGS-NEXT-PAGE-REPEATS-FILTERS */
  test('repeats the target, every filter as sent, the caller and the limit, then the cursor', () => {
    expect(
      logsCommand(
        {
          instance: 'staging',
          as: 'ops',
          since: '2026-12-07T01:00:00+01:00',
          until: '2026-12-08T00:00:00Z',
          topic: 'function.invoke',
          topicPrefix: 'security.',
          principal: '@self',
          caller: 'user 1',
          limit: '50',
          cursor: 'ignored-previous-cursor',
        },
        'next-cursor',
      ),
    ).toBe(
      "astrale logs -i staging --as ops --since 2026-12-07T00:00:00.000Z --until 2026-12-08T00:00:00.000Z --topic function.invoke --topic-prefix security. --principal @self --caller 'user 1' --limit 50 --cursor next-cursor",
    )
  })

  test('never prints an explicit credential', () => {
    expect(logsCommand({ creds: 'secret-token', topic: 't' }, 'c1')).toBe(
      "astrale logs --creds '<credential>' --topic t --cursor c1",
    )
  })
})

describe('one journal read', () => {
  const frontier = {
    id: 'journal-1',
    first: 4292,
    committed: 1839221679682300,
    durable: 1839221679682300,
  }
  const record = {
    sequence: 1839221679650111,
    topic: 'function.invoke',
    occurredAt: '2026-12-07T00:00:42.028Z',
    payload: {},
  }
  const recovery = { kind: 'recovery', from: 5594, through: 1839221679603712, frontier }
  const next =
    'astrale logs -i staging --since 2026-12-07T00:00:00.000Z --cursor after-1839221679650111'

  /** @evidence TEST-CLI-LOGS-PRINTS-NEXT-PAGE-COMMAND */
  test('prints the whole next-page command and an old Host recovery beside the records', async () => {
    const page = { records: [record], cursor: 'after-1839221679650111', frontier, gap: recovery }
    const human = await readPage({ instance: 'staging', since: '2026-12-07T00:00:00Z' }, page, true)
    expect(human.error).toBeUndefined()
    expect(human.stdout).toContain('function.invoke')
    expect(human.stdout).not.toContain('Old Host recovery')
    expect(human.warnings).toContain('Old Host recovery')
    expect(human.stderr).toBe(`  next: ${next}\n`)

    const machine = await readPage(
      { instance: 'staging', since: '2026-12-07T00:00:00Z', json: true },
      page,
    )
    expect(JSON.parse(machine.stdout)).toEqual({ ...page, next })
    expect(JSON.parse(machine.stderr)).toEqual({
      warning: 'JOURNAL_GAP',
      message: expect.stringContaining('Every read that starts before position 5594 reports it'),
      gap: recovery,
    })
  })

  /** @evidence TEST-CLI-LOGS-READ-REFUSED-SELECTION */
  test('fails a cursor refused for its filters instead of printing an empty page', async () => {
    const page = { records: [], frontier, gap: { kind: 'cursor', reason: 'selection' } }
    for (const tty of [true, false]) {
      const run = await readPage({ cursor: 'after-1839221679650111' }, page, tty)
      expect(run.stdout).toBe('')
      expect(run.stderr).toBe('')
      expect(run.warnings).toBe('')
      expect(run.error).toMatchObject({
        code: 'JOURNAL_CURSOR_INVALID',
        message: expect.stringContaining('differ from those of the page that returned it'),
        details: {
          next: 'astrale logs <filters of the page that returned the cursor> --cursor after-1839221679650111',
        },
      })
    }
  })

  test('after retention, reads on with the same filters and no cursor', async () => {
    const page = { records: [], frontier, gap: { kind: 'retention', frontier } }
    const run = await readPage({ topic: 't', cursor: 'evicted-cursor', json: true }, page)
    expect(run.error).toBeUndefined()
    expect(JSON.parse(run.stdout)).toEqual({ ...page, next: 'astrale logs --topic t' })
    expect(JSON.parse(run.stderr)).toMatchObject({ gap: { kind: 'retention' } })
  })

  test('prints no next command at the end of the selection', async () => {
    const page = { records: [record], frontier }
    const run = await readPage({ json: true }, page)
    expect(JSON.parse(run.stdout)).toEqual(page)
    expect(run.stderr).toBe('')
  })
})

describe('one Invocation', () => {
  const frontier = { id: 'journal-1', first: 1, committed: 40, durable: 40 }
  const recovery = { kind: 'recovery', from: 2, through: 3, frontier }
  const invocation = { source: INSTANCE_ISSUER, id: 'inv-1' }
  const location = (topic: string, phase: string) => ({ operationId: 'op-1', topic, phase })
  const conflict = {
    code: 'DOCUMENT_VERSION_CONFLICT',
    details: { document: 'abc', expectedVersion: 4, actualVersion: 5 },
  }
  /** The Kernel's failure evidence: an unknown outcome caused by a conflict, over an aggregate. */
  const failure = {
    version: 1,
    root: 0,
    complete: true,
    omissions: [],
    values: [
      {
        id: 0,
        kind: 'error',
        type: 'FunctionError',
        message: 'Function execution did not produce an admitted outcome.',
        code: 'FUNCTION_OUTCOME_UNKNOWN',
        cause: 1,
        location: location('function.invoke', 'invocation'),
        data: { details: { failureCode: 'FUNCTION_CONFLICT' }, reason: conflict },
      },
      {
        id: 1,
        kind: 'error',
        type: 'FunctionError',
        message: 'private wrapper state changed',
        code: 'FUNCTION_CONFLICT',
        cause: 2,
        location: location('function.execution.local', 'execution'),
        data: { details: { operation: 'document.save' }, reason: conflict },
      },
      {
        id: 2,
        kind: 'error',
        type: 'AggregateError',
        message: 'Execution and cleanup both failed.',
        cause: 3,
        errors: [3, 4],
        location: location('function.execution.local', 'execution'),
        data: {},
      },
      {
        id: 3,
        kind: 'error',
        type: 'Error',
        message: 'Document revision changed.',
        code: 'DOCUMENT_VERSION_CONFLICT',
        location: location('function.execution.local', 'execution'),
        data: { details: { expectedVersion: 4, actualVersion: 5, phase: 'compare' } },
      },
      {
        id: 4,
        kind: 'error',
        type: 'Error',
        message: 'Cache lease release failed.',
        code: 'CACHE_RELEASE_FAILED',
        location: location('function.execution.local', 'execution'),
        data: { details: { lease: 'document-write', retryable: true } },
      },
    ],
  }
  const record = (sequence: number, payload: Record<string, unknown>) => ({
    sequence,
    topic: 'function.invoke',
    occurredAt: `2026-12-08T10:00:0${sequence % 10}.000Z`,
    principal: 'user-1',
    correlation: { invocationId: `inv-${sequence}`, rootInvocationId: 'inv-1' },
    payload: { durationMs: 3, definition: 1, version: 1, ...payload },
  })
  const failed = record(7, {
    outcome: 'unknown',
    code: 'FUNCTION_OUTCOME_UNKNOWN',
    callable: 'notes.example:class.Note.method.archive',
    failure,
  })
  const nested = record(9, { outcome: 'completed', callable: 'notes.example:function.index' })

  /** @evidence TEST-CLI-LOGS-INVOCATION-READS-TO-END */
  test('follows every cursor of one Invocation selection to the end, silent on recovery', async () => {
    const run = await invocationRead({ instance: 'staging', invocation: 'inv-1', json: true }, [
      { records: [], cursor: 'cursor-1', frontier, gap: recovery },
      { records: [failed], cursor: 'cursor-2', frontier, gap: recovery },
      { records: [nested], frontier },
    ])
    expect(run.error).toBeUndefined()
    expect(run.inputs).toEqual([
      { invocation, limit: 200 },
      { invocation, cursor: 'cursor-1', limit: 200 },
      { invocation, cursor: 'cursor-2', limit: 200 },
    ])
    expect(JSON.parse(run.stdout)).toEqual({
      invocation,
      records: acceptJournalPage({ records: [failed, nested] }).records,
    })
    expect(run.stderr).toBe('')
  })

  /** @evidence TEST-CLI-LOGS-INVOCATION-FAILURE-TREE */
  test('prints each record and, under a failure, every cause indented under its error', async () => {
    const run = await invocationRead({ invocation: 'inv-1' }, [{ records: [failed, nested] }], true)
    expect(run.error).toBeUndefined()
    const data = (id: number) => `data ${JSON.stringify(failure.values[id]!.data)}`
    expect(stripVTControlCharacters(run.stdout).split('\n')).toEqual([
      '     7 2026-12-08T10:00:07.000Z function.invoke unknown [FUNCTION_OUTCOME_UNKNOWN] notes.example:class.Note.method.archive',
      '  FunctionError [FUNCTION_OUTCOME_UNKNOWN]: Function execution did not produce an admitted outcome.',
      '    at function.invoke (invocation)',
      `    ${data(0)}`,
      '    caused by FunctionError [FUNCTION_CONFLICT]: private wrapper state changed',
      '      at function.execution.local (execution)',
      `      ${data(1)}`,
      '      caused by AggregateError: Execution and cleanup both failed.',
      '        at function.execution.local (execution)',
      '        caused by Error [DOCUMENT_VERSION_CONFLICT]: Document revision changed.',
      '          at function.execution.local (execution)',
      `          ${data(3)}`,
      '        caused by Error [CACHE_RELEASE_FAILED]: Cache lease release failed.',
      '          at function.execution.local (execution)',
      `          ${data(4)}`,
      '     9 2026-12-08T10:00:09.000Z function.invoke completed notes.example:function.index',
      '',
    ])
    expect(run.logged).toBe('')
  })

  test('renders a thrown value, a withheld field and a failure it cannot read', async () => {
    const thrown = {
      version: 1,
      root: 0,
      complete: false,
      omissions: [{ at: 0, field: 'value', reason: 'sensitive' }],
      values: [{ id: 0, kind: 'value', type: 'object' }],
    }
    const run = await invocationRead(
      { invocation: 'inv-1' },
      [
        {
          records: [
            record(1, { outcome: 'rejected', failure: thrown }),
            record(2, { outcome: 'unknown', failure: { omitted: 'unavailable' } }),
            record(3, { outcome: 'rejected', failure: { version: 2 } }),
          ],
        },
      ],
      true,
    )
    const lines = stripVTControlCharacters(run.stdout).split('\n')
    expect(lines.filter((line) => !/^ *\d+ /.test(line) && line !== '')).toEqual([
      '  thrown object',
      '    omitted value (sensitive)',
      '  failure detail unavailable',
      '  failure detail in a form this CLI does not read; see --json',
    ])
  })

  test('says so when no record of the Invocation carries a failure', async () => {
    const run = await invocationRead({ invocation: 'inv-1' }, [{ records: [nested] }], true)
    expect(stripVTControlCharacters(run.logged)).toBe(
      'No record of this Invocation carries a failure.',
    )
  })

  test('restarts after retention and emits each record once, the gap on stderr', async () => {
    const run = await invocationRead({ invocation: 'inv-1', json: true }, [
      { records: [failed], cursor: 'cursor-1', frontier },
      { records: [], frontier, gap: { kind: 'retention', frontier } },
      { records: [failed, nested], frontier },
    ])
    expect(run.inputs.map((input) => input.cursor)).toEqual([undefined, 'cursor-1', undefined])
    expect(
      JSON.parse(run.stdout).records.map((record: { sequence: number }) => record.sequence),
    ).toEqual([7, 9])
    expect(JSON.parse(run.stderr)).toMatchObject({
      warning: 'JOURNAL_GAP',
      gap: { kind: 'retention' },
    })
  })

  /** @evidence TEST-CLI-LOGS-INVOCATION-NOT-FOUND */
  test('fails an Invocation the journal holds no record of', async () => {
    const run = await invocationRead({ invocation: 'inv-1', json: true }, [
      { records: [], cursor: 'cursor-1', frontier, gap: recovery },
      { records: [], frontier },
    ])
    expect(run.stdout).toBe('')
    expect(run.error).toMatchObject({
      code: 'INVOCATION_NOT_FOUND',
      message: `The journal of ${INSTANCE_ISSUER} holds no record of Invocation inv-1.`,
      hint: expect.stringContaining('retention has evicted its records'),
      details: { invocation },
    })
    expect(failureExitCode(run.error as AstraleError)).toBe(1)
  })

  /** @evidence TEST-CLI-LOGS-INVOCATION-REFUSALS */
  test('names a missing journal Role and a Kernel without Invocation selection', async () => {
    const unsupported = (path: string) =>
      inputRefusal({ code: 'UNSUPPORTED_FIELD', message: 'Unsupported field.', path })

    const denied = await invocationRead({ invocation: 'inv-1' }, kernelRefusal(2004))
    expect(denied.error).toMatchObject({
      code: 'JOURNAL_ACCESS_DENIED',
      hint: expect.stringContaining('journal.reader Role'),
    })

    const old = await invocationRead(
      { instance: 'staging', invocation: 'inv-1' },
      unsupported('/invocation'),
    )
    expect(old.error).toMatchObject({
      code: 'JOURNAL_INVOCATION_UNSUPPORTED',
      hint: expect.stringContaining(
        '`astrale logs -i staging --topic function.invoke --since <time>`',
      ),
    })

    const other = unsupported('/limit')
    expect((await invocationRead({ invocation: 'inv-1' }, other)).error).toBe(other)
  })

  /** @evidence TEST-CLI-LOGS-INVOCATION-EXCLUSIVE */
  test.each([
    [{ since: '2026-12-07T00:00:00Z' }, '--since'],
    [{ until: '2026-12-07T00:00:00Z' }, '--until'],
    [{ topic: 'function.invoke' }, '--topic'],
    [{ topicPrefix: 'function.' }, '--topic-prefix'],
    [{ principal: 'user-1' }, '--principal'],
    [{ caller: '@self' }, '--caller'],
    [{ limit: '10' }, '--limit'],
    [{ cursor: 'opaque-next' }, '--cursor'],
    [{ follow: true }, '--follow'],
    [{ topic: 't', follow: true }, '--topic, --follow'],
  ])('refuses %j beside --invocation before any read', async (opts, flags) => {
    let runs = 0
    await expect(
      readInvocation(
        { ...opts, invocation: 'inv-1' },
        {
          run: async () => {
            runs += 1
          },
        },
      ),
    ).rejects.toThrow(
      `--invocation reads every record of one Invocation; it cannot be combined with ${flags}`,
    )
    expect(runs).toBe(0)
  })
})

describe('logs help', () => {
  /** @evidence TEST-CLI-LOGS-CURSOR-HELP-REPEATS-FILTERS */
  test('lets a cursor go alone, names the filters an older Kernel needs and the refusal', () => {
    const cursor = logs.options.find((option) => option.flags.startsWith('--cursor'))
    expect(cursor?.description).toBe(
      'Continue the read that returned the cursor, alone or with its exact filters',
    )
    for (const shown of [
      'sent alone or with that read',
      'repeat its --since, --until, --topic, --topic-prefix and --principal.',
      'JOURNAL_CURSOR_INVALID, exit 1',
      'read again without --cursor',
      'follow with JOURNAL_CURSOR_INVALID, exit 1: run it again without --cursor.',
    ]) {
      expect(logs.afterHelpText).toContain(shown)
    }
  })

  test('documents --invocation, what it refuses and its failures', () => {
    expect(logs.options.find((option) => option.flags === '--invocation <id>')).toBeDefined()
    for (const shown of [
      'each\n  cause indented under the error it caused',
      'It takes no filter, --limit, --cursor or --follow.',
      'INVOCATION_NOT_FOUND',
      'JOURNAL_ACCESS_DENIED',
      '$ astrale logs -i staging.on.astrale.cloud --invocation <the Invocation ID of a failed call>',
    ]) {
      expect(logs.afterHelpText).toContain(shown)
    }
  })
})

/** A Kernel refusal as the Client raises it. */
function kernelRefusal(code: number, reason?: unknown): ResponseError {
  return new ResponseError(
    code as ConstructorParameters<typeof ResponseError>[0],
    'Refused by the Kernel.',
    { source: 'https://kernel.test', id: 'read' } as ConstructorParameters<typeof ResponseError>[2],
    reason as ConstructorParameters<typeof ResponseError>[3],
  )
}

/** The Kernel's refusal of invalid Function input with one issue. */
function inputRefusal(issue: { code: string; message: string; path?: string }): ResponseError {
  return kernelRefusal(1003, { code: 'FUNCTION_INPUT_INVALID', details: { issues: [issue] } })
}

/**
 * Read one Invocation against a fake Kernel that answers each call with the next page, or refuses
 * every call with `pages` when it is an error. Captures each stream, the dim notes and the inputs.
 */
async function invocationRead(
  opts: Omit<Parameters<typeof readInvocation>[0], 'invocation'> & { invocation: string },
  pages: readonly unknown[] | Error,
  tty = false,
) {
  const inputs: Record<string, unknown>[] = []
  const logged = spyOn(console, 'log').mockImplementation(() => undefined)
  const warned = spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const run = await capture(
      () =>
        readInvocation(opts, {
          run: async (input) => {
            const result = await input.fn({
              target: { kernelIssuer: INSTANCE_ISSUER },
              session: {
                call: async (call: { readonly input: Record<string, unknown> }) => {
                  inputs.push(call.input)
                  if (pages instanceof Error) throw pages
                  const page = pages[inputs.length - 1]
                  if (page === undefined) throw new Error('read past the last page')
                  return page
                },
              },
            } as never)
            await input.format?.(result, input.opts, false)
          },
        }),
      tty,
    )
    return {
      ...run,
      inputs,
      logged: String(logged.mock.calls.flat()),
      warnings: String(warned.mock.calls.flat()),
    }
  } finally {
    logged.mockRestore()
    warned.mockRestore()
  }
}

/** Run one read against a fake Kernel page, capturing what each stream and the warnings receive. */
async function readPage(
  opts: Parameters<typeof readLogs>[0],
  page: unknown,
  tty = false,
): Promise<{ stdout: string; stderr: string; warnings: string; error: unknown }> {
  const warned = spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const run = await capture(
      () =>
        readLogs(opts, {
          run: async (input) => {
            const result = await input.fn({
              target: { kernelIssuer: INSTANCE_ISSUER },
              session: {
                call: async () => {
                  if (page instanceof Error) throw page
                  return page
                },
              },
            } as never)
            await input.format?.(result, input.opts, false)
          },
        }),
      tty,
    )
    return { ...run, warnings: String(warned.mock.calls.flat()) }
  } finally {
    warned.mockRestore()
  }
}

/** Capture stdout and stderr writes, with stdout a TTY or not, and the failure `fn` throws. */
async function capture(
  fn: () => Promise<unknown>,
  tty = false,
): Promise<{ stdout: string; stderr: string; error: unknown }> {
  const originalStdout = process.stdout.write
  const originalStderr = process.stderr.write
  const originalTty = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')
  const result = { stdout: '', stderr: '', error: undefined as unknown }
  process.stdout.write = ((chunk: string | Uint8Array) => {
    result.stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    return true
  }) as typeof process.stdout.write
  process.stderr.write = ((chunk: string | Uint8Array) => {
    result.stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    return true
  }) as typeof process.stderr.write
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: tty })
  try {
    await fn()
  } catch (error) {
    result.error = error
  } finally {
    process.stdout.write = originalStdout
    process.stderr.write = originalStderr
    if (originalTty === undefined) delete (process.stdout as { isTTY?: boolean }).isTTY
    else Object.defineProperty(process.stdout, 'isTTY', originalTty)
  }
  return result
}

async function follow(
  opts: Omit<Parameters<typeof followLogs>[0], 'follow'>,
  pages: readonly unknown[],
  tty = false,
) {
  const cursors: (string | undefined)[] = []
  const events: string[] = []
  const run = await capture(
    () =>
      followLogs(
        { ...opts, follow: true },
        {
          run: async (input) => {
            await input.fn({
              target: { kernelIssuer: INSTANCE_ISSUER },
              session: {
                call: async (call: { readonly input: { readonly cursor?: string } }) => {
                  events.push('call')
                  cursors.push(call.input.cursor)
                  const page = pages[cursors.length - 1]
                  if (page === undefined) throw new Error('end of controlled stream')
                  if (page instanceof Error) throw page
                  return page
                },
              },
            } as never)
          },
          pause: async () => void events.push('pause'),
        },
      ),
    tty,
  )
  const ended = run.error instanceof Error && run.error.message === 'end of controlled stream'
  return {
    ...run,
    error: ended ? undefined : run.error,
    cursors,
    events,
    sequences: tty
      ? []
      : run.stdout
          .split('\n')
          .filter(Boolean)
          .map((line) => (JSON.parse(line) as { sequence: number }).sequence),
  }
}
