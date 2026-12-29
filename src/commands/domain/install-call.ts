import type { NodeId } from '@astrale-os/sdk/graph/node'

import { ResponseError } from '@astrale-os/sdk/client'
import chalk from 'chalk'

import type { KernelCommandOpts, OperationRecovery } from '../../connection'
import type { LifecycleContext } from '../../connection/installation-result'
import type { RequestGuards } from '../../connection/reasons'
import type { InstallPrecheck } from './install-precheck'
import type { SavedOperation, SavedOperations } from './saved-operation'

import { notSent } from '../../connection/effect'
import { formatKernelError } from '../../connection/errors'
import {
  failureExitCode,
  IncompleteInstallation,
  outcomeKnown,
  renderInterruptedWait,
} from '../../connection/installation-result'
import { reasonCode } from '../../connection/reasons'
import { AstraleError } from '../../errors'
import { formatElapsed } from '../../lib/terminal/format'
import { fatal, log, spinner } from '../../lib/terminal/log'
import { isMachine } from '../../lib/terminal/output'

/**
 * Why an install or uninstall stopped, rendered once its Kernel session is closed: `input` failures
 * (an invalid reference, a refused consent) as command errors, `kernel` failures as Kernel command
 * failures with what the command knows of its operation.
 */
export interface InstallFailure {
  readonly error: unknown
  readonly render: 'input' | 'kernel'
  /**
   * The operation of the call that failed, and the Execution the Kernel answered for it, if any.
   * Absent, the command failed before that call.
   */
  readonly lifecycle?: LifecycleContext
  /**
   * The pre-check of an install the Kernel refused for dependency or dependent compatibility:
   * `--json` carries it beside the error, and a human sees its proposed grouped install again
   * under the refusal.
   */
  readonly precheck?: InstallPrecheck
  /** The exit status, when the failure alone does not decide it. */
  readonly exitCode?: number
  /** Members `--json` adds beside the failure. */
  readonly fields?: Readonly<Record<string, unknown>>
  /** What a human reads above the failure. */
  readonly headline?: string
}

/**
 * Run one Kernel install or uninstall call behind the command spinner and present its result, the
 * `runKernelCommand` lifecycle inside an already open session: the checks that precede the call
 * (Kernel probe, deployment reads, consent prompts) run before the spinner starts. The call learns
 * the Execution the Kernel answered through `started`, with the Kernel's `replayed` marker, so a
 * failure says whether one exists and the presentation whether the operation ran before.
 *
 * This is the one place that keeps the request: saved before it is sent, and dropped once its
 * outcome is known. Whatever ends the command in between leaves it for `--operation`.
 */
export async function runInstallCall<Result>(
  opts: KernelCommandOpts,
  step: {
    readonly label: string
    readonly operations: SavedOperations
    /** The request as it is sent, and as the operation names it from now on. */
    readonly saved: SavedOperation
    /** The request was saved by the command that first sent it: this one sends it again. */
    readonly again: boolean
    /** What the request expects of the Domains it installs. */
    readonly guards?: RequestGuards
    readonly recovery: OperationRecovery
    readonly call: (started: (execution: NodeId, replayed?: boolean) => void) => Promise<Result>
    /**
     * What the answer says of the outcome: `known`, `running` when the wait ended without it, or
     * `open` for a maintenance session that awaits its next command.
     */
    readonly outcome: (result: Result) => 'known' | 'running' | 'open'
    readonly format: (
      result: Result,
      machine: boolean,
      context: LifecycleContext,
    ) => void | Promise<void>
  },
): Promise<InstallFailure | undefined> {
  const machine = isMachine(opts)
  let execution: NodeId | undefined
  let replayed: boolean | undefined
  const { operations, saved, again } = step
  const { operation } = saved.request
  const context = (): LifecycleContext => ({
    lifecycle: saved.lifecycle,
    recovery: step.recovery,
    ...(again ? { savedRequest: true as const } : {}),
    ...(step.guards === undefined ? {} : { guards: step.guards }),
    entries: saved.request.domains.length,
    ...('mode' in saved.request && saved.request.mode === 'maintenance'
      ? { maintenance: true as const }
      : {}),
    ...(execution === undefined ? {} : { started: execution }),
    ...(replayed === undefined ? {} : { replayed }),
  })
  if (!again) {
    await operations.save(operation, saved).catch(() => {
      if (machine) return
      log.warn(
        `The request of operation ${operation} could not be saved: sent again, it would be planned again.`,
      )
    })
  } else if (!machine) {
    log.info(
      `Operation ${operation} has a saved request: sending it again as it was. Nothing is read or planned again.`,
    )
  }
  const spin = machine ? null : spinner(`${step.label}...`, { interruptible: true })
  // Ctrl-C (SIGINT) stops waiting, never the Execution: say where it continues, and exit 130, the
  // shell's convention for an interrupt.
  const interrupted = () => {
    spin?.stop()
    renderInterruptedWait(context(), machine)
    process.exit(130)
  }
  process.once('SIGINT', interrupted)
  const startTime = performance.now()
  const elapsed = () => chalk.dim(formatElapsed(performance.now() - startTime))
  const forget = () =>
    operations.forget(operation).catch(() => {
      if (!machine) log.warn(`The saved request of operation ${operation} could not be removed.`)
    })
  try {
    const result = await step
      .call((answered, marker) => {
        execution = answered
        replayed = marker
      })
      .finally(() => process.off('SIGINT', interrupted))
    const outcome = step.outcome(result)
    if (outcome === 'known') await forget()
    // A wait that ended before the Execution did is no failure: a neutral mark, not a cross.
    if (outcome === 'running') spin?.info(`${step.label} not ended yet ${elapsed()}`)
    else spin?.succeed(`${step.label} ${elapsed()}`)
    if (!machine) console.log('')
    await step.format(result, machine, context())
    return undefined
  } catch (error) {
    if (outcomeKnown(context(), error)) await forget()
    if (!machine && spin) spin.fail(`${step.label} failed ${elapsed()}`)
    return { error, render: 'kernel', lifecycle: context() }
  }
}

/**
 * Whether the Kernel refused for what the pre-check predicts: only then is the pre-check shown beside
 * the refusal.
 */
export function predictedRefusal(error: unknown): boolean {
  const code =
    error instanceof IncompleteInstallation && error.installation.status.outcome?.kind === 'failed'
      ? error.installation.status.outcome.error.code
      : error instanceof ResponseError
        ? reasonCode(error.reason)
        : undefined
  return [
    'SCHEMA_ARTIFACT_INVALID',
    'SCHEMA_DEPENDENCY_INCOMPATIBLE',
    'SCHEMA_DEPENDENTS_INCOMPATIBLE',
  ].includes(code ?? '')
}

/**
 * Render one install or uninstall failure and exit: 2 for an Execution that ended `failed`, 5 for a
 * conflict over its operation or while another schema change is active, else 1.
 */
export async function exitWithInstallFailure(
  failure: InstallFailure,
  opts: KernelCommandOpts,
  lifecycle: LifecycleContext['lifecycle'],
): Promise<never> {
  if (failure.render === 'input' && failure.error instanceof AstraleError)
    fatal(failure.error, { ...opts, exitCode: failure.exitCode })
  const machine = isMachine(opts)
  if (!machine && failure.headline !== undefined) log.warn(failure.headline)
  await formatKernelError(failure.error, machine, undefined, opts.debug, {
    ...(failure.lifecycle !== undefined
      ? { lifecycle: failure.lifecycle }
      : failure.fields === undefined
        ? { notes: notSent(lifecycle) }
        : {}),
    fields: {
      ...failure.fields,
      ...(failure.precheck === undefined ? {} : { precheck: failure.precheck }),
    },
  })
  if (!machine && failure.precheck?.command !== undefined) {
    log.dim(`  The pre-check proposes: ${failure.precheck.command}`)
  }
  process.exit(
    failure.exitCode ?? (failure.render === 'kernel' ? failureExitCode(failure.error) : 1),
  )
}
