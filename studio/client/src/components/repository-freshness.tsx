/**
 * How a repository stands against its remote's default branch, in a glyph or a word, as its branch
 * is followed by it: in the bar's label, in the list of repositories, and on one of them.
 */

import { type RepositoryStanding, stateWord } from '@shared/contracts/repositories'
import { ArrowDown, Check, CloudOff, FilePen, GitFork, Loader2 } from 'lucide-react'

import { cn } from '@/lib/utils'
import { BRANCH_STATE_GLYPH, BRANCH_STATE_WORD } from '@/studio/bar/fold'

/** Words wait on the person in the warning's tone; what Update does, in the accent's. */
function toneOf(standing: RepositoryStanding): string {
  if (standing.need === 'behind') return 'text-primary'
  if (standing.need === undefined || standing.need === 'offline') return 'text-muted-foreground'
  return 'text-warning'
}

/**
 * How a repository stands, after its branch: a tick, an arrow and a count, or a word. `fold` lets
 * the word give way to its glyph as the bar narrows.
 */
export function Freshness({
  standing,
  resolving = standing.resolution?.status === 'running',
  fold = false,
}: {
  standing: RepositoryStanding
  resolving?: boolean
  fold?: boolean
}) {
  if (resolving)
    return <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
  const tone = toneOf(standing)
  switch (standing.state) {
    case 'current':
      return <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2.5} />
    case 'behind':
      return (
        <span className={cn('inline-flex shrink-0 items-center font-semibold', tone)}>
          <ArrowDown aria-hidden className="h-3.5 w-3.5" strokeWidth={2.5} />
          {standing.behind}
        </span>
      )
    case 'offline':
      return <CloudOff aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    case 'diverged':
    case 'local-changes': {
      const Glyph = standing.state === 'diverged' ? GitFork : FilePen
      return (
        <span className={cn('inline-flex shrink-0 items-center font-semibold', tone)}>
          <span className={cn(fold && BRANCH_STATE_WORD)}>{stateWord(standing.state)}</span>
          {fold && <Glyph aria-hidden className={cn('h-3.5 w-3.5', BRANCH_STATE_GLYPH)} />}
        </span>
      )
    }
    case undefined:
      return null
  }
}
