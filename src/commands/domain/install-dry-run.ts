import type { Installation, InstalledRelease, InstallResult } from '@astrale-os/sdk/client/schema'
import type { NodeId } from '@astrale-os/sdk/graph/node'

import { InexpressibleError, ResponseError } from '@astrale-os/sdk/client'

import type { KernelCommandOpts, OperationRecovery } from '../../connection'
import type { LifecycleContext } from '../../connection/installation-result'
import type { RequestGuards } from '../../connection/reasons'
import type { InstallFailure } from './install-call'
import type { InstallPrecheck } from './install-precheck'
import type { SavedInstall } from './saved-operation'

import { TRY_LATER_EXIT } from '../../connection/command'
import { classifyFailure } from '../../connection/errors'
import {
  failureExitCode,
  IncompleteInstallation,
  outcomeKnown,
  STOPPED,
} from '../../connection/installation-result'
import { runLost } from '../../connection/outcome'
import {
  credentialRefused,
  functionInputIssues,
  reasonCode,
  unanswered,
} from '../../connection/reasons'
import { AstraleError } from '../../errors'
import { log, withSpinner } from '../../lib/terminal/log'
import { isMachine, output } from '../../lib/terminal/output'
import { predictedRefusal } from './install-call'

/** How many times one `--dry-run` asks, when an answer says nothing of the install. */
export const DRY_RUN_ASKS = 3

/** Exit status of a `no`, as an install whose run the Kernel refused. */
const REFUSED_EXIT = 2

/** A Domain the install would move: `from` is null when it is not installed, absent when unread. */
type DryRunMove = InstalledDomain & { readonly from?: string | null }
type InstalledDomain = Extract<InstallResult, { readonly changed: false }>['domains'][number]

/**
 * Ask the Kernel once whether it would accept an install, and present its answer: shown at once for
 * a yes and for nothing to install, returned as the command's failure for a no and for an answer that
 * tells neither. `again` is an answer to ask for again, unless this is the `last` ask. Nothing is
 * saved on this machine: a dry run has no outcome to recover.
 */
export async function askInstall(
  opts: KernelCommandOpts,
  step: {
    readonly saved: SavedInstall
    readonly before: readonly InstalledRelease[]
    readonly precheck: InstallPrecheck
    readonly last: boolean
    readonly recovery: OperationRecovery
    readonly guards: RequestGuards
    readonly call: (
      started: (execution: NodeId, replayed?: boolean) => void,
    ) => Promise<Installation>
  },
): Promise<InstallFailure | 'again' | undefined> {
  const { saved, precheck, recovery } = step
  const { references } = saved
  const machine = isMachine(opts)
  let started: NodeId | undefined
  const context = (): LifecycleContext => ({
    lifecycle: 'install',
    dryRun: true,
    recovery,
    guards: step.guards,
    entries: references.length,
    ...(started === undefined ? {} : { started }),
  })
  // A failure is an answer to present, so the spinner does not report one of its own.
  const answer = await withSpinner(
    `Asking whether ${references.length === 1 ? references[0]!.reference : `${references.length} domains`} would be accepted`,
    !machine,
    () =>
      step
        .call((execution) => void (started = execution))
        .then(
          (installation) => ({ installation }),
          (error: unknown) => ({ error }),
        ),
    { interruptedText: 'Stopped before the answer. Nothing was installed.' },
  )
  if ('error' in answer) {
    const { error } = answer
    if (tooOld(error)) return unsupported(error)
    const refused =
      error instanceof ResponseError &&
      !unanswered(error) &&
      !credentialRefused(error) &&
      outcomeKnown(context(), error)
    return refused ? no(error, context(), precheck) : untold(error, recovery, started)
  }
  const { installation } = answer
  const { execution, status } = installation
  const { outcome } = status
  if (outcome?.kind === 'completed') {
    const result = outcome.value
    if (result.changed) return { error: ignoredDryRun(execution), render: 'input' }
    present(installation, result, step, opts)
    return undefined
  }
  const incomplete = new IncompleteInstallation(installation)
  const code = outcome?.kind === 'failed' ? outcome.error.code : undefined
  const changed = code === 'SCHEMA_CHANGE_SUPERSEDED' || (!outcome && runLost(status.state))
  if (changed && !step.last) return 'again'
  return code === undefined || changed || code === STOPPED
    ? untold(incomplete, recovery, execution)
    : no(incomplete, context(), precheck)
}

function present(
  { execution, status }: Installation,
  result: Extract<InstallResult, { readonly changed: false }>,
  { saved, before, precheck }: Parameters<typeof askInstall>[1],
  opts: KernelCommandOpts,
): void {
  const domains = result.domains.map((domain): DryRunMove => {
    const root = saved.references.findIndex(({ origin }) => origin === domain.origin)
    const from =
      before.find(({ origin }) => origin === domain.origin)?.revision ??
      saved.request.domains[root]?.currentRevision
    return { ...domain, ...(from === undefined ? {} : { from }) }
  })
  const answer = result.wouldInstall === true ? 'yes' : 'nothing'
  if (isMachine(opts)) {
    const references = saved.references.map(({ line: _line, ...reference }) => reference)
    output(
      { dryRun: true, answer, ...result, domains, execution, status, references, precheck },
      opts,
    )
    return
  }
  if (answer === 'nothing') {
    log.success('Nothing to install: already current.')
    return
  }
  const moves = domains.map(moveLabel)
  const yes = 'Would be accepted now (nothing was installed):'
  if (moves.length === 1) log.success(`${yes} ${moves[0]}`)
  else {
    log.success(yes)
    for (const move of moves) console.log(`  ${move}`)
  }
}

function moveLabel({ origin, revision, from }: DryRunMove): string {
  const to = short(revision)
  if (from === revision) return `${origin} ${to} (same revision)`
  return `${origin} ${from === undefined ? 'unread' : from === null ? 'not installed' : short(from)} -> ${to}`
}

function short(revision: string): string {
  return revision.replace(/^(sha256:.{12}).*$/u, '$1')
}

/** The Kernel would refuse this install: the report of the install it refuses, after that fact. */
function no(
  error: unknown,
  lifecycle: LifecycleContext,
  precheck: InstallPrecheck,
): InstallFailure {
  return {
    error,
    render: 'kernel',
    lifecycle,
    headline: 'Would be refused now. Nothing was installed.',
    fields: { dryRun: true, answer: 'no' },
    exitCode: Math.max(REFUSED_EXIT, failureExitCode(error)),
    ...(predictedRefusal(error) ? { precheck } : {}),
  }
}

/** No answer about this install, which is no refusal of it: only asking again can tell. */
function untold(
  error: unknown,
  { fresh }: OperationRecovery,
  execution: NodeId | undefined,
): InstallFailure {
  const cause = causeOf(error)
  const why =
    cause.code === 'SCHEMA_CHANGE_SUPERSEDED' ? 'the Instance changed meanwhile' : cause.message
  return {
    error: new AstraleError(
      'DRY_RUN_UNANSWERED',
      `Could not be told (${why.replace(/\.$/u, '')}). Nothing was installed.`,
      `Ask again: ${fresh}`,
    ),
    render: 'kernel',
    fields: {
      dryRun: true,
      answer: 'unknown',
      cause,
      again: fresh,
      ...(execution === undefined ? {} : { execution }),
    },
    exitCode: TRY_LATER_EXIT,
  }
}

function causeOf(error: unknown): { readonly code: string; readonly message: string } {
  if (error instanceof IncompleteInstallation) {
    const { state, outcome } = error.installation.status
    if (outcome?.kind === 'failed')
      return { code: outcome.error.code, message: outcome.error.message }
    if (runLost(state)) return { code: 'EXPIRED', message: 'the Kernel lost the run' }
    return outcome === undefined
      ? { code: 'PENDING', message: `no answer in time, the run is ${state}` }
      : { code: 'CANCELLED', message: 'the run was cancelled' }
  }
  const { code, message } = classifyFailure(error)
  const reason = error instanceof ResponseError ? reasonCode(error.reason) : undefined
  return { code: reason ?? String(code), message }
}

/** Whether the Kernel cannot be asked: it is below the wire level that says `dryRun`. */
function tooOld(error: unknown): boolean {
  return (
    error instanceof InexpressibleError ||
    (error instanceof ResponseError &&
      functionInputIssues(error.reason).some(({ path, message }) =>
        /\bdryRun\b/u.test(`${path} ${message}`),
      ))
  )
}

function unsupported(cause: unknown): InstallFailure {
  return {
    error: new AstraleError(
      'DRY_RUN_UNSUPPORTED',
      'This Kernel is too old to answer --dry-run. Nothing was installed.',
      undefined,
      { cause },
    ),
    render: 'kernel',
    fields: { dryRun: true, answer: 'unknown' },
    exitCode: 1,
  }
}

/** No Kernel does this. One that did must not be told as an install that did not happen. */
function ignoredDryRun(execution: NodeId): AstraleError {
  return new AstraleError(
    'DRY_RUN_IGNORED',
    `The Kernel installed instead of answering (${execution}).`,
    'Read what is installed with `astrale domain list`, and report it to the Host operator.',
  )
}
