import type { CommandDefinition } from '../../program'

import { findReportedIssue, reportedIssueMethodPath } from '../../issues/reported'
import { log } from '../../lib/terminal/log'
import { isMachine, output } from '../../lib/terminal/output'
import { failIssueCommand } from './failure'
import { withIssueAdminOptions } from './options'
import { reporterSession, withReporter, type ReportedIssueOptions } from './session'

export async function archiveReportedIssueCommand(
  reference: string,
  options: ReportedIssueOptions,
  dependencies = reporterSession,
): Promise<{ reference: string; archived: true }> {
  return withReporter(
    options,
    async (reporter) => {
      const { origin, issues } = await reporter.issues()
      const issue = findReportedIssue(issues, reference)
      await reporter.call(reportedIssueMethodPath(origin, issue.id, 'archive'), {})
      return { reference: issue.reference, archived: true as const }
    },
    dependencies,
  )
}

export default withIssueAdminOptions({
  name: 'archive',
  description: 'Withdraw one of your reports (triage keeps its history)',
  arguments: [{ name: 'reference', description: 'Issue reference, e.g. DEV-12' }],
  action: async (reference: string, options: ReportedIssueOptions) => {
    try {
      const result = await archiveReportedIssueCommand(reference, options)
      if (isMachine(options) || options.format !== undefined) output(result, options)
      else log.success(`Archived: ${result.reference}`)
    } catch (cause) {
      await failIssueCommand(cause, options, {
        again: 'Run the same command again: a report already archived stays archived.',
      })
    }
  },
} satisfies CommandDefinition)
