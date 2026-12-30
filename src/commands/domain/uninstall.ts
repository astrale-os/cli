import type { Uninstallation } from '@astrale-os/sdk/client/schema'
import type { OperationId, UninstallReceipt, UninstallRequest } from '@astrale-os/sdk/client/schema'

import chalk from 'chalk'

import type { KernelCommandOpts } from '../../connection'
import type { Lifecycle, LifecycleContext } from '../../connection/installation-result'
import type { CommandDefinition } from '../../program/index'
import type { InstallFailure } from './install-call'
import type { SavedOperations, SavedUninstall } from './saved-operation'

import { withClientSession } from '../../connection'
import { operationRecovery } from '../../connection/command'
import {
  announcingLifecycle,
  answerMembers,
  completedExecutionLine,
  conflictFailure,
  installationResult,
  renderRunning,
  replayLine,
  runningReport,
  stillRunning,
} from '../../connection/installation-result'
import { commandWait } from '../../connection/session'
import { targetFlags } from '../../connection/target'
import { AstraleError } from '../../errors'
import { shellCommand } from '../../lib/shell-command'
import { canPrompt } from '../../lib/terminal/interactive'
import { log } from '../../lib/terminal/log'
import { output } from '../../lib/terminal/output'
import { dangerPanel } from '../../lib/terminal/panel'
import { confirmWithInput } from '../../lib/terminal/prompt'
import { WAIT_TIMEOUT_OPTION } from '../../program/options'
import { exitWithInstallFailure, runInstallCall } from './install-call'
import { acceptDomainOperationId, createDomainOperationId } from './operation'
import {
  admitSavedOperation,
  findSavedOperation,
  savedOperations,
  sender,
  uninstallFlags,
} from './saved-operation'

type UninstallOpts = KernelCommandOpts & {
  readonly yes?: boolean
  readonly destructive?: boolean
  readonly operation?: string
  readonly wait?: boolean
}

/** A completed uninstall's receipt with its Execution, or its Execution still running. */
type UninstallResult =
  | (UninstallReceipt & Pick<Uninstallation, 'execution' | 'status'>)
  | { readonly running: Uninstallation }

/** Public Kernel uninstall syscall input for one canonical non-empty Domain set. */
export function uninstallCallInput(
  origins: readonly [string, ...string[]],
  mode: 'safe' | 'destructive' = 'safe',
  operation: OperationId = createDomainOperationId('uninstall'),
): UninstallRequest {
  return Object.freeze({
    operation,
    domains: canonicalOrigins(origins),
    data: Object.freeze({ mode }),
  })
}

export default {
  name: 'uninstall',
  description: 'Uninstall one or more domains through the public Kernel syscall',
  afterHelpText: `
Behavior:
  Atomically removes the exact selected set of installed Domains. Dependencies
  inside the set are allowed; a surviving dependent blocks the whole operation.

  Safe mode is the default and never deletes application data. --destructive
  deletes every application fact whose concrete Class is owned by a selected
  Domain, whatever their number. Neither mode cascades into unselected
  Domains: an Edge they hold to a removed Node detaches, or blocks the whole
  operation when its endpoint restricts. More Edges at the removed Nodes than
  the Host's bound also block it, with a count that is a lower bound ("at
  least").

  Type the exact canonical Domain list to confirm, or pass --yes in automation.
  A fresh operation id is generated automatically; its outcome is final. An
  uninstall that ended (failed or cancelled) used its operation: try again
  without --operation ("fresh"). A failure exits 2 when the uninstall ended
  failed, 5 when it was refused as an operation conflict or while another
  schema change is active (SCHEMA_CHANGE_ACTIVE), else 1; --json
  carries the execution, "observe" and, once the operation is used, "fresh".
  When the outcome is unknown (no answer, or an answer that cannot tell), the
  uninstall may have started: run the command the CLI prints ("resend"), the
  same one with its --operation, never one without it. It reports the recorded
  outcome (--json: "replayed"), or starts the uninstall once if it never did.
  --operation also takes your own id, for automation. Any other request under
  a used id is refused as an operation conflict, exit 5: nothing starts, and
  the CLI names the execution the id belongs to and its outcome. When the
  answer names the execution the Kernel recorded, the CLI prints the commands
  that follow it instead (--json: "execution", "follow", "observe").
  The CLI waits for the outcome up to --timeout (110000 ms without it), which
  bounds the uninstall request and its wait together; --no-wait returns at
  once. An uninstall not ended then is no failure: the CLI prints its
  execution and how to follow it, and exits 0.
  Ctrl-C stops waiting, never the uninstall: the CLI names its execution and
  exits 130.

  To change an installed Domain, use domain install: it upgrades the Domain in
  place and keeps its data and identity, a changed issuer included
  (--allow-issuer-change).

Examples:
  $ astrale domain uninstall grc.example -i staging.on.astrale.cloud
  $ astrale domain uninstall app.example shared.example --destructive
  $ astrale domain uninstall grc.example -i staging.on.astrale.cloud --yes --json
  $ astrale domain uninstall grc.example --operation 139137b5-af47-47ce-92b2-b64a2b0c63d7 --yes
`,
  arguments: [
    {
      name: 'origins',
      description: 'One or more installed Domain origins to remove atomically',
      required: true,
      variadic: true,
    },
  ],
  options: [
    {
      flags: '--destructive',
      description: 'Delete data typed by the selected Domains in the same atomic uninstall',
    },
    {
      flags: '--yes',
      description: 'Confirm the complete Domain uninstall without prompting',
    },
    {
      flags: '--operation <uuid>',
      description:
        'Operation to send again, as printed after an unknown outcome; or your own id, for automation',
    },
    {
      flags: '--no-wait',
      description: 'Return the durable execution state without waiting for completion',
    },
    WAIT_TIMEOUT_OPTION,
  ],
  action: async (origins: [string, ...string[]], opts: UninstallOpts) => {
    await uninstallDomains(origins, opts)
  },
} satisfies CommandDefinition

export interface UninstallDependencies {
  readonly withClientSession: typeof withClientSession
  readonly lifecycle: typeof announcingLifecycle
  /** The requests saved on this machine until their outcome is known. */
  readonly operations: SavedOperations
}

/**
 * Uninstall the selected Domains in one atomic Kernel operation. An uninstall reads nothing to plan:
 * its request is its arguments, and the Kernel takes no revision it would expect installed.
 */
export async function uninstallDomains(
  origins: readonly [string, ...string[]],
  opts: UninstallOpts,
  dependencies: Partial<UninstallDependencies> = {},
): Promise<void> {
  const deps = {
    withClientSession,
    lifecycle: announcingLifecycle,
    operations: savedOperations(),
    ...dependencies,
  }
  const selected = canonicalOrigins(origins)
  const operation: OperationId =
    opts.operation === undefined
      ? createDomainOperationId('uninstall')
      : acceptDomainOperationId(opts.operation, 'uninstall')
  await confirmUninstall(selected, opts)

  const command = uninstallKernelCommand(selected, opts, operation)
  const found =
    opts.operation === undefined ? undefined : await findSavedOperation(deps.operations, operation)
  const failure = await deps
    .withClientSession(
      opts,
      async ({ session, target, identity }) => {
        const by = sender(target, identity)
        const saved: SavedUninstall | InstallFailure =
          found === undefined
            ? { version: 1, lifecycle: 'uninstall', ...by, request: command.request }
            : admitSavedOperation(found, {
                lifecycle: 'uninstall',
                roots: selected,
                flags: uninstallFlags(opts),
                ...by,
              })
        if ('error' in saved) return saved
        return runInstallCall(opts, {
          label: command.label,
          operations: deps.operations,
          saved,
          again: found !== undefined,
          recovery: command.recovery,
          // A conflict over the operation refuses this uninstall: the request it names is read
          // only to say which one it is.
          call: (started) => {
            const began = Date.now()
            return command
              .fn(deps.lifecycle(session, started), saved.request as unknown as UninstallRequest)
              .catch(async (error: unknown) => {
                const { options } = commandWait(opts.timeout)
                throw await conflictFailure(
                  error,
                  session.schema,
                  options && (() => began + options.timeoutMs - Date.now()),
                )
              })
          },
          outcome: (result) => ('running' in result ? 'running' : 'known'),
          format: (result, machine, context) => command.format(result, opts, machine, context),
        })
      },
      command.credential,
    )
    .catch((error: unknown): InstallFailure => ({ error, render: 'kernel' }))
  if (failure !== undefined) await exitWithInstallFailure(failure, opts, 'uninstall')
}

/** One uninstall: its label, its request, its operation recovery, and the call that sends it. */
export function uninstallKernelCommand(
  selected: readonly [string, ...string[]],
  opts: UninstallOpts,
  operation: OperationId = opts.operation === undefined
    ? createDomainOperationId('uninstall')
    : acceptDomainOperationId(opts.operation, 'uninstall'),
) {
  const recovery = operationRecovery({
    operation,
    fresh: uninstallCommand(selected, opts),
    named: opts.operation !== undefined,
    target: targetFlags(opts),
  })
  const request = uninstallCallInput(selected, opts.destructive ? 'destructive' : 'safe', operation)
  return {
    opts,
    request: { operation, domains: [...selected], data: { mode: request.data.mode } },
    label: `Uninstalling ${selected.length === 1 ? 'domain' : 'domains'} ${selected.join(', ')} (operation ${operation})`,
    recovery,
    credential: { principal: 'caller' as const },
    fn: async (
      lifecycle: Pick<Lifecycle, 'uninstall'>,
      sent: UninstallRequest = request,
    ): Promise<UninstallResult> => {
      // --timeout bounds the whole uninstall, its wait included; --no-wait answers at once.
      const { wait, options } = commandWait(opts.timeout)
      const installation = await lifecycle.uninstall(
        {
          ...sent,
          waitMs: opts.wait === false ? 0 : wait.waitMs,
        },
        options,
      )
      if (stillRunning(installation.status)) return { running: installation }
      return {
        ...installationResult(installation, 'uninstall'),
        execution: installation.execution,
        status: installation.status,
      }
    },
    format: (
      result: UninstallResult,
      formatOpts: KernelCommandOpts,
      machine: boolean,
      context: LifecycleContext,
    ) => {
      if ('running' in result) {
        if (machine) output(runningReport(result.running, context), formatOpts)
        else renderRunning(result.running, context, opts.wait !== false)
        return
      }
      if (machine) {
        output({ ...result, ...answerMembers(context) }, formatOpts)
        return
      }
      const removed = result.transitions.map(({ intent }) => intent.origin)
      log.success(
        `${removed.length === 1 ? 'Domain' : 'Domains'} uninstalled: ${removed.join(', ')}`,
      )
      log.dim(`  operation: ${result.operation}`)
      log.dim(`  ${completedExecutionLine(result)}`)
      const replayed = replayLine(context, result.status)
      if (replayed !== undefined) log.dim(`  ${replayed}`)
    },
  }
}

/** This uninstall as a command line, with a fresh operation. */
function uninstallCommand(origins: readonly [string, ...string[]], opts: UninstallOpts): string {
  return shellCommand([
    'astrale',
    'domain',
    'uninstall',
    ...origins,
    ...(opts.destructive ? ['--destructive'] : []),
    '--yes',
    ...(opts.wait === false ? ['--no-wait'] : []),
    ...targetFlags(opts),
    ...(opts.timeout === undefined ? [] : ['--timeout', opts.timeout]),
  ])
}

async function confirmUninstall(
  origins: readonly [string, ...string[]],
  opts: UninstallOpts,
): Promise<void> {
  if (opts.yes) return

  const selection = origins.join(', ')
  const destructive = opts.destructive === true

  if (!canPrompt(opts)) {
    const subject = origins.length === 1 ? 'Domain' : 'Domains'
    throw new AstraleError(
      'CONFIRMATION_REQUIRED',
      `Uninstalling ${subject} "${selection}" requires explicit confirmation.`,
      `Re-run with --yes: astrale domain uninstall ${origins.join(' ')}${destructive ? ' --destructive' : ''} --yes`,
    )
  }

  const warning = dangerPanel(destructive ? 'DESTRUCTIVE DOMAIN UNINSTALL' : 'DOMAIN UNINSTALL', [
    `domains    ${chalk.bold(selection)}`,
    '',
    'This atomically removes the exact selected Domain set.',
    ...(destructive
      ? [
          'This permanently deletes application data owned by the selected Domains.',
          'Surviving dependents and foreign references still block removal.',
        ]
      : [
          'Safe mode never deletes application data.',
          'The Kernel refuses removal while dependents or selected data remain.',
        ]),
  ])
  if (!(await confirmWithInput(warning, selection))) {
    throw new AstraleError('UNINSTALL_CANCELLED', `Domain uninstall cancelled for "${selection}".`)
  }
}

function canonicalOrigins(origins: readonly [string, ...string[]]): readonly [string, ...string[]] {
  return Object.freeze([...new Set(origins)].sort(compare)) as [string, ...string[]]
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
