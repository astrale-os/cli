import { isSnapshotStale, ResponseError } from '@astrale-os/sdk/client'
import { acceptImmutable, BoundaryError } from '@astrale-os/sdk/value'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import { classifyFailure } from '../connection/errors'
import { INTERNAL_ERROR, outcomeUnknown, requestState, sentAgain } from '../connection/reasons'
import { repeatDelay } from '../connection/resend'
import { DEFAULT_TIMEOUT_MS } from '../connection/timeouts'
import { AstraleError } from '../errors'
import { savedRequests } from '../state'

export const ISSUE_REPORT_PATH = '/:admin.astrale.ai:function.reportIssue'

export interface IssueTextRule {
  readonly maximum: number
  /** Whether an empty or whitespace-only text is accepted, as when an edit clears the body. */
  readonly blank?: boolean
}

/** The Issue title is its Kernel `Named.name`, at most 100 characters. */
export const ISSUE_TITLE: IssueTextRule = { maximum: 100 }
/** The Issue body, as Admin's `reportIssue` input declares it. */
export const ISSUE_BODY: IssueTextRule = { maximum: 50_000 }

/**
 * Refuse a report text that cannot be sent, naming its field as the user wrote it. `missing` tells
 * how to provide a text that is empty.
 */
export function admitIssueText(
  field: string,
  value: string,
  rule: IssueTextRule,
  missing?: string,
): string {
  const problem = issueTextProblem(value, rule)
  if (problem === undefined) return value
  const empty = value.trim() === ''
  throw new AstraleError('ISSUE_INPUT_INVALID', `${field} ${problem}.`, empty ? missing : undefined)
}

function issueTextProblem(value: string, { maximum, blank = false }: IssueTextRule) {
  if (!blank && value.trim() === '') return `is empty; write 1–${count(maximum)} characters`
  if (value.length > maximum)
    return `has ${count(value.length)} characters; the limit is ${count(maximum)}`
  // Admin receives portable strings only: Unicode scalar values, without U+0000.
  if (value.includes('\u0000')) return 'contains a NUL character (U+0000), which cannot be sent'
  if (!value.isWellFormed())
    return 'contains an unpaired surrogate (invalid Unicode), which cannot be sent'
  return undefined
}

const count = (value: number) => value.toLocaleString('en-US')

export const issueContentSchema = z.strictObject({
  title: z.string(),
  body: z.string(),
  context: z.record(z.string(), z.json()).optional(),
})
const payloadSchema = issueContentSchema.extend({ requestId: z.uuid() })
const scopeSchema = z.strictObject({
  kernelIssuer: z.string().min(1),
  domainIssuer: z.string().min(1),
  principal: z.string().min(1),
})
const pendingSchema = z.strictObject({
  version: z.literal(1),
  /** No send so far can have created the report. Absent, one may have, or its sender was stopped. */
  ranNothing: z.literal(true).optional(),
  scope: scopeSchema,
  payload: payloadSchema,
})
const receiptSchema = z.strictObject({
  id: z.string().min(1),
  reference: z.string().min(1).max(32),
})

export type IssueContent = z.infer<typeof issueContentSchema>
export type IssueScope = z.infer<typeof scopeSchema>
export type IssuePayload = z.infer<typeof payloadSchema>
export type IssueReceipt = z.infer<typeof receiptSchema>

/**
 * Persist before dispatch. This receipt log belongs only to issue reporting: it keeps a request
 * that can still be accepted for `--retry`, and drops one that can never be sent, or that Admin
 * refused: at once when no earlier send can have created the report, else only when Admin would
 * refuse it again the same way, saying that the report may exist.
 */
export async function submitIssue(input: {
  readonly content?: IssueContent
  readonly retry?: string
  readonly scope: IssueScope
  readonly directory: string
  readonly send: (payload: IssuePayload, timeoutMs: number) => Promise<unknown>
  /** The time of the whole submission: its sends and the pause between them. */
  readonly timeoutMs?: number
  readonly sleep?: (ms: number) => Promise<void>
  readonly warn?: (message: string) => void
}): Promise<IssueReceipt> {
  if ((input.content === undefined) === (input.retry === undefined))
    throw new AstraleError(
      'ISSUE_INPUT_INVALID',
      'Provide a title and body, or --retry <request-id>.',
    )
  const requestId = input.retry ?? randomUUID()
  if (!z.uuid().safeParse(requestId).success)
    throw new AstraleError('ISSUE_RETRY_INVALID', 'The retry request ID must be a UUID.')
  const requests = savedRequests(input.directory, pendingSchema)
  const scope = scopeSchema.parse(input.scope)
  const forget = () =>
    requests
      .forget(requestId)
      .catch(() =>
        input.warn?.(`The local retry file of request ${requestId} could not be removed.`),
      )
  let pending: z.infer<typeof pendingSchema>
  let sentBefore = false
  if (input.retry !== undefined) {
    try {
      pending = await requests.read(requestId)
    } catch (cause) {
      throw new AstraleError(
        'ISSUE_RETRY_UNAVAILABLE',
        'The pending report could not be read.',
        'Use the request ID printed by the failed submission.',
        { cause },
      )
    }
    if (
      pending.payload.requestId !== requestId ||
      pending.scope.kernelIssuer !== scope.kernelIssuer ||
      pending.scope.domainIssuer !== scope.domainIssuer ||
      pending.scope.principal !== scope.principal
    )
      throw new AstraleError(
        'ISSUE_RETRY_SCOPE_CHANGED',
        'This report belongs to another Admin or identity.',
        'Retry with the same Admin and authenticated identity used for the original submission.',
      )
    try {
      admitPayload(pending.payload)
    } catch (refusal) {
      // Saved by an earlier CLI under looser rules: no retry can send it.
      await forget()
      throw refusal
    }
    sentBefore = pending.ranNothing !== true
    // Stopped during this send, nothing would tell whether it created the report.
    if (!sentBefore) await requests.save(requestId, withoutProof(pending))
  } else {
    pending = pendingSchema.parse({ version: 1, scope, payload: { ...input.content, requestId } })
    admitPayload(pending.payload)
    await requests.save(requestId, pending)
  }

  const delivery = await deliver(pending.payload, {
    send: input.send,
    deadline: Date.now() + (input.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    sleep: input.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  })
  const { receipt } = delivery
  if (receipt === undefined) {
    const { cause } = delivery
    // Whether any send, this command's or an earlier one's, may have created the report.
    const mayExist = sentBefore || delivery.mayExist
    const refusal = refused(cause)
    if (refusal && !mayExist) {
      // Sending the same request again is refused the same way: nothing is kept to retry.
      await forget()
      throw cause
    }
    const failure = classifyFailure(cause)
    const summary = `${failure.message.replace(/\.$/, '')} (${failure.code})`
    const retry = `astrale issue --retry ${requestId}`
    if (refusal && !accessRefused(cause)) {
      await forget()
      throw new AstraleError(
        'ISSUE_REFUSED',
        `Admin refused the report when it was sent again: ${summary}. An earlier send may have created it.`,
        'Look for it with `astrale issue list`. The request is not kept: sent again, it would be refused the same way.',
        { cause },
      )
    }
    if (!mayExist) {
      await requests
        .save(requestId, { ...pending, ranNothing: true })
        .catch(() => input.warn?.(`The saved request ${requestId} could not be updated.`))
    }
    throw refusal
      ? new AstraleError(
          'ISSUE_NOT_CONFIRMED',
          `Admin refused the report when it was sent again: ${summary}. An earlier send may have created it, so the original request is saved.`,
          `Look for it with \`astrale issue list\`. If it is not there, resolve the refusal, then retry without changing its context: ${retry}`,
          { cause },
        )
      : new AstraleError(
          'ISSUE_NOT_CONFIRMED',
          `Admin has not confirmed the report: ${summary}. The original request is saved.`,
          `Retry without changing its context: ${retry}`,
          { cause },
        )
  }
  await requests
    .forget(requestId)
    .catch(() =>
      input.warn?.(
        `Report ${receipt.reference} was accepted; its local retry file could not be removed.`,
      ),
    )
  return receipt
}

function withoutProof({ ranNothing: _, ...request }: z.infer<typeof pendingSchema>) {
  return request
}

/** What became of a request: Admin's receipt, or the failure of its last send. */
type Delivery =
  | { readonly receipt: IssueReceipt }
  | {
      readonly receipt?: never
      readonly cause: unknown
      /** One of its sends may have created the report, whatever the last one answered. */
      readonly mayExist: boolean
    }

/**
 * Send once, and once more when the same request may be accepted now, after the delay the refusal
 * asks for and within the command's time. This is the one call sent again without a proof that it
 * did not run: Admin's reporting Project finds a report by the request id it carries and answers it,
 * and refuses to write a second one under that id.
 */
async function deliver(
  payload: IssuePayload,
  {
    send,
    deadline,
    sleep,
  }: {
    readonly send: (payload: IssuePayload, timeoutMs: number) => Promise<unknown>
    readonly deadline: number
    readonly sleep: (ms: number) => Promise<void>
  },
): Promise<Delivery> {
  let mayExist = false
  for (let resent = false; ; resent = true) {
    const sent = Date.now()
    try {
      return { receipt: receiptSchema.parse(await send(payload, Math.max(1, deadline - sent))) }
    } catch (cause) {
      mayExist ||= mayHaveCreated(cause)
      const repeatable =
        cause instanceof ResponseError && (cause.code === 5001 || isSnapshotStale(cause))
      const delayMs =
        resent || !repeatable
          ? undefined
          : repeatDelay(cause, { sent, refused: Date.now(), deadline })
      if (delayMs === undefined) return { cause, mayExist }
      await sleep(delayMs)
    }
  }
}

/** What is known of Admin's `reportIssue`. */
const REPORT_ISSUE = { plain: true } as const

/** Whether the send `cause` ended, or one the transport sent before it, may have created the report. */
function mayHaveCreated(cause: unknown): boolean {
  return refused(cause)
    ? sentAgain(cause, REPORT_ISSUE)
    : requestState(cause, REPORT_ISSUE).kind === 'unknown'
}

/** Whether a sign-in or a grant can lift the refusal: Admin did not judge the report itself. */
function accessRefused({ code }: ResponseError): boolean {
  return code >= 2001 && code <= 2004
}

/**
 * Whether Admin refused the request itself, so that sending it again is refused the same way: every
 * Kernel answer that leaves no unknown outcome, and INTERNAL_ERROR, which projects a defect of the
 * callable that the same request meets again, not a lost answer. A failure that is no Kernel answer
 * (transport loss, a closed session, an unreadable answer) leaves the outcome unknown. It speaks of
 * its own send alone.
 */
function refused(cause: unknown): cause is ResponseError {
  if (!(cause instanceof ResponseError)) return false
  return (cause.code === INTERNAL_ERROR || !outcomeUnknown(cause.code)) && !isSnapshotStale(cause)
}

/** Refuse, before anything is saved or sent, a request the Kernel client would never send. */
function admitPayload(payload: IssuePayload): void {
  admitIssueText('The title', payload.title, ISSUE_TITLE)
  admitIssueText('The body', payload.body, ISSUE_BODY)
  try {
    acceptImmutable(payload)
  } catch (cause) {
    if (!(cause instanceof BoundaryError)) throw cause
    throw new AstraleError('ISSUE_INPUT_INVALID', `The report cannot be sent: ${cause.message}.`)
  }
}
