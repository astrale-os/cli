/**
 * Whether the Workspace's folder is a git repository, as one mark: a branch in a small tile. Lit
 * when it is one; a dot on it when the folder differs from `HEAD`; struck through, on a dashed
 * tile, when it is none. The same mark in the header's chip and on the Workspace page.
 */

import { GitBranch } from 'lucide-react'

import { cn } from '@/lib/utils'

import type { RepositoryStanding } from './words'

const TILE: Record<RepositoryStanding, string> = {
  clean: 'border-success/35 bg-success/12 text-success',
  changed: 'border-success/35 bg-success/12 text-success',
  none: 'border-dashed border-muted-foreground/45 bg-transparent text-muted-foreground/70',
}

export function RepositoryMark({
  standing,
  className,
}: {
  standing: RepositoryStanding
  className?: string
}) {
  return (
    <span
      aria-hidden
      data-repository-mark={standing}
      className={cn(
        'relative grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[7px] border transition-colors',
        TILE[standing],
        className,
      )}
    >
      <GitBranch className="h-3 w-3" strokeWidth={2.4} />
      {/* no repository: the branch is struck through */}
      {standing === 'none' && (
        <span className="pointer-events-none absolute h-px w-[18px] -rotate-45 rounded-full bg-muted-foreground/70" />
      )}
      {/* the folder differs from HEAD */}
      {standing === 'changed' && (
        <span className="absolute -right-[3px] -top-[3px] h-[7px] w-[7px] rounded-full border border-card bg-warning" />
      )}
    </span>
  )
}
