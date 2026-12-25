import { formatKernelError } from '../../connection/errors'
import { ReportRefused } from '../../issues/submit'
import { isMachine, type OutputOpts } from '../../lib/terminal/output'

/**
 * Present a failed issue command like every Kernel-touching command (typed refusals, hints), then
 * exit. `again` is what the command knows of sending its call again when it may have run.
 */
export async function failIssueCommand(
  cause: unknown,
  options: OutputOpts & { readonly debug?: boolean },
  again?: string,
): Promise<never> {
  const kept = cause instanceof ReportRefused ? cause.kept : undefined
  await formatKernelError(
    cause instanceof ReportRefused ? cause.refusal : cause,
    isMachine(options),
    '',
    options.debug,
    {
      ...(again === undefined ? {} : { sent: { again } }),
      ...(kept === undefined ? {} : { notes: { fields: {}, lines: [], hint: kept } }),
    },
  )
  process.exit(1)
}
