import { ResponseError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { K } from '@astrale-os/sdk/schema'
import chalk from 'chalk'
import { z } from 'zod'

import type { ConnectionContext, KernelCommandOpts } from '../connection'
import type { ListProjection } from '../lib/terminal/output'
import type { Column } from '../lib/terminal/table'
import type { CommandDefinition } from '../program/index'

import { createPathCall, expandSelfInPath, runKernelCommand } from '../connection'
import { functionInputIssues } from '../connection/reasons'
import { readThroughMaintenance } from '../connection/refusals'
import { resolveTimeoutMs } from '../connection/session'
import { targetFlags } from '../connection/target'
import { AstraleError } from '../errors'
import { shellCommand } from '../lib/shell-command'
import { failInput, log } from '../lib/terminal/log'
import { isMachine, output, presentList } from '../lib/terminal/output'

const JOURNAL_PATH = Path.project(K.functions.journal.ref).raw
const DEFAULT_LIMIT = 200
const FOLLOW_INTERVAL_MS = 2_000
/** The Kernel's refusal of a call its caller holds no Role or Policy for. */
const ACCESS_DENIED = 2004

/** The flags that make up a journal selection: a cursor continues only the selection it was issued for. */
const SELECTION_FLAGS = '--since, --until, --topic, --topic-prefix and --principal'

/**
 * How a cursor continues, in the words of the help and of a refusal. A Kernel whose cursor carries
 * its selection continues it sent alone or with that selection restated, and refuses any other as
 * invalid input at `/cursor`. An older Kernel continues a cursor only with its selection restated
 * exactly, and answers any other with the gap `cursor/selection`. The commands the CLI prints
 * restate the selection, so both continue them.
 */
const CURSOR_RULE = {
  flag: 'Continue the read that returned the cursor, alone or with its exact filters',
  help: `--cursor continues the read that returned it, sent alone or with that read's
  exact filters; other filters are refused. An older Kernel continues it only with
  those exact filters: repeat its ${SELECTION_FLAGS}.
  A page with a cursor prints the whole command for the next page (JSON: next),
  filters included, which every Kernel continues.
  A refused cursor fails with JOURNAL_CURSOR_INVALID, exit 1; it is not the end of
  the journal. A cursor the Kernel no longer accepts, after a rollback for one, is
  refused too: read again without --cursor.`,
  resend: `Resend the cursor with exactly that page's ${SELECTION_FLAGS}`,
} as const

type LogsOpts = KernelCommandOpts & {
  since?: string
  until?: string
  topic?: string
  topicPrefix?: string
  principal?: string
  caller?: string
  limit?: string
  cursor?: string
  follow?: boolean
  invocation?: string
}

/**
 * The flags an Invocation read refuses. It reads every record of one Invocation to the end of the
 * journal, so it has no page to size or continue and no end to follow, and a filter would only hide
 * records of that Invocation.
 */
const INVOCATION_EXCLUDES = [
  ['--since', 'since'],
  ['--until', 'until'],
  ['--topic', 'topic'],
  ['--topic-prefix', 'topicPrefix'],
  ['--principal', 'principal'],
  ['--caller', 'caller'],
  ['--limit', 'limit'],
  ['--cursor', 'cursor'],
  ['--follow', 'follow'],
] as const satisfies readonly (readonly [string, keyof LogsOpts])[]

const text = z.string({ error: 'must be text' })
const identifier = text.refine(
  (value) => value.trim() !== '' && new TextEncoder().encode(value).byteLength <= 256,
  { error: 'must be non-empty and at most 256 UTF-8 bytes' },
)

/** Journal generation and positions at the time of the read. `id` changes when the journal is recreated. */
const JournalFrontierSchema = z.object({
  id: z.string().refine((id) => id.trim() !== ''),
  first: z.int().min(1).optional(),
  committed: z.int().min(0),
  durable: z.int().min(0),
})

/**
 * The record fields the CLI presentation consumes. `principal` executed the recorded operation (a
 * Domain acting for a user included); `caller`, whose authority it exercised, is recorded only when
 * it differs from the principal and is absent on direct calls.
 */
const JournalRecordSchema = z.object({
  sequence: z.int({ error: 'invalid' }),
  occurredAt: z.string({
    error: (issue) => (issue.input === undefined ? 'missing' : 'must be text'),
  }),
  topic: z.string({ error: 'invalid' }),
  payload: z.unknown().optional(),
  committedAt: text.optional(),
  principal: text.optional(),
  caller: text.optional(),
  correlation: z
    .strictObject(
      {
        operationId: identifier.optional(),
        parentOperationId: identifier.optional(),
        invocationId: identifier.optional(),
        rootInvocationId: identifier.optional(),
        parentInvocationId: identifier.optional(),
        traceId: identifier.optional(),
        spanId: identifier.optional(),
      },
      { error: 'must be an object' },
    )
    .optional(),
})

/** A page without a cursor reached the end of the selection. */
const JournalPageSchema = z.object({
  records: z.array(JournalRecordSchema),
  cursor: z.string().optional(),
  frontier: JournalFrontierSchema.optional(),
  /** Records the reader can no longer receive, or a cursor the Kernel refused. Never an ordinary empty page. */
  gap: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal(['retention', 'generation']), frontier: JournalFrontierSchema }),
      z
        .object({
          kind: z.literal('recovery'),
          from: z.int().min(1),
          through: z.int().min(1),
          frontier: JournalFrontierSchema,
        })
        .refine((gap) => gap.through >= gap.from),
      z.object({ kind: z.literal('cursor'), reason: z.enum(['stale', 'selection', 'visibility']) }),
    ])
    .optional(),
})

type JournalRecord = z.infer<typeof JournalRecordSchema>
type JournalPage = z.infer<typeof JournalPageSchema>
type JournalGap = NonNullable<JournalPage['gap']>

interface JournalInput {
  readonly invocation?: { readonly source: string; readonly id: string }
  readonly topics?: { readonly exact?: readonly string[]; readonly prefixes?: readonly string[] }
  readonly principal?: string
  readonly since?: string
  readonly until?: string
  readonly cursor?: string
  readonly limit: number
}

const ISO_TIMESTAMP = z.iso.datetime({ offset: true })
const MILLISECOND_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3}0*)?(?:Z|[+-]\d{2}:\d{2})$/
const CURSOR_TOKEN = /^[A-Za-z0-9._:+=/-]{8,}$/
/** The protocol's local Invocation ID: the part a source qualifies. */
const INVOCATION_ID = /^[A-Za-z0-9._-]{1,255}$/

/**
 * Map flags to the exact public journal syscall input without legacy glob/sequence lowering.
 * `source` is the issuer of the Kernel read: a journal holds only the Invocations its own Kernel
 * issued, so `--invocation` names one under it. Without a source, nothing is sent and no Invocation
 * is selected.
 */
export function buildJournalInput(opts: LogsOpts, source?: string): JournalInput {
  const invocation = invocationFlag(opts.invocation)
  const exact = nonEmpty(opts.topic)
  const prefix = nonEmpty(opts.topicPrefix)
  const since = timestampFlag('--since', opts.since)
  const until = timestampFlag('--until', opts.until)
  if (since !== undefined && until !== undefined && Date.parse(since) > Date.parse(until)) {
    throw new TypeError('--since must be earlier than or equal to --until')
  }
  return {
    ...(invocation === undefined || source === undefined
      ? {}
      : { invocation: { source, id: invocation } }),
    ...(exact === undefined && prefix === undefined
      ? {}
      : {
          topics: {
            ...(exact === undefined ? {} : { exact: [exact] }),
            ...(prefix === undefined ? {} : { prefixes: [prefix] }),
          },
        }),
    ...(nonEmpty(opts.principal) === undefined ? {} : { principal: opts.principal }),
    ...(since === undefined ? {} : { since }),
    ...(until === undefined ? {} : { until }),
    ...(opts.cursor === undefined ? {} : { cursor: cursorFlag(opts.cursor) }),
    limit: opts.limit === undefined ? DEFAULT_LIMIT : positiveInteger('--limit', opts.limit),
  }
}

function timestampFlag(name: string, raw: string | undefined): string | undefined {
  const value = nonEmpty(raw)
  if (value === undefined) return undefined
  if (!ISO_TIMESTAMP.safeParse(value).success || !MILLISECOND_TIMESTAMP.test(value)) {
    throw new TypeError(
      `${name} must be a valid ISO-8601 timestamp with a timezone and at most millisecond precision (e.g. 2026-08-19T16:51:10.049Z)`,
    )
  }
  return new Date(value).toISOString()
}

function invocationFlag(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const value = raw.trim()
  if (!INVOCATION_ID.test(value)) {
    throw new TypeError(
      '--invocation must be an Invocation ID: 1 to 255 characters of A-Z, a-z, 0-9, ".", "_" and "-"',
    )
  }
  return value
}

function cursorFlag(raw: string): string {
  const value = raw.trim()
  if (!CURSOR_TOKEN.test(value)) {
    throw new TypeError('--cursor must be an opaque journal resume token (at least 8 characters)')
  }
  return value
}

/** Validate the record fields the CLI presentation consumes and retain the cursor, frontier and gap. */
export function acceptJournalPage(input: unknown): JournalPage {
  const page = JournalPageSchema.safeParse(input)
  if (page.success) return page.data
  const [issue] = page.error.issues
  const [section, index, ...field] = issue!.path
  if (section !== 'records' || typeof index !== 'number') {
    throw new TypeError(
      section === undefined || section === 'records'
        ? 'Kernel journal response must contain a records array'
        : `Kernel journal ${String(section)} ${section === 'cursor' ? 'must be text' : 'is invalid'}`,
    )
  }
  const record = `Kernel journal record ${index}`
  if (issue!.code === 'unrecognized_keys') {
    throw new TypeError(`${record}.${[...field, issue!.keys[0]].join('.')} is unsupported`)
  }
  if (field.length === 0 || issue!.message === 'invalid')
    throw new TypeError(`${record} is invalid`)
  if (issue!.message === 'missing') throw new TypeError(`${record} is missing ${field.join('.')}`)
  throw new TypeError(`${record}.${field.join('.')} ${issue!.message}`)
}

/** One journal read as the caller wrote it, for the commands that read on or resend it. */
interface JournalRead {
  /** The flags as given: `@self` stays `@self`, so the command resolves it again. */
  readonly opts: LogsOpts
  /** The cursor this read sent, given with --cursor or carried by --follow. */
  readonly cursor?: string
}

/**
 * What a page's gap means for its read. A refused cursor ends the read, since the Kernel served
 * nothing for it. Every other gap is a notice beside the records the page serves; `restarts` when
 * the cursor no longer continues, so the read goes on without one, from the oldest record it can serve.
 */
type JournalGapReport =
  | { readonly kind: 'notice'; readonly message: string; readonly restarts: boolean }
  | { readonly kind: 'refused'; readonly error: AstraleError }

/**
 * The one rendering of every gap kind the Kernel journal defines. The switch has no default: a kind
 * or a cursor reason added to the schema without its own case here does not compile.
 */
export function reportJournalGap(gap: JournalGap, read: JournalRead): JournalGapReport {
  switch (gap.kind) {
    case 'retention':
      return notice(
        gap.frontier.first === undefined
          ? 'Journal records after this cursor were evicted by retention'
          : `Journal records before position ${gap.frontier.first} were evicted by retention`,
        { restarts: true },
      )
    case 'recovery':
      return notice(
        `Old Host recovery: this journal serves no record at positions ${gap.from}–${gap.through} (a range of positions, not a count of records). Every read that starts before position ${gap.from} reports it, whatever its time window; it does not mean the journal stopped, and the records after it are served.`,
        { restarts: false },
      )
    case 'generation':
      return notice('The journal was recreated; records of the previous journal are gone', {
        restarts: true,
      })
    case 'cursor':
      return { kind: 'refused', error: refusedCursor(gap.reason, read) }
  }
}

function notice(message: string, { restarts }: { restarts: boolean }): JournalGapReport {
  return { kind: 'notice', message, restarts }
}

type CursorRefusal = Extract<JournalGap, { kind: 'cursor' }>['reason']

/**
 * A refused cursor fails the read with JOURNAL_CURSOR_INVALID, exit 1, like every Kernel refusal:
 * the request was not served, and a page with no records and no cursor would otherwise read as the
 * end of the journal. The hint ends with the command to send instead.
 */
function refusedCursor(reason: CursorRefusal, read: JournalRead): AstraleError {
  const cursor = read.cursor ?? '<cursor>'
  const sent = selectionFlags(read.opts)
  const refusal = {
    selection: {
      message:
        'The Kernel refused this journal cursor because the filters sent with it differ from those of the page that returned it',
      hint: `${CURSOR_RULE.resend} (this request sent ${sent.length === 0 ? 'no filters' : shellCommand(sent)}).`,
      next: resendCommand(
        read,
        targetFlags(read.opts),
        '<filters of the page that returned the cursor>',
        cursor,
      ),
    },
    visibility: {
      message:
        'The Kernel refused this journal cursor because it was issued under other read authority',
      hint: "Resend it on the Instance and as the identity (-i, --as) of the read that returned it, with that read's filters.",
      next: resendCommand(
        read,
        [],
        '<-i, --as and filters of the read that returned the cursor>',
        cursor,
      ),
    },
    stale: {
      message: 'The Kernel no longer accepts this journal cursor',
      hint: 'Read again without it; --since skips the records already read.',
      next: logsCommand(read.opts),
    },
  }[reason]
  const error = new AstraleError(
    'JOURNAL_CURSOR_INVALID',
    `${refusal.message}; this is not the end of the journal.`,
    `${refusal.hint} Run: ${refusal.next}`,
  )
  error.details = {
    gap: { kind: 'cursor', reason },
    ...(read.cursor === undefined ? {} : { cursor: read.cursor }),
    selection: journalSelection(read.opts),
    next: refusal.next,
  }
  return error
}

/** The selection a read sends the Kernel: its filters, without the cursor or the limit. */
function journalSelection(opts: LogsOpts): Omit<JournalInput, 'cursor' | 'limit'> {
  const { limit: _limit, ...selection } = buildJournalInput({ ...opts, cursor: undefined })
  return selection
}

/**
 * The command that reads on after `page`, as `--follow` would: the next page with its cursor, or,
 * once a gap retired the cursor, the same read without one.
 */
function readOn(page: JournalPage, notice: GapNotice | undefined, read: JournalRead) {
  if (page.cursor !== undefined) return logsCommand(read.opts, page.cursor)
  if (notice?.restarts === true && read.cursor !== undefined) return logsCommand(read.opts)
  return undefined
}

/** `astrale logs` on the same target, with the same filters, caller and limit, then `cursor`. */
export function logsCommand(opts: LogsOpts, cursor?: string): string {
  return shellCommand([
    'astrale',
    'logs',
    ...targetFlags(opts),
    ...selectionFlags(opts),
    ...readFlags(opts),
    ...(cursor === undefined ? [] : ['--cursor', cursor]),
  ])
}

/** A command with a placeholder the caller fills: the CLI cannot read a selection from an opaque cursor. */
function resendCommand(
  read: JournalRead,
  target: readonly string[],
  placeholder: string,
  cursor: string,
): string {
  const head = shellCommand(['astrale', 'logs', ...target])
  return `${head} ${placeholder} ${shellCommand([...readFlags(read.opts), '--cursor', cursor])}`
}

/** The selection flags as the Kernel receives them, timestamps in canonical UTC. */
function selectionFlags(opts: LogsOpts): string[] {
  const input = buildJournalInput({ ...opts, cursor: undefined })
  return [
    ...flag('--invocation', invocationFlag(opts.invocation)),
    ...flag('--since', input.since),
    ...flag('--until', input.until),
    ...flag('--topic', input.topics?.exact?.[0]),
    ...flag('--topic-prefix', input.topics?.prefixes?.[0]),
    ...flag('--principal', input.principal),
  ]
}

/** Flags of the read that are not part of the Kernel selection. */
function readFlags(opts: LogsOpts): string[] {
  return [
    ...flag('--caller', nonEmpty(opts.caller)),
    ...flag('--limit', opts.limit),
    ...(opts.follow ? ['--follow'] : []),
  ]
}

function flag(name: string, value: string | undefined): string[] {
  return value === undefined ? [] : [name, value]
}

/**
 * The Kernel records `caller` only when it differs from the principal, so a record without one
 * was a direct call made by its principal.
 */
function effectiveCaller(record: JournalRecord): string | undefined {
  return record.caller ?? record.principal
}

/**
 * Keep the records whose effective caller is exactly `caller`. The journal syscall has no caller
 * input, so the filter applies to each returned page; the cursor still advances past the page.
 */
export function selectCallerRecords(page: JournalPage, caller: string | undefined): JournalPage {
  const wanted = nonEmpty(caller)
  if (wanted === undefined) return page
  return { ...page, records: page.records.filter((record) => effectiveCaller(record) === wanted) }
}

/** Read one page of `read`; `opts` is its selection resolved, with the cursor to send. */
async function fetchPage(
  context: ConnectionContext,
  opts: LogsOpts,
  read: JournalRead,
): Promise<JournalPage> {
  const input = buildJournalInput(opts, context.target.kernelIssuer)
  let answer: unknown
  try {
    answer = await readThroughMaintenance(
      (options) => context.session.call(createPathCall(JOURNAL_PATH, input), options),
      resolveTimeoutMs(opts.timeout),
    )
  } catch (cause) {
    throw refusedCursorInput(cause, read) ?? cause
  }
  return selectCallerRecords(acceptJournalPage(answer), opts.caller)
}

/**
 * A Kernel whose cursor carries its selection refuses a cursor it will not continue as invalid input:
 * one issue JOURNAL_CURSOR_INVALID whose message says what to send instead. An older Kernel answers
 * with a `cursor` gap (see {@link reportJournalGap}). Either fails the read with
 * JOURNAL_CURSOR_INVALID, exit 1, and the hint ends with the same read without the cursor, which
 * always reads on. Returns undefined for every other failure.
 */
function refusedCursorInput(cause: unknown, read: JournalRead): AstraleError | undefined {
  if (!(cause instanceof ResponseError)) return undefined
  const issue = functionInputIssues(cause.reason).find(
    ({ code }) => code === 'JOURNAL_CURSOR_INVALID',
  )
  if (issue === undefined) return undefined
  const next = logsCommand(read.opts)
  const error = new AstraleError(
    'JOURNAL_CURSOR_INVALID',
    'The Kernel refused this journal cursor; this is not the end of the journal.',
    `${issue.message} Without the cursor, run: ${next}; --since skips the records already read.`,
    { cause },
  )
  error.details = {
    issue,
    ...(read.cursor === undefined ? {} : { cursor: read.cursor }),
    selection: journalSelection(read.opts),
    next,
  }
  return error
}

type ReadDependencies = { readonly run: typeof runKernelCommand }

/**
 * Read one journal page. A refused cursor fails the read; any other gap is reported on stderr
 * beside the page. The command that reads on is printed whole, filters included, so that an older
 * Kernel continues it too: on stderr for a person, as `next` in structured output.
 */
export async function readLogs(
  opts: LogsOpts,
  dependencies: ReadDependencies = { run: runKernelCommand },
): Promise<void> {
  const read: JournalRead = { opts, cursor: buildJournalInput(opts).cursor }
  await dependencies.run({
    opts,
    label: 'Kernel journal',
    fn: async (context) => {
      const page = await fetchPage(context, await resolveLogsOpts(opts, context), read)
      return { page, notice: admitGap(page, read) }
    },
    format: ({ page, notice }, format) => {
      const next = readOn(page, notice, read)
      if (isMachine(format) || format.format !== undefined) {
        output(next === undefined ? page : { ...page, next }, format)
      } else presentList([...page.records], format, journalProjection)
      if (notice !== undefined) reportGap(notice, format)
      if (next !== undefined && !isMachine(format) && format.format === undefined) {
        process.stderr.write(`  next: ${next}\n`)
      }
    },
  })
}

/** A gap the read reports beside its records. */
interface GapNotice {
  readonly message: string
  readonly gap: JournalGap
  readonly restarts: boolean
}

/** Fail the read on a refused cursor; return the notice of any other gap. */
function admitGap(page: JournalPage, read: JournalRead): GapNotice | undefined {
  if (page.gap === undefined) return undefined
  const report = reportJournalGap(page.gap, read)
  if (report.kind === 'refused') throw report.error
  return { message: report.message, gap: page.gap, restarts: report.restarts }
}

type FollowDependencies = {
  readonly run: typeof runKernelCommand
  readonly pause: (milliseconds: number) => Promise<void>
}

/** How far a read that emits each record once has come: the cursor it reads on with, the last record. */
interface JournalPosition {
  readonly cursor?: string
  readonly emitted: { readonly journal?: string; readonly sequence: number }
}

/** Where a read to the end sends what it finds: each new record, and each gap beside them. */
interface JournalSink {
  readonly record: (record: JournalRecord) => void
  readonly gap: (notice: GapNotice) => void
}

/**
 * Read from `position` until the Kernel returns no new cursor: it has served every record of the
 * selection up to the end of the journal. Records are emitted at most once per journal generation by
 * sequence. A new cursor means the Kernel stopped before the end, so the next page is read at once.
 * After retention or a new generation the Kernel returns no cursor, and the read resumes at the
 * oldest retained record. A refused cursor ends the read (see {@link reportJournalGap}). Returns the
 * position to read on from.
 */
async function readToEnd(
  context: ConnectionContext,
  resolved: LogsOpts,
  read: JournalRead,
  position: JournalPosition,
  sink: JournalSink,
): Promise<JournalPosition> {
  let { cursor, emitted } = position
  for (;;) {
    const sent: JournalRead = { opts: read.opts, ...(cursor === undefined ? {} : { cursor }) }
    const page = await fetchPage(context, { ...resolved, cursor }, sent)
    const notice = admitGap(page, sent)
    if (notice !== undefined) sink.gap(notice)
    if (page.frontier !== undefined && page.frontier.id !== emitted.journal) {
      emitted = { journal: page.frontier.id, sequence: 0 }
    }
    for (const record of page.records) {
      if (record.sequence <= emitted.sequence) continue
      sink.record(record)
      emitted = { ...emitted, sequence: record.sequence }
    }
    if (page.cursor !== undefined && page.cursor !== cursor) {
      cursor = page.cursor
      continue
    }
    if (notice?.restarts === true && cursor !== undefined) {
      cursor = undefined
      continue
    }
    return { ...(cursor === undefined ? {} : { cursor }), emitted }
  }
}

/**
 * Follow one admitted journal stream. Dependencies are explicit so routing is proven at the command boundary.
 *
 * The journal syscall is a finite read: a page that reaches the end of the journal carries no cursor,
 * so the next poll repeats the previous cursor and re-reads its tail. The follow reads to the end
 * (see {@link readToEnd}) and waits only once it has caught up. A gap is reported on stderr.
 */
export async function followLogs(
  opts: LogsOpts,
  dependencies: FollowDependencies = {
    run: runKernelCommand,
    pause: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  },
): Promise<void> {
  validateLogsOpts(opts)
  await dependencies.run({
    opts,
    label: 'Kernel journal',
    fn: async (context): Promise<never> => {
      const resolved = await resolveLogsOpts(opts, context)
      const sink: JournalSink = {
        record: (record) => printRecord(record, opts),
        gap: (notice) => reportGap(notice, opts),
      }
      const start = buildJournalInput(resolved).cursor
      let position: JournalPosition = {
        ...(start === undefined ? {} : { cursor: start }),
        emitted: { sequence: 0 },
      }
      for (;;) {
        position = await readToEnd(context, resolved, { opts }, position, sink)
        await dependencies.pause(FOLLOW_INTERVAL_MS)
      }
    },
  })
}

/** The records of one Invocation, as the read found them. */
interface InvocationRead {
  readonly invocation: { readonly source: string; readonly id: string }
  readonly records: readonly JournalRecord[]
  readonly notices: readonly GapNotice[]
}

/**
 * Read every journal record of one root Invocation and print each with its failure and nested causes.
 *
 * The Kernel selects the records whose root Invocation it is, under the issuer the selected Instance
 * issued it with: its own records and those of the calls nested in it. A selective read examines a
 * bounded part of the journal per page and can return a page with no records and a cursor, so the
 * read follows the cursors to the end of the journal. A `recovery` gap is not reported: it names
 * positions that hold no record, so it hides none of the Invocation's. An Invocation with no record
 * fails with INVOCATION_NOT_FOUND, exit 1.
 */
export async function readInvocation(
  opts: LogsOpts & { readonly invocation: string },
  dependencies: ReadDependencies = { run: runKernelCommand },
): Promise<void> {
  validateLogsOpts(opts)
  await dependencies.run({
    opts,
    label: 'Kernel journal',
    fn: async (context): Promise<InvocationRead> => {
      // With its source known, the --invocation flag always selects one Invocation.
      const invocation = buildJournalInput(opts, context.target.kernelIssuer).invocation!
      const records: JournalRecord[] = []
      const notices: GapNotice[] = []
      await refusingInvocationRead(opts, () =>
        readToEnd(
          context,
          opts,
          { opts },
          { emitted: { sequence: 0 } },
          {
            record: (record) => void records.push(record),
            gap: (notice) => void (notice.gap.kind === 'recovery' || notices.push(notice)),
          },
        ),
      )
      if (records.length === 0) throw invocationNotFound(invocation)
      return { invocation, records, notices }
    },
    format: ({ invocation, records, notices }, format) => {
      if (isMachine(format) || format.format !== undefined) output({ invocation, records }, format)
      else printInvocation(records)
      for (const notice of notices) reportGap(notice, format)
    },
  })
}

/** A Kernel refusal of an Invocation read becomes what the caller can do about it. */
async function refusingInvocationRead<Value>(
  opts: LogsOpts,
  work: () => Promise<Value>,
): Promise<Value> {
  try {
    return await work()
  } catch (cause) {
    if (!(cause instanceof ResponseError)) throw cause
    if (cause.code === ACCESS_DENIED) {
      throw new AstraleError(
        'JOURNAL_ACCESS_DENIED',
        'This identity may not read the journal of this Instance.',
        'Reading it takes the Kernel journal.reader Role, which an Instance administrator holds: read as such an identity (--as).',
        { cause },
      )
    }
    if (
      functionInputIssues(cause.reason).some(
        ({ path }) => path === '/invocation' || path?.startsWith('/invocation/'),
      )
    ) {
      throw new AstraleError(
        'JOURNAL_INVOCATION_UNSUPPORTED',
        "This Instance's Kernel does not select journal records by Invocation.",
        `Read the records around the failure with \`${shellCommand(['astrale', 'logs', ...targetFlags(opts), '--topic', 'function.invoke'])} --since <time>\`; each names its Invocation in correlation.rootInvocationId.`,
        { cause },
      )
    }
    throw cause
  }
}

function invocationNotFound(invocation: InvocationRead['invocation']): AstraleError {
  const error = new AstraleError(
    'INVOCATION_NOT_FOUND',
    `The journal of ${invocation.source} holds no record of Invocation ${invocation.id}.`,
    'Nothing was recorded for it on this Instance, retention has evicted its records, or it names a nested call: give the Invocation ID of the call a client made, on its Instance (-i).',
  )
  error.details = { invocation }
  return error
}

/** Diagnostics never share stdout with the records; machine modes get one JSON line. */
function reportGap({ message, gap }: GapNotice, opts: LogsOpts): void {
  if (isMachine(opts) || opts.format === 'json') {
    process.stderr.write(`${JSON.stringify({ warning: 'JOURNAL_GAP', message, gap })}\n`)
  } else log.warn(message)
}

function journalProjection(records: JournalRecord[]): ListProjection {
  const columns: Column[] = [
    { key: 'sequence', header: 'SEQ', color: chalk.dim },
    { key: 'timestamp', header: 'TIME', color: chalk.dim },
    { key: 'topic', header: 'TOPIC', color: chalk.cyan },
    { key: 'principal', header: 'PRINCIPAL', color: chalk.dim },
    { key: 'caller', header: 'CALLER', color: chalk.dim },
  ]
  return {
    columns,
    rows: records.map((record) => ({
      sequence: String(record.sequence),
      timestamp: record.occurredAt,
      topic: record.topic,
      principal: record.principal ?? '',
      caller: effectiveCaller(record) ?? '',
    })),
    paths: records.map((record) => String(record.sequence)),
  }
}

function printRecord(record: JournalRecord, opts: LogsOpts): void {
  // Machine follow is an NDJSON stream: one complete admitted record per line.
  if (isMachine(opts) || opts.format === 'json') {
    process.stdout.write(`${JSON.stringify(record)}\n`)
    return
  }
  process.stdout.write(
    `${chalk.dim(String(record.sequence).padStart(6))} ${chalk.dim(record.occurredAt)} ${chalk.cyan(record.topic)} ${chalk.dim(record.principal ?? '')} ${chalk.dim(effectiveCaller(record) ?? '')}\n`,
  )
}

/** Where in the Kernel a failure value was raised. */
const FailureLocationSchema = z.object({ topic: z.string(), phase: z.string() })

/**
 * The failure graph an operation record carries: each value once by id, the root first to read, and
 * the fields the Kernel withheld. Each error links its cause and, for an aggregate, its errors.
 */
const FailureSchema = z.object({
  version: z.literal(1),
  root: z.int(),
  values: z.array(
    z.discriminatedUnion('kind', [
      z.object({
        id: z.int(),
        kind: z.literal('error'),
        type: z.string(),
        message: z.string().optional(),
        code: z.string().optional(),
        data: z.record(z.string(), z.unknown()).optional(),
        cause: z.int().optional(),
        errors: z.array(z.int()).optional(),
        location: FailureLocationSchema.optional(),
      }),
      z.object({
        id: z.int(),
        kind: z.literal('value'),
        type: z.string(),
        value: z.unknown().optional(),
        location: FailureLocationSchema.optional(),
      }),
    ]),
  ),
  omissions: z.array(z.object({ at: z.int(), field: z.string(), reason: z.string() })),
})

type Failure = z.infer<typeof FailureSchema>

/** The operation fields the Invocation rendering reads; every other payload field stays for --json. */
const OperationPayloadSchema = z.object({
  outcome: z.string().optional(),
  code: z.string().optional(),
  callable: z.string().optional(),
  failure: z.unknown().optional(),
})

/**
 * Print each record of an Invocation, and under each failed operation its failure: the root error,
 * then each cause and aggregated error indented under the error it caused.
 */
function printInvocation(records: readonly JournalRecord[]): void {
  let failures = 0
  for (const record of records) {
    const payload = OperationPayloadSchema.safeParse(record.payload)
    const operation = payload.success ? payload.data : {}
    // Red marks the operations that carry a failure; a redirect or a cancellation is not one.
    const tone =
      operation.failure !== undefined
        ? chalk.red
        : operation.outcome === 'completed'
          ? chalk.green
          : String
    const outcome = operation.outcome === undefined ? '' : ` ${tone(operation.outcome)}`
    const code = operation.code === undefined ? '' : ` ${chalk.red(`[${operation.code}]`)}`
    process.stdout.write(
      `${chalk.dim(String(record.sequence).padStart(6))} ${chalk.dim(record.occurredAt)} ${chalk.cyan(record.topic)}${outcome}${code}${operation.callable === undefined ? '' : ` ${operation.callable}`}\n`,
    )
    if (operation.failure === undefined) continue
    failures += 1
    for (const line of failureLines(operation.failure)) process.stdout.write(`  ${line}\n`)
  }
  if (failures === 0) log.dim('No record of this Invocation carries a failure.')
}

function failureLines(input: unknown): string[] {
  const failure = FailureSchema.safeParse(input)
  if (failure.success) return renderFailure(failure.data)
  const omitted = z.object({ omitted: z.string() }).safeParse(input)
  return [
    chalk.dim(
      omitted.success
        ? `failure detail ${omitted.data.omitted}`
        : 'failure detail in a form this CLI does not read; see --json',
    ),
  ]
}

/** One line per value from the root, each cause or aggregated error two spaces under its parent. */
function renderFailure(failure: Failure): string[] {
  const values = new Map(failure.values.map((value) => [value.id, value]))
  const visited = new Set<number>()
  const lines: string[] = []
  const visit = (id: number, depth: number, label: string): void => {
    if (visited.has(id)) return
    visited.add(id)
    const value = values.get(id)
    if (value === undefined) return
    const indent = '  '.repeat(depth)
    const detail = (line: string) => lines.push(`${indent}  ${chalk.dim(line)}`)
    if (value.kind === 'value') {
      const thrown = value.value === undefined ? '' : `: ${JSON.stringify(value.value)}`
      lines.push(`${indent}${label}thrown ${value.type}${thrown}`)
    } else {
      const code = value.code === undefined ? '' : ` ${chalk.red(`[${value.code}]`)}`
      const message = value.message === undefined ? '' : `: ${value.message}`
      lines.push(`${indent}${label}${chalk.bold(value.type)}${code}${message}`)
    }
    if (value.location !== undefined) detail(`at ${value.location.topic} (${value.location.phase})`)
    if (value.kind === 'error' && value.data !== undefined && Object.keys(value.data).length > 0) {
      detail(`data ${JSON.stringify(value.data)}`)
    }
    for (const omission of failure.omissions.filter(({ at }) => at === id)) {
      detail(`omitted ${omission.field} (${omission.reason})`)
    }
    if (value.kind === 'value') return
    for (const child of [
      ...(value.cause === undefined ? [] : [value.cause]),
      ...(value.errors ?? []),
    ]) {
      visit(child, depth + 1, 'caused by ')
    }
  }
  visit(failure.root, 0, '')
  return lines
}

function validateLogsOpts(opts: LogsOpts): void {
  buildJournalInput(opts)
  const combined = INVOCATION_EXCLUDES.filter(
    ([, key]) => opts.invocation !== undefined && opts[key] !== undefined,
  ).map(([flag]) => flag)
  if (combined.length > 0) {
    throw new TypeError(
      `--invocation reads every record of one Invocation; it cannot be combined with ${combined.join(', ')}`,
    )
  }
  if (opts.follow && opts.format === 'yaml' && !opts.json && !opts.raw) {
    throw new TypeError('--follow does not support YAML; use --json for an NDJSON stream')
  }
}

function positiveInteger(flag: string, raw: string): number {
  const value = Number.parseInt(raw, 10)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${flag} must be a positive integer`)
  }
  return value
}

async function resolveLogsOpts(opts: LogsOpts, context: ConnectionContext): Promise<LogsOpts> {
  const principal = nonEmpty(opts.principal)
  const caller = nonEmpty(opts.caller)
  if (principal !== '@self' && caller !== '@self') return opts
  const { path } = await expandSelfInPath('@self', context)
  const self = path.startsWith('@') ? path.slice(1) : path
  return {
    ...opts,
    ...(principal === '@self' ? { principal: self } : {}),
    ...(caller === '@self' ? { caller: self } : {}),
  }
}

function nonEmpty(input: string | undefined): string | undefined {
  const value = input?.trim()
  return value ? value : undefined
}

export default {
  name: 'logs',
  description: 'Read or follow the authorized Kernel journal',
  afterHelpText: `
Behavior:
  Calls the public Kernel journal syscall and emits its { records, cursor, frontier, gap }
  page. Topic selection is exact or prefix-based; cursors are opaque backend tokens.
  A page with neither a cursor nor a gap reached the end of the selection.
  ${CURSOR_RULE.help}
  A gap names records evicted by retention, a recreated journal, or the positions an
  old Host recovery left without records: every read that starts before those
  positions reports that gap, whatever its time window, and it does not mean the
  journal stopped.
  Timestamps accept ISO-8601 with a timezone and millisecond precision; offsets
  are converted to canonical UTC (e.g. 2026-08-19T16:51:10.000Z).
  --follow reuses one Client Session, advances with the returned cursors and emits
  each record once. It reads the next page at once while the Kernel returns a new
  cursor, and polls every 2 s once caught up. With --json, follow output is NDJSON with one complete admitted
  record per line; YAML follow is unsupported. Gaps are reported on stderr (one JSON
  line with warning JOURNAL_GAP in machine modes), and after retention or a recreated
  journal the follow resumes at the oldest retained record. A refused cursor ends the
  follow with JOURNAL_CURSOR_INVALID, exit 1: run it again without --cursor.

  --principal filters in the Kernel by the executing principal: a Domain acting
  for a user (managed CLI, Console, astrale call) is the principal of its
  records. --caller keeps the records whose caller, the identity whose authority
  the operation exercised, matches; it filters each returned page, so --limit
  bounds the page before the filter. The Kernel records caller only when it
  differs from the principal, so the effective caller is caller, else principal;
  CALLER shows it. JSON output keeps the record as written. Both accept @self.

  --invocation reads every record of one root Invocation, the call a client made,
  and of the calls nested in it, on the selected Instance. It prints under each
  failed operation its failure: code, message and where it was raised, then each
  cause indented under the error it caused. JSON output is { invocation, records }.
  It takes no filter, --limit, --cursor or --follow. An Invocation without records
  fails with INVOCATION_NOT_FOUND: nothing was recorded for it on this Instance,
  retention evicted its records, or the ID is a nested call's. Reading the journal
  takes the Kernel journal.reader Role (JOURNAL_ACCESS_DENIED otherwise).

Examples:
  $ astrale logs -i staging --limit 50
  $ astrale logs --topic function.invoke
  $ astrale logs --topic-prefix function. --follow
  $ astrale logs --caller @self --topic-prefix function.
  $ astrale logs --since 2026-12-07T00:00:00Z
  $ astrale logs --since 2026-12-07T00:00:00.000Z --cursor <the cursor it returned>
  $ astrale logs -i staging --invocation <the Invocation ID of a failed call>
`,
  options: [
    { flags: '--since <timestamp>', description: 'Inclusive journal timestamp lower bound' },
    { flags: '--until <timestamp>', description: 'Inclusive journal timestamp upper bound' },
    { flags: '--topic <topic>', description: 'Match one exact topic' },
    { flags: '--topic-prefix <prefix>', description: 'Match one topic prefix' },
    { flags: '--principal <id>', description: 'Filter by executing principal identity ID' },
    { flags: '--caller <id>', description: 'Filter by effective caller identity ID' },
    { flags: '--limit <n>', description: `Maximum records (default: ${DEFAULT_LIMIT})` },
    { flags: '--cursor <token>', description: CURSOR_RULE.flag },
    { flags: '--follow', description: 'Poll using returned cursors until interrupted' },
    {
      flags: '--invocation <id>',
      description: "Read one Invocation's records and print its failure with its causes",
    },
  ],
  action: async (opts: LogsOpts) => {
    try {
      validateLogsOpts(opts)
    } catch (error) {
      failInput(error, opts)
    }
    if (opts.invocation !== undefined)
      await readInvocation({ ...opts, invocation: opts.invocation })
    else if (opts.follow) await followLogs(opts)
    else await readLogs(opts)
  },
} satisfies CommandDefinition
