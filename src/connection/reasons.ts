import { AuthValueError } from '@astrale-os/sdk/auth'
import { InexpressibleError, ResponseError, TransportError } from '@astrale-os/sdk/client'
import { isNodeId, NodeId } from '@astrale-os/sdk/graph/node'
import { PathError } from '@astrale-os/sdk/graph/path'

import { AstraleError } from '../errors'
import { formatBytes } from '../lib/terminal/format'
import { INSTALL_CAUSES, type InstallCause } from './install-causes'
import { CliOutdatedError } from './unreadable'

/** The Kernel's INTERNAL_ERROR: a defect of the Host or of the callable. */
export const INTERNAL_ERROR = 5000

/**
 * Kernel answers that do not say whether the call had its effect: OUTCOME_UNKNOWN (5002) and, from
 * a Host before kernel-host-v1.0.0-beta.74, also CANCELLED (4004), DEADLINE_EXCEEDED (4005),
 * INTERNAL_ERROR (5000) and BACKEND_UNAVAILABLE (5001). Those four can be refusals too. The code
 * alone decides: what an unknown outcome advises is also right after a refusal, never the reverse.
 */
const OUTCOME_UNKNOWN_CODES: ReadonlySet<number> = new Set([4004, 4005, INTERNAL_ERROR, 5001, 5002])

/** Whether a Kernel answer leaves unknown if the call had its effect, from its code alone. */
export function outcomeUnknown(code: number): boolean {
  return OUTCOME_UNKNOWN_CODES.has(code)
}

/** Never exported: only {@link requestState} can say that a request had no effect. */
declare const established: unique symbol

/**
 * What became of one request that can change something, once the command that sent it failed:
 * - `unsent`: it never left this machine;
 * - `refused`: the Kernel answered that it ran nothing of it, and nothing of it will run by itself.
 *   Only `recordedNothing` also says that no Execution was recorded under its operation;
 * - `unknown`: it may have had its effect, or still may: the `execution` the Kernel recorded for it,
 *   when its answer names one, or `startedNothing`, when only the same request sent before this one
 *   can have;
 * - `started`: the Kernel answered the Execution that runs it.
 */
export type RequestState =
  | { readonly kind: 'unsent'; readonly [established]: true }
  | { readonly kind: 'refused'; readonly recordedNothing?: true; readonly [established]: true }
  | { readonly kind: 'unknown'; readonly execution?: NodeId; readonly startedNothing?: true }
  | { readonly kind: 'started'; readonly execution: NodeId }

/** What its command knows of a request beside how it failed. */
export interface RequestKnowledge {
  /** The Execution the Kernel answered for it. */
  readonly execution?: NodeId
  /** The same request was sent before: what happens to this send says nothing of that one. */
  readonly sentBefore?: boolean
  /**
   * It calls a plain Function, not a durable one, of a Domain on its own server: the Kernel records
   * nothing for it. Absent, the command cannot tell.
   */
  readonly plain?: boolean
  /**
   * It is an install or uninstall, so an answer {@link installRefused} reads shows that this send
   * started nothing. Under a `fresh` operation, one its command made, no other request used that
   * operation, so nothing started; a request sent before may use a `named` one.
   */
  readonly installation?: 'fresh' | 'named'
  /** How many Domains that install or uninstall names, when its command knows it. */
  readonly entries?: number
}

/**
 * The one place that decides what a failure says of the request it ended. Only a failure known to
 * precede the send, a Kernel answer that is a refusal, or one declared undispatched, says that
 * nothing started: every other one, an interrupt or an answer this CLI cannot read included, leaves
 * the outcome unknown. So does any failure of a request the CLI's transport sent again after a
 * refusal of the Kernel, unless that one proves that nothing was left behind ({@link
 * declarationProves}): it speaks of the last send alone.
 *
 * A refusal its code alone shows is `refused` for an install or uninstall too, although an Execution
 * may be recorded that no run follows: nothing of it runs unless that operation is sent again. This
 * is the one place to change for such a refusal to leave the outcome unknown instead.
 */
export function requestState(error: unknown, known: RequestKnowledge = {}): RequestState {
  if (known.execution !== undefined) return { kind: 'started', execution: known.execution }
  const kind = sentAgain(error, known) ? 'unknown' : failedSend(error, known)
  if (kind === 'unknown') {
    const execution = known.installation === undefined ? undefined : recordedExecution(error)
    return { kind, ...(execution === undefined ? {} : { execution }) }
  }
  const alone =
    known.sentBefore !== true && (known.installation !== 'named' || failedSend(error) !== 'unknown')
  if (!alone) return { kind: 'unknown', startedNothing: true }
  const recordedNothing =
    known.installation !== undefined &&
    error instanceof ResponseError &&
    installRefused(error, known.entries)
  return { kind, ...(recordedNothing ? { recordedNothing } : {}) } as RequestState
}

/** Whose address answered: the Kernel itself, or the Domain it routed the request to. */
export type Hop = 'kernel' | 'domain'

/**
 * Whether a refusal by which `hop` declared that it dispatched nothing of a request proves that the
 * request left nothing behind. This is the one place that decides it. From the address of a Domain it
 * does. From the Kernel's it does only for a `plain` Function of a Domain on its own server, which
 * the Kernel only redirects to. Where the Kernel records an Execution, for an install, an uninstall
 * or a durable Function, some released Kernels can declare it after a record whose own answer was
 * lost. Once every Host runs a Kernel that no longer does, it is always a proof.
 */
function declarationProves(hop: Hop, plain: boolean | undefined): boolean {
  return hop === 'domain' || plain === true
}

/** The declared refusals, each with the hop whose response declared it. */
const UNDISPATCHED = new WeakMap<object, Hop>()

/** Keep that `hop` declared, with this refusal, that it dispatched none of the request. */
export function markUndispatched(refusal: ResponseError, hop: Hop): void {
  UNDISPATCHED.set(refusal, hop)
}

/** The hop that declared, with this refusal, that it dispatched none of the request. */
export function undispatchedBy(failure: unknown): Hop | undefined {
  return typeof failure === 'object' && failure !== null ? UNDISPATCHED.get(failure) : undefined
}

/** Whether `failure` is a declared refusal that proves that its send left nothing behind. */
export function undispatched(failure: unknown, { plain }: RequestKnowledge = {}): boolean {
  const hop = undispatchedBy(failure)
  return hop !== undefined && declarationProves(hop, plain)
}

/**
 * The failures of requests the Kernel was sent more than once, as each surfaced: whether it declared
 * each refusal before the last send undispatched. What a Domain is sent again it always declared.
 */
const SENT_AGAIN = new WeakMap<object, { readonly declared: boolean }>()

/** Keep that `failure` ended a request the Kernel had refused before, and how. */
export function markSentAgain(
  failure: unknown,
  before: { readonly declared: boolean } = { declared: false },
): void {
  if (typeof failure === 'object' && failure !== null) SENT_AGAIN.set(failure, before)
}

/** Whether `failure` ended a request sent before, by a send that may have left something behind. */
export function sentAgain(failure: unknown, { plain }: RequestKnowledge = {}): boolean {
  if (typeof failure !== 'object' || failure === null) return false
  const before = SENT_AGAIN.get(failure)
  return before !== undefined && !(before.declared && declarationProves('kernel', plain))
}

/** The refusals for now of a Domain whose response declared nothing: a Function can pass them on. */
const PASSED_ON = new WeakSet<object>()

/** Keep that a Domain answered with `refusal`, for now, without declaring that nothing ran. */
export function markPassedOn(refusal: ResponseError): void {
  PASSED_ON.add(refusal)
}

/** Whether `failure` can be the refusal a Function of a Domain met after it wrote, and passed on. */
export function passedOn(failure: unknown): boolean {
  return typeof failure === 'object' && failure !== null && PASSED_ON.has(failure)
}

function failedSend(
  error: unknown,
  known: RequestKnowledge = {},
): 'unsent' | 'refused' | 'unknown' {
  const { installation, entries } = known
  if (error instanceof ResponseError) {
    return outcomeUnknown(error.code) &&
      !undispatched(error, known) &&
      !(installation !== undefined && installRefused(error, entries))
      ? 'unknown'
      : 'refused'
  }
  if (error instanceof InexpressibleError) return 'refused'
  if (error instanceof TransportError) {
    const { context } = error
    return context.kind === 'acquisition' || context.delivery === 'not-sent' ? 'unsent' : 'unknown'
  }
  if (error instanceof CliOutdatedError) return 'unknown'
  return error instanceof AstraleError ||
    error instanceof AuthValueError ||
    error instanceof PathError
    ? 'unsent'
    : 'unknown'
}

/** OUTCOME_UNKNOWN: the Kernel cannot say whether the call had its effect. */
const OUTCOME_UNKNOWN = 5002

/** BACKEND_UNAVAILABLE: a backend of the Kernel, or a deployment it reads, did not answer. */
const BACKEND_UNAVAILABLE = 5001

/**
 * The causes that show an install or uninstall call recorded nothing, so started nothing, although
 * its code leaves the outcome unknown: a closed list. A cause belongs here only while every Kernel
 * that states it holds the rule that it answers a call with it before it writes the Execution, and
 * never once that write was sent. Any other cause, one of a later Kernel included, proves nothing:
 * - `DEPLOYMENT_UNREACHABLE`: a call that carries a delivery token reads each deployment before it
 *   records anything. Read later, by the run, it is the recorded end of an Execution, never the
 *   answer to the call.
 *
 * `RECORD_UNAVAILABLE` is not one: a Kernel can also answer it after a write whose own answer was
 * lost, and that Execution may still be recorded. Nor is `CHANGE_ACTIVE`, for the same reason: its
 * code alone shows that the call ran nothing, not that it recorded nothing.
 */
const RECORDED_NOTHING_CAUSES: ReadonlySet<unknown> = new Set<InstallCause>([
  'DEPLOYMENT_UNREACHABLE',
])

/**
 * Whether the answer to an install or uninstall call, the Execution it started not yet answered,
 * proves that this send recorded nothing, where its code does not even say that it ran nothing: a
 * backend failure with a cause of {@link RECORDED_NOTHING_CAUSES}, or with no cause and the entry
 * of the request it was met on. The Kernel names an entry alone when its storage did not answer
 * while it read or kept what the request names, before it writes the Execution. An entry the request
 * of `entries` Domains does not hold proves nothing. It says nothing of another send under the same
 * operation.
 */
function installRefused({ code, reason }: ResponseError, entries: number | undefined): boolean {
  if (code !== BACKEND_UNAVAILABLE || reasonCode(reason) !== 'SCHEMA_BACKEND_FAILED') return false
  const details = record(reason) && record(reason.details) ? reason.details : {}
  const entry = requestEntry(details.path)
  if (details.cause === undefined) {
    return entry !== undefined && entries !== undefined && entry < entries
  }
  const outside = entry !== undefined && entries !== undefined && entry >= entries
  return RECORDED_NOTHING_CAUSES.has(details.cause) && !outside
}

/**
 * The Execution an unknown outcome of an install or uninstall names: the Kernel recorded it, and
 * its run may have started. The Kernel names none when it cannot tell that it recorded one.
 */
function recordedExecution(error: unknown): NodeId | undefined {
  if (!(error instanceof ResponseError) || error.code !== OUTCOME_UNKNOWN) return undefined
  const { reason } = error
  if (reasonCode(reason) !== 'FUNCTION_OUTCOME_UNKNOWN' || !record(reason)) return undefined
  return executionId(record(reason.details) ? reason.details.execution : undefined)
}

/**
 * An Execution id the details of an answer name, for the commands that follow it: the characters the
 * Kernel gives one, never one that starts as a flag.
 */
function executionId(input: unknown): NodeId | undefined {
  return typeof input === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(input) && isNodeId(input)
    ? NodeId(input)
    : undefined
}

/** What is known of a call that can have run. */
export const MAY_HAVE_RUN = 'It may have run.'

/** What to do about a call that may have run, when nothing identifies it to the Kernel. */
export const MAY_HAVE_RUN_HINT = 'It may have run: check before repeating it.'

/** The Kernel's AUTH_INVALID: it does not accept the presented credential (an unregistered account too). */
export const CREDENTIAL_REFUSED = 2002

/**
 * A 2002 does not say whether the Kernel knows no Identity for this account or no longer accepts
 * its credential. A fresh sign-in renews only the credential, so it cannot help an account that was
 * never given access.
 */
export const CREDENTIAL_REFUSED_HINT =
  'This Kernel does not accept this identity. If this account has no access to it, signing in again does not help: ask an administrator for an invitation. If it had access, sign in again with `astrale auth login`.'

export function credentialRefused(error: unknown): error is ResponseError {
  return error instanceof ResponseError && error.code === CREDENTIAL_REFUSED
}

export type FunctionInputIssue = Readonly<{
  code: string
  path?: string
  message: string
}>

export type QueryInputRepair =
  | Readonly<{ phase: 'decode' | 'input'; path: string }>
  | Readonly<{ phase: 'plan'; issue: string; path?: string }>
  | Readonly<{
      phase: 'limit'
      limit: string
      maximum: number
      actual: number
      path?: string
    }>

const JSON_POINTER = /^(?:\/(?:[^~/]|~[01])*)*$/u
const MAXIMUM_FUNCTION_ISSUES = 32
const MAXIMUM_FUNCTION_ISSUE_MESSAGE_LENGTH = 512

export function reasonCode(reason: unknown): string | undefined {
  if (!record(reason) || typeof reason.code !== 'string') return undefined
  return stableCode(reason.code) ? reason.code : undefined
}

/** Admit only bounded caller-safe Function input issues established by the Kernel. */
export function functionInputIssues(reason: unknown): readonly FunctionInputIssue[] {
  if (!reasonWithCode(reason, 'FUNCTION_INPUT_INVALID')) return Object.freeze([])
  const issues = reason.details.issues
  if (!Array.isArray(issues)) return Object.freeze([])
  return Object.freeze(
    issues.slice(0, MAXIMUM_FUNCTION_ISSUES).flatMap((candidate): FunctionInputIssue[] => {
      if (
        !record(candidate) ||
        typeof candidate.code !== 'string' ||
        !stableCode(candidate.code) ||
        typeof candidate.message !== 'string' ||
        candidate.message.length === 0 ||
        candidate.message.length > MAXIMUM_FUNCTION_ISSUE_MESSAGE_LENGTH ||
        candidate.message.normalize('NFC') !== candidate.message ||
        containsControl(candidate.message) ||
        (candidate.path !== undefined && !coordinate(candidate.path))
      ) {
        return []
      }
      return [
        Object.freeze({
          code: candidate.code,
          ...(candidate.path === undefined ? {} : { path: candidate.path }),
          message: candidate.message,
        }),
      ]
    }),
  )
}

/** Whether the Kernel could not read a query document, rather than refuse what it asks. */
export function unreadQuery(reason: unknown): boolean {
  return (
    reasonWithCode(reason, 'QUERY_INPUT_INVALID') &&
    (reason.details.phase === 'decode' || reason.details.phase === 'input')
  )
}

/** Admit only public Query-input repair variants; unknown details remain machine-only. */
export function queryInputRepair(reason: unknown): QueryInputRepair | undefined {
  if (!reasonWithCode(reason, 'QUERY_INPUT_INVALID')) return undefined
  const details = reason.details
  if (details.phase === 'decode' || details.phase === 'input') {
    if (!exact(details, ['phase', 'path']) || !coordinate(details.path)) return undefined
    return Object.freeze({ phase: details.phase, path: details.path })
  }
  if (details.phase === 'plan') {
    const fields = details.path === undefined ? ['phase', 'issue'] : ['phase', 'issue', 'path']
    if (
      !exact(details, fields) ||
      typeof details.issue !== 'string' ||
      !stableCode(details.issue) ||
      (details.path !== undefined && !coordinate(details.path))
    ) {
      return undefined
    }
    return Object.freeze({
      phase: 'plan',
      issue: details.issue,
      ...(details.path === undefined ? {} : { path: details.path }),
    })
  }
  if (details.phase !== 'limit') return undefined
  const fields =
    details.path === undefined
      ? ['phase', 'limit', 'maximum', 'actual']
      : ['phase', 'limit', 'maximum', 'actual', 'path']
  if (
    !exact(details, fields) ||
    typeof details.limit !== 'string' ||
    !Number.isSafeInteger(details.maximum) ||
    (details.maximum as number) < 0 ||
    !Number.isSafeInteger(details.actual) ||
    (details.actual as number) <= (details.maximum as number) ||
    (details.path !== undefined && !coordinate(details.path))
  ) {
    return undefined
  }
  return Object.freeze({
    phase: 'limit',
    limit: details.limit,
    maximum: details.maximum as number,
    actual: details.actual as number,
    ...(details.path === undefined ? {} : { path: details.path }),
  })
}

/** What the details of a Schema refusal tell a person: what was refused, and what to do about it. */
export interface SchemaRefusal {
  readonly facts: readonly string[]
  readonly hint?: string
}

/** What a request expected of the Domains it names, as it was sent. */
export interface RequestGuards {
  /** The revision each Domain was expected to be installed at, `null` for "not installed". */
  readonly revisions: readonly (string | null)[]
  /** The release each deployment was expected to serve. */
  readonly releases: readonly string[]
  /** The origins whose issuer change the request consented to. */
  readonly consents: readonly string[]
  /** The deployment URL of each Domain, in the order the Kernel counts them; absent when unsure. */
  readonly addresses?: readonly string[]
}

export const ADDRESS_NOT_PUBLIC_HINT =
  'Expose the Domain through a public HTTPS URL or public tunnel, then retry.'

/**
 * Whose refusal it is: one of the Kernel's install, upgrade, uninstall and repair session
 * operations, whose `details.cause` names a cause of {@link INSTALL_CAUSES}, or any other call's,
 * whose callable may refuse under the same codes with a `cause` of its own, as a Domain Function can.
 */
export type Refused = 'installation' | 'call'

/**
 * A refused install, upgrade or uninstall in a person's terms. The one place that words it, whether
 * the Kernel refused at once or ended the Execution; only a refusal for stored data is worded with
 * its report. A refusal that states its cause (`details.cause`) is worded by that cause alone, so a
 * sentence written for one cause is never shown for another: a cause this CLI does not know shows
 * only what its details state. A refusal without a cause is worded by its code and public details,
 * as the Kernel may answer one fixed message per code. A detail whose shape is not the published one
 * is left out, so only what the Kernel stated is shown, and a next step is given only for a cause it
 * identifies. `refused` says whose refusal it is: another call's is worded as if it stated no cause.
 * `guards` is what the refused request expected, when the command that renders the refusal sent it.
 *
 * Its next steps are those of a request that ended: that nothing was installed, or to install again.
 * While the outcome is `unknown` none of them is given, whatever the cause: the cause is named
 * instead, and what became of the request says what to do.
 */
export function schemaRefusal(
  refused: Refused,
  code: string | undefined,
  input: unknown,
  guards?: RequestGuards,
  unknown = false,
): SchemaRefusal {
  const details = record(input) ? input : {}
  if (unknown) {
    const { facts } = schemaRefusal(refused, code, input, guards)
    const { cause } = details
    const named =
      refused === 'installation' &&
      statesCause(code) &&
      typeof cause === 'string' &&
      stableCode(cause)
    return { facts: named ? [...new Set([`cause: ${cause}`, ...facts])] : facts }
  }
  if (details.cause === undefined || refused !== 'installation' || !statesCause(code)) {
    return codeRefusal(code, details, guards)
  }
  const { cause } = details
  return typeof cause === 'string' && Object.hasOwn(CAUSE_WORDING, cause)
    ? CAUSE_WORDING[cause as InstallCause](details, guards)
    : {
        facts: [
          ...(typeof cause === 'string' && stableCode(cause) ? [`cause: ${cause}`] : []),
          ...stated(details, guards),
        ],
      }
}

/** The codes the install causes answer under, and any Schema code of a later Kernel. */
const CAUSE_CODES: ReadonlySet<string> = new Set(Object.values(INSTALL_CAUSES))

function statesCause(code: string | undefined): boolean {
  return code !== undefined && (CAUSE_CODES.has(code) || code.startsWith('SCHEMA_'))
}

/** A refusal without a cause, worded by its code: what a Kernel released before causes answers. */
function codeRefusal(
  code: string | undefined,
  details: Details,
  guards: RequestGuards | undefined,
): SchemaRefusal {
  switch (code) {
    case 'SCHEMA_REQUIREMENTS_UNSATISFIED':
      return requirementsRefusal(details.denials)
    case 'SCHEMA_REVISION_CONFLICT':
      return revisionRefusal(details, guards)
    case 'SCHEMA_DEPENDENCY_MISSING': {
      const { origin, dependency } = printed(details)
      if (origin === undefined || dependency === undefined) return originRefusal(details)
      return { facts: [`${requirement(details)}, installed and ready${found(details)}`] }
    }
    case 'SCHEMA_DEPENDENTS_PRESENT':
      return dependentsRefusal(details)
    case 'SCHEMA_UPGRADE_INCOMPATIBLE':
      return upgradeRefusal(details)
    case 'SCHEMA_PURGEABLE_MINIMUM':
      return purgeableRefusal(details)
    case 'SCHEMA_DOMAIN_ADDRESS_NOT_PUBLIC':
      return { facts: [], hint: ADDRESS_NOT_PUBLIC_HINT }
    case 'SCHEMA_NOT_FOUND':
    case 'SCHEMA_ARTIFACT_INVALID':
    case 'SCHEMA_ARTIFACT_UNAVAILABLE':
      return originRefusal(details)
    default:
      return { facts: [] }
  }
}

type Details = Readonly<Record<string, unknown>>

/** How a refusal of one cause is worded, from its details and what the refused request expected. */
type Wording = (details: Details, guards: RequestGuards | undefined) => SchemaRefusal

/** What the details state, then `hint`: what happened, and the next step when there is one. */
const said =
  (hint?: string): Wording =>
  (details, guards) => ({ facts: stated(details, guards), ...(hint === undefined ? {} : { hint }) })

/**
 * A cause raised in several phases of reading a release, the phase its details state: `phases` holds
 * the hint of a phase that needs its own, `other` the hint of every other phase.
 */
const inPhase =
  (phases: Readonly<Record<string, string>>, other: string): Wording =>
  (details, guards) => {
    const { phase } = details
    const hint = typeof phase === 'string' && Object.hasOwn(phases, phase) ? phases[phase] : other
    return said(hint)(details, guards)
  }

/** A cause the Kernel's own message words: only what the details state is added. */
const composed = said()

/** A Kernel defect, of no Domain: the person reports it. */
const defect =
  (cause: InstallCause): Wording =>
  (details, guards) => ({
    facts: stated(details, guards),
    hint: `This is a fault of the Kernel, not of a Domain: report it with its cause, ${cause}.`,
  })

/** What the store answered outside its contract. */
const storeDefect =
  (cause: InstallCause): Wording =>
  (details, guards) => ({
    facts: stated(details, guards),
    hint: `The store of this Instance answered outside its contract: report it with its cause, ${cause}.`,
  })

/** An integrity failure states nothing: it stays as its code words it. */
const sealed = composed

/** A cause its code alone answers, whose message says it: it stays as its code words it. */
const asItsCode = composed

/**
 * The wording of each cause of {@link INSTALL_CAUSES}, the one table from cause to wording. Rows
 * whose code wording was written for that cause keep it; a row the Kernel's message composes adds
 * nothing to it.
 */
export const CAUSE_WORDING: { readonly [Cause in InstallCause]: Wording } = {
  // ─── The request ───
  REQUEST_INVALID: composed,
  DOMAIN_REPEATED: said('The request names one Domain twice: name each Domain once.'),
  CONSENT_NOT_NEEDED: said(
    'Installing this Domain changes no issuer, so it takes no issuer consent: install it again without one.',
  ),
  NOTHING_TO_CHANGE: said(
    'These releases are already active on this Instance, so the repair session would change nothing and was not opened: install a revised release.',
  ),
  OPERATION_CONFLICT: asItsCode,
  NO_CHANGE: sealed,
  REQUEST_TOO_LARGE: composed,

  // ─── Reading the release ───
  SOURCE_INVALID: inPhase(
    {
      bundle:
        'The release of this Domain does not meet the requirements it declares: correct the release and build it again.',
    },
    'The address of this Domain, or its delivery token, is not one the Kernel reads: use its deployment URL, without credentials, query or fragment, and a token that is not empty.',
  ),
  ADDRESS_NOT_PUBLIC: said(ADDRESS_NOT_PUBLIC_HINT),
  RELEASE_UNAVAILABLE: said(
    'This Instance could not keep or read its copy of the release: install again later; if it persists, report it with its cause, RELEASE_UNAVAILABLE.',
  ),
  SOURCE_POLICY_INCOHERENT: sealed,
  DEPLOYMENT_UNREACHABLE: said(
    "The deployment or its issuer did not answer, or answered with an error, or this Instance could not check the release's signature: check that the deployment is up and install again; if it persists, report it with its cause, DEPLOYMENT_UNREACHABLE.",
  ),
  TOKEN_REQUIRED: said('The deployment asks for a delivery token: install again with --token.'),
  TOKEN_NOT_NEEDED: said(
    'The deployment is public and takes no token: install again without --token.',
  ),
  RETRIEVAL_REFUSED: said(
    'The deployment refused to hand over the release: check the token, or ask its publisher for access.',
  ),
  RESPONSE_INVALID: said(
    'What the deployment or its issuer served is not valid: its publisher must correct the release or the deployment and publish again.',
  ),
  WRONG_MEDIA_TYPE: inPhase(
    {
      release:
        "The deployment answered with another kind of document: check that the address is the Domain's deployment URL.",
    },
    'The deployment, or its issuer, serves one of its documents under the wrong media type: its publisher must correct the deployment.',
  ),
  RELEASE_TOO_LARGE: said(
    'The release or its Bundle is over the size limit: its publisher must make it smaller.',
  ),
  BUNDLE_ON_ANOTHER_ORIGIN: inPhase(
    {
      delivery:
        'The release names a delivery address on another origin than its deployment: its publisher must serve both from one.',
    },
    'The release names a Bundle served from another origin: its publisher must serve both from one.',
  ),
  BUNDLE_MISSING: inPhase(
    {
      delivery:
        'The release does not say where its deployment hands it over: its publisher must deploy it with delivery turned on.',
    },
    'The release names no Bundle its deployment serves: its publisher must deploy it again.',
  ),
  RELEASE_CHANGED: said(
    'The deployment served another release while this install read it: install again.',
  ),
  SIGNATURE_INVALID: said(
    'The signature of the release does not verify under its issuer: its publisher must sign and deploy it again.',
  ),
  SIGNATURE_OUT_OF_DATE: said(
    'The signature of the release has expired or is not valid yet: install again; if it persists, its publisher must sign it again.',
  ),
  SIGNATURE_FOR_ANOTHER_RELEASE: said(
    "The deployment's signature does not match this release or this request: install again; if it persists, its publisher must correct the deployment.",
  ),
  DOMAIN_SERVED_TWICE: said('Two addresses in the request serve this Domain: keep one.'),
  DEPLOYMENT_RETIRED: said(
    'This deployment is retired: install the Domain from its current deployment URL.',
  ),
  BUNDLE_INVALID: said(
    'The Core of the release does not hold against its own Schema: correct the elements listed and publish again.',
  ),
  RELEASE_INVALID: said(
    'The release is not a valid release of this Domain: its publisher must build and deploy it again.',
  ),
  RELEASE_NOT_EXPECTED: (details, guards) => {
    const moved = guardMoved(details)
    return moved === undefined
      ? {
          facts: stated(details, guards),
          hint: 'The deployment serves another release than the one this install was planned from: nothing was installed. Run the install again to plan it from what is served now.',
        }
      : releaseMoved(moved)
  },
  STORED_RELEASE_INVALID: said(
    'The copy of the release this Instance keeps is not valid: install the Domain from its deployment URL.',
  ),

  // ─── Dependencies and dependents ───
  DEPENDENCY_CYCLE: (details, guards) => {
    const { origin, dependency } = printed(details)
    return {
      facts:
        origin === undefined || dependency === undefined
          ? stated(details, guards)
          : [
              origin === dependency
                ? `${origin} requires itself`
                : `${origin} requires ${dependency}, which requires ${origin}, directly or through other Domains`,
            ],
      hint: 'These Domains depend on each other in a cycle: remove one of these dependencies, then install again.',
    }
  },
  DEPENDENCY_NOT_INSTALLED: (details, guards) => {
    const { origin, dependency } = printed(details)
    return origin === undefined || dependency === undefined
      ? {
          facts: stated(details, guards),
          hint: 'A Domain requires another that is not installed and ready: install that one first, or in the same command.',
        }
      : {
          facts: [`${requirement(details)}, installed and ready${found(details)}`],
          hint: `Install ${dependency} first, or in the same command.`,
        }
  },
  DEPENDENCY_LOST: (details, guards) => ({
    facts: dependencyFacts(details, guards),
    hint: 'This change would leave a Domain without a Domain it requires: install both in the same command.',
  }),
  STORED_DEPENDENCY_MISSING: (details, guards) => ({
    facts: dependencyFacts(details, guards),
    hint: "This Instance's record of a Domain's dependencies is not coherent: report it with its cause, STORED_DEPENDENCY_MISSING.",
  }),
  RELEASE_BREAKS_RULES: said(
    'The release breaks the rules listed on the closure it was built against: correct its Schema and publish again.',
  ),
  DEPENDENCY_INCOMPATIBLE: composed,
  DEPENDENTS_PRESENT: (details) => dependentsRefusal(details),
  DEPENDENTS_INCOMPATIBLE: composed,
  PURGEABLE_MINIMUM: (details) => purgeableRefusal(details),

  // ─── The upgrade ───
  DOMAIN_NOT_INSTALLED: said(
    'This Domain is not installed on this Instance: check its origin with `astrale domain list`.',
  ),
  KERNEL_RESERVED: said(
    "The Kernel's own Domain is never installed or uninstalled this way: remove it from the command.",
  ),
  DOMAIN_IDENTITY_CHANGED: defect('DOMAIN_IDENTITY_CHANGED'),
  ISSUER_CHANGED: (details, guards) => {
    const { origin } = printed(details)
    // The Kernel echoes a consent that did not match. A consent the request sent for this origin
    // that it does not echo matched, and was refused all the same: no consent covers a change to or
    // from the issuer of this Kernel.
    if (
      origin !== undefined &&
      details.consented === undefined &&
      guards?.consents.includes(origin)
    ) {
      return {
        facts: issuerRefusal(details)?.facts ?? stated(details, guards),
        hint: `Installing it changes the issuer of ${origin}, and no consent covers a change to or from the issuer of this Kernel: install ${origin} from a deployment of its installed issuer.`,
      }
    }
    return (
      issuerRefusal(details) ?? {
        facts: stated(details, guards),
        hint: `Installing it changes the issuer of this Domain. Consent with --allow-issuer-change=${origin ?? '<origin>'} (--allow-issuer-change covers a new deployment of the same line), or confirm it at a terminal.`,
      }
    )
  },
  ISSUER_UNCONFIRMED: (details, guards) => unconfirmedRefusal(details, guards),
  TOO_MANY_ISSUERS: (details, guards) =>
    inFlightRefusal(details) ?? {
      facts: stated(details, guards),
      hint: 'This Domain already keeps the most replaced issuers in flight. Wait until their durable runs end, or install again with --revoke-previous to cut the replaced issuer at the activation instead of draining it.',
    },
  CLASS_NO_LONGER_IDENTITY: said(
    'A Class that extends Identity must keep extending it: keep it an Identity in the release.',
  ),
  CORE_CLASS_CHANGED: said('A Core element changes Class: give the new one another key.'),
  CORE_OWNERSHIP_CHANGED: said(
    'A Core element changes the Domain that owns it: give the new one another key.',
  ),
  CORE_CHANGED_ON_BOTH_SIDES: said(
    'A Core element was changed both on this Instance and in the release: make the two agree, then install again.',
  ),
  CORE_WRITE_REFUSED: composed,
  CORE_VALUE_NOT_UNIQUE: said(
    'Two Core elements have the same value where it must be unique: change one of them.',
  ),
  UNIQUE_RULE_NOT_SUPPORTED: said(
    "This Instance's store cannot enforce a uniqueness rule of the release: change that rule.",
  ),
  DROPPED_VOCABULARY_OCCUPIED: said(
    'Facts remain of what this repair session drops: delete them before the session ends.',
  ),

  // ─── The data ───
  INSTANCE_UNCERTIFIED: composed,
  DATA_MIGRATION_REQUIRED: composed,
  RECOVERY_BOUND_EXCEEDED: sealed,

  // ─── Authority ───
  REQUIREMENTS_UNSATISFIED: (details) => requirementsRefusal(details.denials),
  CORE_GRANTS_AUTHORITY: said(
    'The Core grants authority itself: declare it in the capabilities of the Schema instead.',
  ),
  AUTHORITY_DECLARED_TWICE: said(
    'The same authority comes from the capabilities and from the Core: remove it from the Core.',
  ),
  HOLDER_NOT_FOUND: said(
    'A capability names a holder that is not one Identity of the Core, or gives a holder of a dependency a Role of another Domain: correct the holder.',
  ),
  ROLE_NOT_FOUND: said('A capability names a Role that is not in the Core: correct the Role.'),
  SCOPE_TARGET_NOT_FOUND: composed,
  CAPABILITY_NOT_FOUND: said(
    "A capability names a Function, Class or Operation this Instance does not have, or a holder that is not one of the release's Identities: correct the release and publish again; if every name is right, report it with its cause, CAPABILITY_NOT_FOUND.",
  ),

  // ─── Concurrency ───
  REVISION_NOT_EXPECTED: (details, guards) => {
    const moved = guardMoved(details)
    if (
      moved !== undefined &&
      (moved.expected === null || guards?.revisions.includes(moved.expected))
    ) {
      return installedMoved(moved)
    }
    return {
      facts:
        moved === undefined
          ? stated(details, guards)
          : [`${moved.origin}: expected ${moved.expected}, found ${moved.actual ?? 'none'}`],
      hint: 'This Domain is installed or served at another revision than the one this install named: nothing was installed. Run the install again to plan it from what is there now.',
    }
  },
  CHANGED_MEANWHILE: said('Another schema change was activated first: send a new request.'),
  GATE_ACTIVE: said(
    'Another schema change was under way on this Instance: try again once it ended.',
  ),
  GATE_STALE: said('The schema of this Instance moved while this change waited for it: try again.'),
  CHANGE_ACTIVE: asItsCode,
  CHANGE_SUPERSEDED: composed,
  PLANNER_INPUT_MALFORMED: defect('PLANNER_INPUT_MALFORMED'),
  ROOT_REPEATED: defect('ROOT_REPEATED'),
  CHANGE_SET_INVALID: defect('CHANGE_SET_INVALID'),
  ID_ALLOCATION_INVALID: defect('ID_ALLOCATION_INVALID'),
  REGISTRY_INVALID: sealed,
  RECORD_UNAVAILABLE: said('The system store of this Instance did not answer: try again later.'),
  RECORD_INCOHERENT: sealed,

  // ─── Activation and validation ───
  INSTANCE_TOO_LARGE: (details, guards) => ({
    facts: [...stated(details, guards), ...proposedSize(details.proposedOpeningDocument)],
  }),
  ACTIVATION_REFUSED: said('The store refused the activation: nothing was changed.'),
  ACTIVATION_STEP_FAILED: said(
    'A step of the activation failed: try again; if it persists, report it.',
  ),
  ACTIVATION_CHECKPOINT_MALFORMED: storeDefect('ACTIVATION_CHECKPOINT_MALFORMED'),
  ACTIVATION_RESULT_MISMATCH: storeDefect('ACTIVATION_RESULT_MISMATCH'),
  ACTIVATION_OUTCOME_UNKNOWN: said(
    "Whether the activation took effect is not known yet: read this run's status before trying again.",
  ),
  VALIDATION_INTERRUPTED: composed,
  VALIDATION_CANNOT_RESUME: composed,
  DATA_CHANGED_TOO_FAST: composed,
  GATE_UNAVAILABLE: said(
    'The schema gate of this Instance closed or timed out while the change waited: try again.',
  ),
  STORE_REFUSED: said(
    'The store of this Instance refused a write of this change, and would refuse it again: report it with its cause, STORE_REFUSED.',
  ),
  PROJECTION_RESULT_INVALID: storeDefect('PROJECTION_RESULT_INVALID'),
  PROJECTION_EVIDENCE_INVALID: storeDefect('PROJECTION_EVIDENCE_INVALID'),
  PROJECTION_OBSERVATION_INVALID: storeDefect('PROJECTION_OBSERVATION_INVALID'),
  VALIDATION_EVIDENCE_INVALID: storeDefect('VALIDATION_EVIDENCE_INVALID'),
  VALIDATION_REFUSED: said(
    'The store of this Instance refused to read the stored data for this check, and would refuse it again: report it with its cause, VALIDATION_REFUSED.',
  ),
  VALIDATION_READ_FAILED: said(
    'A read of the stored data failed during the validation: try again; if it persists, report it.',
  ),
  VALIDATION_FENCED: said(
    'A later run took this validation over: this one stopped, without effect.',
  ),
  VALIDATION_PAUSED: said(
    'The validation paused at the end of its window, its progress saved: it continues in its next window.',
  ),

  // ─── Kernel composition faults ───
  PROJECTION_POLICY_INVALID: defect('PROJECTION_POLICY_INVALID'),
  PROJECTION_PLAN_INVALID: defect('PROJECTION_PLAN_INVALID'),
  PROJECTION_TARGET_INVALID: defect('PROJECTION_TARGET_INVALID'),
  PROJECTION_BINDING_INVALID: defect('PROJECTION_BINDING_INVALID'),
  PROJECTION_WITNESS_INVALID: defect('PROJECTION_WITNESS_INVALID'),
  PROJECTION_AUTO_EVIDENCE_INVALID: defect('PROJECTION_AUTO_EVIDENCE_INVALID'),
  PROJECTION_DESIRED_INVALID: defect('PROJECTION_DESIRED_INVALID'),
  PROJECTION_SCOPE_MISMATCH: defect('PROJECTION_SCOPE_MISMATCH'),
  RECORDED_STATE_INCOHERENT: sealed,

  // ─── Sessions: the code is the cause ───
  SESSION_CLOSED: asItsCode,
  SESSION_EXIT_REFUSED: asItsCode,
  MAINTENANCE_CALLER_NOT_ROOT: asItsCode,
  SESSION_RELEASED: asItsCode,
  SESSION_EXPIRED: asItsCode,
  SESSION_LIMIT_EXCEEDED: asItsCode,
  RECORD_ENDED: asItsCode,
}

/**
 * What a refusal states of whom and where: its Domain (`origin`, or the entry of the request while
 * the Domain is not known, by its address when the command that sent it knows it), its deployment,
 * and the elements it concerns.
 */
function stated(details: Details, guards: RequestGuards | undefined): readonly string[] {
  const { origin, deployment } = printed(details)
  const entry = requestEntry(details.path)
  return [
    ...(origin !== undefined
      ? [`Domain: ${origin}`]
      : entry === undefined
        ? []
        : [`Domain: ${entryLabel(entry, guards?.addresses)}`]),
    ...(deployment === undefined ? [] : [`deployment: ${deployment}`]),
    ...concerned(details),
  ]
}

/** One entry of a request, counted from one as the Kernel's own sentences count it. */
function entryLabel(entry: number, addresses: readonly string[] = []): string {
  const address = addresses[entry]
  return printable(address)
    ? `${address} (domain ${entry + 1} of the request)`
    : `/domains/${entry} in the request`
}

const REQUEST_ENTRY = /^\/domains\/(0|[1-9][0-9]{0,8})$/u

/** The position of the request entry a refusal names while its Domain is not known. */
function requestEntry(path: unknown): number | undefined {
  const entry = typeof path === 'string' ? REQUEST_ENTRY.exec(path)?.[1] : undefined
  return entry === undefined ? undefined : Number(entry)
}

/** One line per element a refusal concerns, then how many more it did not list. */
function concerned(details: Details): readonly string[] {
  const lines = Array.isArray(details.concerns)
    ? details.concerns.flatMap((item) => {
        const { key, at, rule } = printed(item)
        if (key === undefined) return []
        return [
          `element: ${key}${at === undefined ? '' : ` at ${at}`}${rule === undefined ? '' : ` (${rule})`}`,
        ]
      })
    : []
  const shown = lines.slice(0, MAXIMUM_REQUIREMENTS)
  const omitted =
    Number.isSafeInteger(details.omitted) && (details.omitted as number) > 0
      ? (details.omitted as number)
      : 0
  const more = lines.length - shown.length + (shown.length === 0 ? 0 : omitted)
  return more > 0 ? [...shown, `and ${more} more`] : shown
}

/** The members of an INSTANCE_TOO_LARGE refusal's `proposedOpeningDocument`. */
const OPENING_DOCUMENT = ['entries', 'bytes', 'entryLimit', 'byteLimit'] as const

/**
 * The largest size a change refused as INSTANCE_TOO_LARGE could reach, in entries and in bytes, each
 * beside its limit: an upper bound, as no document was written. Shown only when the Kernel states
 * all four members, each a count; an older Kernel, and a failure it saved, state the cause alone.
 */
function proposedSize(input: unknown): readonly string[] {
  if (
    !record(input) ||
    !exact(input, OPENING_DOCUMENT) ||
    !OPENING_DOCUMENT.every(
      (member) => Number.isSafeInteger(input[member]) && (input[member] as number) >= 0,
    )
  ) {
    return []
  }
  const { entries, bytes, entryLimit, byteLimit } = input as Readonly<
    Record<(typeof OPENING_DOCUMENT)[number], number>
  >
  return [
    `entries: up to ${entries} with this change; the limit is ${entryLimit}`,
    `size: up to ${formatBytes(bytes)} (${bytes} bytes) with this change; the limit is ${formatBytes(byteLimit)} (${byteLimit} bytes)`,
  ]
}

/** `<origin> requires <dependency>[ at <expected>]`, from a dependency refusal that names both. */
function requirement(details: Details): string {
  const { origin, dependency, expected } = printed(details)
  return `${origin} requires ${dependency}${expected === undefined ? '' : ` at ${expected}`}`
}

/** `; found <actual>`, when a dependency refusal states what it found. */
function found(details: Details): string {
  const { actual } = printed(details)
  return actual === undefined ? '' : `; found ${actual}`
}

/** Which Domain requires which, when the details name both; else what they state. */
function dependencyFacts(details: Details, guards: RequestGuards | undefined): readonly string[] {
  const { origin, dependency } = printed(details)
  return origin === undefined || dependency === undefined
    ? stated(details, guards)
    : [`${requirement(details)}${found(details)}`]
}

function dependentsRefusal(details: Details): SchemaRefusal {
  const facts = listed(details.dependents, (item) => {
    const path = record(item) && Array.isArray(item.path) ? item.path : []
    return path.length > 1 && path.every(printable) ? `dependent: ${path.join(' -> ')}` : undefined
  })
  return facts.length === 0
    ? { facts }
    : { facts, hint: 'Uninstall its dependents first, or in the same command.' }
}

function purgeableRefusal(details: Details): SchemaRefusal {
  return {
    facts: listed(details.breaches, (item) => {
      const { edge, endpoint, purgeable } = printed(item)
      return edge === undefined || endpoint === undefined || purgeable === undefined
        ? undefined
        : `${edge} requires an Edge at its ${endpoint} endpoint that a purge of ${purgeable} would erase`
    }),
  }
}

/** The Edge Classes of a scope. A denied one is toward a Kernel target, which only Root writes. */
const SCOPE_CLASS = 'kernel.astrale.ai:class.scope_'

/** The authority Edges, or legacy Operations, the installer may not write, and who may. */
function requirementsRefusal(input: unknown): SchemaRefusal {
  const denials = Array.isArray(input) ? input.filter(record) : []
  const edges = denials.flatMap(({ kind, edges: denied }) =>
    (kind === 'create' || kind === 'delete') && Array.isArray(denied)
      ? denied.flatMap((item) => {
          const { class: edge, target } = printed(item)
          return edge === undefined || target === undefined ? [] : [{ kind, edge, target }]
        })
      : [],
  )
  const operations = denials.flatMap(({ kind, operations: denied }) =>
    (kind === 'grant' || kind === 'revoke') && Array.isArray(denied) && denied.every(printable)
      ? [`denied: ${kind} ${denied.join(', ')}`]
      : [],
  )
  const facts = bounded([
    ...edges.map(({ kind, edge, target }) => `denied: ${kind} ${edge} toward ${target}`),
    ...operations,
  ])
  if (facts.length === 0) return { facts }
  if (edges.some(({ edge }) => edge.startsWith(SCOPE_CLASS))) {
    return { facts, hint: 'Only Root may do this (`--as root`).' }
  }
  if (operations.length > 0) return { facts, hint: 'Root may do this (`--as root`).' }
  const held = [
    ...(edges.some(({ kind }) => kind === 'create') ? ['can_grant_extension'] : []),
    ...(edges.some(({ kind }) => kind === 'delete') ? ['can_revoke_extension'] : []),
  ].join(' and ')
  return {
    facts,
    hint:
      `Root may do this (\`--as root\`), or an Identity that holds ${held} toward each denied ` +
      'Role, which only installing a Domain that names it granter of that Role gives.',
  }
}

/**
 * What moved since the request was planned: the whole Registry, the Domain installed on the
 * Instance, or the release its deployment serves. The Kernel answers the last two alike: only what
 * the request expected tells them apart, except that just an installed Domain can be expected absent.
 */
function revisionRefusal(details: Details, guards: RequestGuards | undefined): SchemaRefusal {
  if (details.phase === 'registry' && printable(details.expected)) {
    return { facts: [], hint: 'Another schema change was activated first: send a new request.' }
  }
  const moved = guardMoved(details)
  if (moved === undefined) return { facts: [] }
  if (moved.expected === null || guards?.revisions.includes(moved.expected) === true) {
    return installedMoved(moved)
  }
  if (guards?.releases.includes(moved.expected) === true) return releaseMoved(moved)
  return { facts: [`${moved.origin}: expected ${moved.expected}, found ${moved.actual ?? 'none'}`] }
}

/** What a guard of the request expected of one Domain, and what the Kernel found instead. */
interface Moved {
  readonly origin: string
  readonly expected: string | null
  readonly actual: string | null
}

function guardMoved(details: Details): Moved | undefined {
  const { origin, expected, actual } = details
  return details.phase !== 'guard' ||
    !printable(origin) ||
    !(expected === null || printable(expected)) ||
    !(actual === null || printable(actual))
    ? undefined
    : { origin, expected, actual }
}

/** The Domain installed on the Instance is not the one the install was planned from. */
function installedMoved({ origin, expected, actual }: Moved): SchemaRefusal {
  const state = (revision: string | null) =>
    revision === null ? 'not installed' : `revision ${revision}`
  return {
    facts: [],
    hint:
      `${origin} changed on this Instance since this install was planned (expected ` +
      `${state(expected)}, found ${state(actual)}): nothing was installed. Run the install ` +
      'again to plan it from what is installed now.',
  }
}

/** The release a deployment serves is not the one the install was planned from. */
function releaseMoved({ origin, expected, actual }: Moved): SchemaRefusal {
  return {
    facts: [],
    hint:
      `The deployment of ${origin} serves another release than the one this install was planned ` +
      `from (expected ${expected ?? 'none'}, found ${actual ?? 'none'}): nothing was installed. ` +
      'Run the install again to plan it from what is served now.',
  }
}

/**
 * An upgrade refused for the issue its details name: another issuer, or too many replaced ones in
 * flight. Without one the Kernel stated no cause, so only its Domain is shown.
 */
function upgradeRefusal(details: Details): SchemaRefusal {
  const { origin } = printed(details)
  if (origin === undefined) return originRefusal(details)
  return inFlightRefusal(details) ?? issuerRefusal(details) ?? originRefusal(details)
}

/** Too many replaced issuers of one Domain in flight, when the details state how many. */
function inFlightRefusal(details: Details): SchemaRefusal | undefined {
  const { origin, issue } = printed(details)
  if (
    origin === undefined ||
    issue !== 'in-flight-limit' ||
    !Number.isSafeInteger(details.inFlight)
  )
    return undefined
  return {
    facts: [`replaced issuers in flight: ${details.inFlight}`],
    hint:
      `${origin} already keeps ${details.inFlight} replaced issuers in flight. Wait until their ` +
      'durable runs end, or install again with --revoke-previous to cut the replaced issuer at ' +
      'the activation instead of draining it.',
  }
}

/** Another issuer than the installed one, when the details state both. */
function issuerRefusal(details: Details): SchemaRefusal | undefined {
  const { origin, issue, installedIssuer, replacementIssuer } = printed(details)
  if (
    origin === undefined ||
    issue !== 'issuer-changed' ||
    installedIssuer === undefined ||
    replacementIssuer === undefined
  ) {
    return undefined
  }
  const facts = [`installed issuer: ${installedIssuer}`, `replacement issuer: ${replacementIssuer}`]
  // The issuers a consent named when it did not match the installed and served ones.
  const { from, to } = printed(details.consented)
  return from === undefined || to === undefined
    ? {
        facts,
        hint:
          `Installing it changes the issuer of ${origin}. Consent by installing its deployment URL ` +
          `with --allow-issuer-change=${origin} (--allow-issuer-change covers a new deployment of ` +
          'the same line), or confirm it at a terminal.',
      }
    : {
        facts: [...facts, `consented: ${from} -> ${to}`],
        hint:
          `The consent named ${from} -> ${to}, but ${origin} is installed under ` +
          `${installedIssuer} and the URL serves ${replacementIssuer}: the installation changed ` +
          'after it was read. Run the install again to plan it from the current installation.',
      }
}

/** What the installed version of a Domain answered of its next issuer, when it did not confirm it. */
const UNCONFIRMED: ReadonlyMap<string | undefined, (origin: string) => string> = new Map([
  [
    'no',
    (origin: string) =>
      `The installed version of ${origin} does not know the replacement issuer. Only Root may move it there (\`--as root\`).`,
  ],
  [
    'none',
    (origin: string) =>
      `The installed version of ${origin} did not answer. Nothing was installed, so trying again is safe; or install it as Root (\`--as root\`).`,
  ],
  [
    'withdrawn',
    (origin: string) =>
      `The installed version of ${origin} was withdrawn, so it can confirm nothing. Root must update it (\`--as root\`).`,
  ],
])

/**
 * An issuer change the request consented to that the installed version did not confirm, worded by
 * its `answer`. An answer this CLI does not know, or details that do not state the whole refusal,
 * show the cause and what they state, and claim no case.
 */
function unconfirmedRefusal(details: Details, guards: RequestGuards | undefined): SchemaRefusal {
  const { origin, issue, installedIssuer, replacementIssuer, answer } = printed(details)
  const issuers = [
    ...(installedIssuer === undefined ? [] : [`installed issuer: ${installedIssuer}`]),
    ...(replacementIssuer === undefined ? [] : [`replacement issuer: ${replacementIssuer}`]),
  ]
  const wording = UNCONFIRMED.get(answer)
  return wording === undefined ||
    origin === undefined ||
    issue !== 'issuer-unconfirmed' ||
    issuers.length < 2
    ? {
        facts: [
          'cause: ISSUER_UNCONFIRMED',
          ...stated(details, guards),
          ...issuers,
          ...(answer === undefined ? [] : [`answer: ${answer}`]),
        ],
      }
    : { facts: issuers, hint: wording(origin) }
}

/** The Domain, the deployment and the phase a refusal names, when it states no more. */
function originRefusal(details: Details): SchemaRefusal {
  const { origin, deployment, phase } = printed(details)
  return {
    facts: [
      ...(origin === undefined ? [] : [`Domain: ${origin}`]),
      ...(deployment === undefined ? [] : [`deployment: ${deployment}`]),
      ...(phase === undefined || UNNAMED_PHASES.has(phase) ? [] : [`phase: ${phase}`]),
    ],
  }
}

/** The phases that only repeat the code of their refusal. */
const UNNAMED_PHASES: ReadonlySet<string> = new Set(['artifact', 'dependency', 'upgrade'])

/** One line per item of a listed detail, without those whose shape is not the published one. */
function listed(items: unknown, line: (item: unknown) => string | undefined): readonly string[] {
  return Array.isArray(items) ? bounded(items.flatMap((item) => line(item) ?? [])) : []
}

/** The first lines, then how many more there are. */
function bounded(lines: readonly string[]): readonly string[] {
  const more = lines.length - MAXIMUM_REQUIREMENTS
  return more > 0 ? [...lines.slice(0, MAXIMUM_REQUIREMENTS), `and ${more} more`] : lines
}

/** The members of a record a terminal line can show. */
function printed(input: unknown): Readonly<Record<string, string | undefined>> {
  return record(input)
    ? Object.fromEntries(
        Object.entries(input).filter((entry): entry is [string, string] => printable(entry[1])),
      )
    : {}
}

function printable(input: unknown): input is string {
  return (
    typeof input === 'string' &&
    input.length > 0 &&
    input.length <= 1_024 &&
    !containsControl(input)
  )
}

/** One data migration a schema change requires, as `DATA_MIGRATION_REQUIRED` names it. */
export interface MigrationRequirement {
  /** What must happen to the data: `remove-facts`, `populate-required`, `rewrite-values`, … */
  readonly operation: string
  /** Why: `destructive-change`, `budget-exceeded`, `invalid-existing`, `foreign-reference`, … */
  readonly reason: string
  /** The Class, Property or Domain it concerns, as a reader names it. */
  readonly subject: string
  readonly work: {
    readonly observedFacts?: number
    readonly maximumFacts?: number
    readonly observedBytes?: number
    readonly maximumBytes?: number
  }
}

const MAXIMUM_REQUIREMENTS = 32

/**
 * The requirements of a `DATA_MIGRATION_REQUIRED` failure's details, bounded; a requirement whose
 * shape is not the published one is left out, so only what the Kernel stated is shown.
 */
export function migrationRequirements(details: unknown): readonly MigrationRequirement[] {
  if (!record(details) || !Array.isArray(details.requirements)) return Object.freeze([])
  return Object.freeze(
    details.requirements.slice(0, MAXIMUM_REQUIREMENTS).flatMap((item): MigrationRequirement[] => {
      if (
        !record(item) ||
        typeof item.operation !== 'string' ||
        typeof item.reason !== 'string' ||
        !record(item.work)
      ) {
        return []
      }
      const subject = migrationSubject(item.subject)
      if (subject === undefined) return []
      const measured = item.work
      const work = Object.fromEntries(
        ['observedFacts', 'maximumFacts', 'observedBytes', 'maximumBytes'].flatMap((key) =>
          Number.isSafeInteger(measured[key]) ? [[key, measured[key] as number]] : [],
        ),
      )
      return [Object.freeze({ operation: item.operation, reason: item.reason, subject, work })]
    }),
  )
}

/** A Class as `Item (crm.acme.dev)`, a Property by its key, a Domain by its origin. */
function migrationSubject(subject: unknown): string | undefined {
  if (!record(subject)) return undefined
  if (subject.kind === 'domain' && typeof subject.origin === 'string') return subject.origin
  if (subject.kind === 'property' && typeof subject.key === 'string') return subject.key
  if (subject.kind !== 'definition' || !record(subject.ref)) return undefined
  return definitionLabel(subject.ref)
}

/** One rule of the target schema the stored data does not hold, from a migration report. */
export interface MigrationRule {
  /** The Property it checks as `Class.property (origin)`, else its Class as `Class (origin)`. */
  readonly rule: string
  /** What it checks: `required`, `value`, `declared`, `endpoints`, … */
  readonly family: string
  readonly verdict: 'refuted' | 'undecided'
  /** Why an undecided rule has no verdict: `budget`, `timeout` or `cancelled`. */
  readonly undecided?: string
  readonly count?: {
    readonly unit: 'facts' | 'values'
    readonly value: number
    readonly bound: 'exact' | 'atLeast'
  }
  /** The first refuting facts by id, or rejected values as JSON. */
  readonly offenders: readonly string[]
  /** Whether more refute it than `count` and `offenders` show. */
  readonly truncated: boolean
}

/** The rules a migration report lists, and whether it lists every rule that does not hold. */
export interface MigrationRules {
  readonly rules: readonly MigrationRule[]
  readonly truncated: boolean
}

const MAXIMUM_OBSERVED_LENGTH = 60

/**
 * The rules the `report` of a `DATA_MIGRATION_REQUIRED` failure's details lists, bounded; a rule
 * whose shape is not the published one is left out.
 */
export function migrationRules(details: unknown): MigrationRules {
  const report = record(details) && record(details.report) ? details.report : undefined
  const listed = Array.isArray(report?.rules) ? report.rules : []
  const rules = listed.slice(0, MAXIMUM_REQUIREMENTS).flatMap((item): MigrationRule[] => {
    if (
      !record(item) ||
      typeof item.family !== 'string' ||
      (item.verdict !== 'refuted' && item.verdict !== 'undecided')
    ) {
      return []
    }
    const owner = definitionLabel(item.class)
    if (owner === undefined) return []
    const property = typeof item.property === 'string' ? propertyName(item.property) : undefined
    const name = record(item.class) && typeof item.class.name === 'string' ? item.class.name : owner
    const rule = property === undefined ? owner : owner.replace(name, `${name}.${property}`)
    const count = record(item.count) ? item.count : undefined
    const offenders = Array.isArray(item.offenders) ? item.offenders : []
    return [
      Object.freeze({
        rule,
        family: item.family,
        verdict: item.verdict,
        ...(typeof item.undecided === 'string' ? { undecided: item.undecided } : {}),
        ...(count !== undefined &&
        (count.unit === 'facts' || count.unit === 'values') &&
        Number.isSafeInteger(count.value) &&
        (count.bound === 'exact' || count.bound === 'atLeast')
          ? {
              count: {
                unit: count.unit as 'facts' | 'values',
                value: count.value as number,
                bound: count.bound as 'exact' | 'atLeast',
              },
            }
          : {}),
        offenders: Object.freeze(offenders.flatMap(offenderLabel)),
        truncated: item.truncated === true,
      }),
    ]
  })
  return Object.freeze({ rules: Object.freeze(rules), truncated: report?.truncated === true })
}

/** `category` from `<origin>:class.Item.property.category`; any other key as it is. */
function propertyName(key: string): string {
  const marker = '.property.'
  const at = key.lastIndexOf(marker)
  return at < 0 ? key : key.slice(at + marker.length)
}

/** A refuting fact by its id, or a rejected value as JSON, shortened. */
function offenderLabel(offender: unknown): string[] {
  if (!record(offender)) return []
  if (record(offender.fact) && typeof offender.fact.id === 'string') return [offender.fact.id]
  if (offender.observed === undefined) return []
  const observed = JSON.stringify(offender.observed)
  return [
    observed.length > MAXIMUM_OBSERVED_LENGTH
      ? `${observed.slice(0, MAXIMUM_OBSERVED_LENGTH - 1)}…`
      : observed,
  ]
}

/** A Class or other definition reference as `<name> (<origin>)`. */
export function definitionLabel(ref: unknown): string | undefined {
  if (!record(ref) || typeof ref.name !== 'string') return undefined
  return typeof ref.origin === 'string' ? `${ref.name} (${ref.origin})` : ref.name
}

/**
 * A refusal of an operation id another request already used: `SCHEMA_OPERATION_CONFLICT` for an
 * install or uninstall (`IDEMPOTENCY_KEY_CONFLICT` on 1.0.0-beta.5 and beta.6 Kernels).
 */
export function operationConflict(reason: unknown): boolean {
  const code = reasonCode(reason)
  return code === 'SCHEMA_OPERATION_CONFLICT' || code === 'IDEMPOTENCY_KEY_CONFLICT'
}

/**
 * What an operation conflict names of the request the operation already belongs to: its Execution
 * and, for an install, the mode it was requested in, when the Kernel names them.
 */
export function conflictDetails(reason: unknown): {
  readonly execution?: string
  readonly mode?: string
} {
  if (!operationConflict(reason) || !record(reason) || !record(reason.details)) return {}
  const { execution, mode } = reason.details
  return {
    ...(executionId(execution) === undefined ? {} : { execution: executionId(execution) }),
    ...(typeof mode === 'string' && mode.length > 0 ? { mode } : {}),
  }
}

/**
 * Why the Kernel refused a runtime Schedule (SCHEDULE_REFUSED `details.cause`, ADR-10). A cause this
 * table does not hold has no hint: the Kernel's message states it.
 */
const SCHEDULE_REFUSED_HINTS: ReadonlyMap<unknown, string> = new Map([
  ['NOT_DURABLE', 'Only a durable Function (`execution: { durable: true }`) can be scheduled.'],
  [
    'NOT_SCHEDULABLE',
    'The Function does not consent to runtime Schedules: it needs `schedulable: { minInterval }`.',
  ],
  [
    'INTERVAL',
    "The cron fires more often than the Function's minInterval, or the Host's floor, allows: space its instants further apart.",
  ],
])

/** The static Kernel Method that creates a runtime Schedule of the Function its input names. */
const SCHEDULE_CREATE = '/:kernel.astrale.ai:class.Schedule:create'

/**
 * The refusals of `Schedule.create` that state no reason, by their code. Each has several causes the
 * Kernel does not tell apart, so its hint names them all.
 */
const SCHEDULE_CREATE_HINTS: ReadonlyMap<number, string> = new Map([
  // ACCESS_DENIED: the Policy of the Method, or the Policy of the Function.
  [
    2004,
    'This needs the Role `schedule.creator` (a grant on `Function.schedule` does not open `Schedule.create`), and the Function itself must admit your call: ask an administrator for what is missing.',
  ],
  // METHOD_NOT_FOUND: no such Method, no such Function, or one the Kernel cannot call.
  [
    3001,
    'Check that `function` is the ID of a Function, and that its identity is registered if it was created at runtime. If both hold, this Kernel may not have `Schedule.create`.',
  ],
])

/**
 * What to do about a refusal of a Schedule Method or of `Function.schedule` (ADR-10). `callable` is
 * the Path that was called, when its command knows it.
 */
export function scheduleRefusalHint(
  { code, reason }: { readonly code: number; readonly reason?: unknown },
  callable?: string,
): string | undefined {
  if (reason === undefined && callable === SCHEDULE_CREATE) return SCHEDULE_CREATE_HINTS.get(code)
  switch (reasonCode(reason)) {
    case 'SCHEDULE_DENIED':
      return "Only Root, the Domain that owns the Schedule's Function and, for a runtime Schedule, its creator act on it; schedule.reader only reads its status."
    case 'SCHEDULE_DECLARED':
      return 'A declared Schedule changes through a Release of its Domain: change its onSchedule trigger and install that release. Pause and resume still act on it.'
    case 'SCHEDULE_REFUSED': {
      const cause = record(reason) && record(reason.details) ? reason.details.cause : undefined
      return SCHEDULE_REFUSED_HINTS.get(cause)
    }
    default:
      return undefined
  }
}

export function schemaDataRemovalHint(reason: unknown): string | undefined {
  if (!reasonWithCode(reason, 'DATA_MIGRATION_REQUIRED')) return undefined
  const requirements = reason.details.requirements
  if (
    !Array.isArray(requirements) ||
    requirements.length === 0 ||
    !requirements.every(
      (item) =>
        record(item) && item.operation === 'remove-facts' && item.reason === 'destructive-change',
    )
  ) {
    return undefined
  }
  return 'Delete this data explicitly, then retry. No data was deleted.'
}

function reasonWithCode(
  input: unknown,
  code: string,
): input is Readonly<{ code: string; details: Readonly<Record<string, unknown>> }> {
  return (
    record(input) &&
    exact(input, ['code', 'details']) &&
    input.code === code &&
    record(input.details)
  )
}

function coordinate(input: unknown): input is string {
  return (
    typeof input === 'string' &&
    input.length <= 1_024 &&
    input.normalize('NFC') === input &&
    JSON_POINTER.test(input)
  )
}

function stableCode(input: string): boolean {
  return /^[A-Z][A-Z0-9_]{0,127}$/u.test(input) && input.normalize('NFC') === input
}

function containsControl(input: string): boolean {
  for (const character of input) {
    const point = character.codePointAt(0)!
    if (point <= 0x1f || point === 0x7f) return true
  }
  return false
}

function record(input: unknown): input is Readonly<Record<string, unknown>> {
  return input !== null && typeof input === 'object' && !Array.isArray(input)
}

function exact(input: Readonly<Record<string, unknown>>, fields: readonly string[]): boolean {
  const actual = Object.keys(input)
  return actual.length === fields.length && actual.every((field) => fields.includes(field))
}
