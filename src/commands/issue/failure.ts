import { formatKernelError } from '../../connection/errors'
import { ReportRefused } from '../../issues/submit'
import { isMachine, type OutputOpts } from '../../lib/terminal/output'

/**
 * Present a failed issue command like every Kernel-touching command (typed refusals, hints), then
 * exit. `sent` is what the command knows of its call: what to do when it may have run, or that it only
 * reads.
 */
export async function failIssueCommand(
  cause: unknown,
  options: OutputOpts & { readonly debug?: boolean },
  sent?: { readonly again: string } | { readonly reads: true },
): Promise<never> {
  const kept = cause instanceof ReportRefused ? cause.kept : undefined
  await formatKernelError(
    cause instanceof ReportRefused ? cause.refusal : cause,
    isMachine(options),
    '',
    options.debug,
    {
      ...(sent === undefined ? {} : { sent }),
      ...(kept === undefined ? {} : { notes: { fields: {}, lines: [], hint: kept } }),
    },
  )
  process.exit(1)
}
