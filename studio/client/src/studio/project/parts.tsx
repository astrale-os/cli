/** What the Build and Live panels, and the Publish dialog, say the same way. */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import type { SceneBadge } from '../scene/types'

import { TONE_TEXT } from '../canvas/tones'
import { Fold } from '../inspector/parts'
import { KeyGlyph, useMarkingBundle } from '../workspace/marks'
import { type ChangeRow, type Draft, SIGN_TONES } from './draft'

/** A state as its card says it: a dot and a word. */
export function StateWord({ badge, className }: { badge: SceneBadge; className?: string }) {
  return (
    <span
      title={badge.title}
      data-state-word={badge.label}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 text-[12px]',
        TONE_TEXT[badge.tone ?? 'muted'],
        className,
      )}
    >
      {badge.dot && <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
      {badge.label}
    </span>
  )
}

/** One thing that changed: its sign, its mark and name, and what it is, quieter. */
function ChangeLine({ row, bundle }: { row: ChangeRow; bundle?: StudioSchemaBundle }) {
  return (
    <div
      title={row.detail}
      data-change={`${row.sign} ${row.name}`}
      className="flex items-center gap-2 py-[3px] text-[13px]"
    >
      <span
        aria-label={row.sign === '+' ? 'added' : row.sign === '~' ? 'changed' : 'removed'}
        className={cn(
          'w-3 shrink-0 text-center font-mono text-[13px] font-semibold',
          TONE_TEXT[SIGN_TONES[row.sign]],
        )}
      >
        {row.sign}
      </span>
      {row.noun !== '' && <KeyGlyph subject={row.subject} {...(bundle ? { bundle } : {})} />}
      <span className={cn('min-w-0 truncate', row.sign === '−' && 'text-muted-foreground')}>
        {row.name}
      </span>
      <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">{row.noun}</span>
    </div>
  )
}

/** What a Domain never published would bring: how many of each thing, never each of them. */
function countsOf(bundle: StudioSchemaBundle): { count: number; noun: string }[] {
  const ir = bundle.ir
  if (!ir) return []
  const classes = Object.values(ir.classes)
  const edges = classes.filter((entry) => entry.type === 'edge').length
  const many = (count: number, one: string, all: string) => ({
    count,
    noun: count === 1 ? one : all,
  })
  return [
    many(classes.length - edges, 'Class', 'Classes'),
    many(edges, 'relationship', 'relationships'),
    many(Object.keys(ir.functions ?? {}).length, 'function', 'functions'),
    many(Object.keys(ir.policies ?? {}).length, 'Policy', 'Policies'),
    many(Object.keys(ir.views ?? {}).length, 'View', 'Views'),
  ].filter((entry) => entry.count > 0)
}

/** The Draft against what is published, as a short list. */
export function DraftChanges({
  domainId,
  draft,
  limit = 12,
}: {
  domainId: string
  draft: Extract<Draft, { kind: 'changed' | 'new' }>
  limit?: number
}) {
  const bundle = useMarkingBundle(domainId)
  if (draft.kind === 'changed')
    return (
      <Fold
        rows
        items={draft.rows}
        limit={limit}
        render={(row) => (
          <ChangeLine key={`${row.sign}${row.subject}`} row={row} {...(bundle ? { bundle } : {})} />
        )}
      />
    )
  if (!bundle) return <Skeleton className="h-12 w-full" />
  const counts = countsOf(bundle)
  // the counts stand right-aligned in one column, so that their nouns start on one line
  const digits = Math.max(...counts.map(({ count }) => String(count).length))
  return (
    <ul>
      {counts.map(({ count, noun }) => (
        <li key={noun} className="flex items-center gap-2 py-[3px] text-[13px]">
          <span
            className={cn(
              'w-3 shrink-0 text-center font-mono text-[13px] font-semibold',
              TONE_TEXT[SIGN_TONES['+']],
            )}
          >
            +
          </span>
          <span className="shrink-0 text-right tabular-nums" style={{ minWidth: `${digits}ch` }}>
            {count}
          </span>
          <span className="text-muted-foreground">{noun}</span>
        </li>
      ))}
    </ul>
  )
}
