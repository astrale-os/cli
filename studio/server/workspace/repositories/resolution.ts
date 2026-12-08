/**
 * Bringing a repository current with the agent (Resolve with agent): what the agent is asked, and
 * what the Studio reads of how it ended.
 *
 * The agent merges the remote's default branch into the branch the repository is on, resolving
 * each conflict so that both sides keep their intent, and runs the checks of the Domains the
 * repository holds. It never pushes, never forces anything, and never resets or stashes away the
 * person's uncommitted work: it commits that first, or stops and says so. The push is the
 * person's. Whether it worked is read from the repository itself, never from what the agent says;
 * only how the checks ended is.
 */
import type { RepositoryChecks } from '../../../shared/contracts/repositories'

/** What the agent is told of the repository it brings current. */
export interface ResolutionBrief {
  /** the repository's name, as the Project lists it */
  readonly name: string
  /** its folder, from the agent's working directory: `.` when it is that one */
  readonly path: string
  readonly branch: string
  readonly remote: string
  readonly defaultBranch: string
  readonly behind: number
  readonly ahead: number
  /** whether its working tree holds changes that are not committed */
  readonly changed: boolean
  /** the Domains it holds, each from the agent's working directory */
  readonly domains: readonly string[]
}

/** The chat the agent works in is called this. */
export const resolutionTitle = (name: string): string => `Bring ${name} up to date`

/** The line the agent ends with, saying how the checks ended. */
const CHECKS_LINE: Record<RepositoryChecks, string> = {
  passed: 'Checks: passed',
  failed: 'Checks: failed',
  'not-run': 'Checks: not run',
}

const commits = (count: number): string => `${count} commit${count === 1 ? '' : 's'}`

/** What the agent is asked: one turn, its rules stated, its last line said in advance. */
export function resolutionInstruction(brief: ResolutionBrief): string {
  const target = `${brief.remote}/${brief.defaultBranch}`
  const where = brief.path === '.' ? 'the working directory' : `\`${brief.path}\``
  const apart = [
    `${commits(brief.behind)} behind`,
    ...(brief.ahead > 0 ? [`${commits(brief.ahead)} of its own`] : []),
  ].join(', ')
  const lines = [
    `Bring the ${brief.name} repository (${where}) up to date with ${brief.remote}'s default branch.`,
    '',
    `Its current branch, \`${brief.branch}\`, is ${apart} against \`${target}\`. Merge \`${target}\` into \`${brief.branch}\` (a merge, not a rebase), and resolve every conflict so that the intent of both sides is kept.`,
    '',
    'Rules, without exception:',
    '- Never push, and never force anything.',
    "- Never reset, stash, discard or otherwise set aside the owner's uncommitted work.",
    brief.changed
      ? `- The working tree holds uncommitted changes. Commit them first, on \`${brief.branch}\`, with a message that says what they are. If they are not yours to commit (unfinished, or unrelated), stop before merging and say so.`
      : '- If the working tree holds uncommitted changes when you start, commit them first, or stop and say so.',
    '- If a conflict cannot be resolved with confidence, abort the merge (`git merge --abort`) so the branch is as it was, and say what stands in the way.',
    '',
    brief.domains.length > 0
      ? `Then run the checks of each Domain it holds (${brief.domains.map((path) => `\`${path}\``).join(', ')}): their typecheck, test and lint scripts, from the Domain's directory. Fix what the merge broke.`
      : "Then run the repository's checks: its typecheck, test and lint scripts. Fix what the merge broke.",
    '',
    `Finish with what changed, and leave the push to the owner. End your message with exactly one of these lines: \`${CHECKS_LINE.passed}\`, \`${CHECKS_LINE.failed}\` or \`${CHECKS_LINE['not-run']}\`.`,
  ]
  return lines.join('\n')
}

/** How the checks ended, as the agent's last such line says; none when it said none. */
export function checksOf(text: string): RepositoryChecks | undefined {
  const said = [
    ...text.matchAll(/^[\s>*_`-]*checks[*_`]*\s*:\s*[*_`]*\s*(passed|failed|not run)\b/gim),
  ]
    .at(-1)?.[1]
    ?.toLowerCase()
  if (said === undefined) return undefined
  return said === 'not run' ? 'not-run' : (said as RepositoryChecks)
}
