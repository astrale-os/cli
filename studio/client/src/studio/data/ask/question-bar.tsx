/**
 * The bar over a dataset's map, the same under Access and Scenarios: which dataset is read, at
 * what size, and the question the tab answers.
 */

import type { ReactNode } from 'react'

import { FlaskConical, LayoutGrid, type Ruler } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { countFigure } from '../../canvas/metrics'
import { DATA_ACCENT, DATA_GLYPH } from '../accent'
import { FACTORS } from './scale'

/** A plural as a count reads it: `Tickets`, `Identities`, `Classes`. */
function plural(name: string, count: number): string {
  if (count === 1) return name
  if (/[^aeiou]y$/.test(name)) return `${name.slice(0, -1)}ies`
  if (/(s|x|ch|sh)$/.test(name)) return `${name}es`
  return `${name}s`
}

function Scale({ factor, onFactor }: Pick<DataBarProps, 'factor' | 'onFactor'>) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        role="group"
        aria-label="Size the dataset is read at"
        className="inline-flex h-6 items-center rounded-md bg-muted p-0.5"
      >
        {FACTORS.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={each === factor}
            data-ask-factor={each}
            title={
              each === 1 ? 'The dataset as written' : `The dataset laid down ${each} times (faked)`
            }
            onClick={() => onFactor(each)}
            className={cn(
              'h-5 whitespace-nowrap rounded px-1.5 text-[11.5px] tabular-nums transition-colors',
              each === factor
                ? 'bg-card font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.06)]'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            ×{each}
          </button>
        ))}
      </span>
      {factor > 1 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex h-5 items-center gap-1 rounded-full border border-dashed border-warning/60 px-1.5 text-[10.5px] text-warning">
              <FlaskConical aria-hidden className="h-3 w-3" />
              faked
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-72">
            The dataset as written, laid down {factor} times with its identities shared: a stand-in
            for a dataset drawn from a Shape, to read the level at size.
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  )
}

/** What every tab says over a dataset's map: which dataset, at what size, and who reads it. */
export interface DataBarProps {
  datasetName: string
  nodes: number
  edges: number
  factor: number
  onFactor: (factor: number) => void
  onDatasets: () => void
  /** what stands at the right of the first line: who asks */
  aside?: ReactNode
  /** the tab's own line: the question it answers */
  children: ReactNode
}

/**
 * The bar over a dataset's map: the dataset and its size on one line, the question the tab
 * answers on the next. The same under every tab, so a reader always knows what is read, at
 * what size and as whom.
 */
export function DataBar(props: DataBarProps) {
  return (
    <div data-testid="question-bar" className="shrink-0 space-y-2 border-b bg-card/50 px-3 py-2">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          data-testid="dataset-label"
          onClick={props.onDatasets}
          title="Every dataset of this Domain"
          className={cn(
            'inline-flex h-7 min-w-28 max-w-64 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] font-medium transition-colors hover:bg-primary/10 [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0',
            DATA_ACCENT,
          )}
        >
          <DATA_GLYPH aria-hidden />
          <span className="truncate">{props.datasetName}</span>
          <LayoutGrid aria-hidden className="text-muted-foreground" />
        </button>
        {/* the first to give way on a narrow map: the panel and the measure say it too */}
        <span className="min-w-0 shrink-[4] truncate text-[12px] tabular-nums text-muted-foreground">
          {countFigure(props.nodes)} {plural('Node', props.nodes)} · {countFigure(props.edges)}{' '}
          {plural('Edge', props.edges)}
        </span>
        <Scale factor={props.factor} onFactor={props.onFactor} />
        <span className="ml-auto" />
        {props.aside}
      </div>
      {props.children}
    </div>
  )
}

/** A tab's line of the bar: its glyph in the Data accent, what it reads, then what it found. */
export function BarLine({
  glyph: Glyph,
  title,
  children,
}: {
  glyph: typeof Ruler
  title: string
  children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
      <Glyph aria-hidden className={cn('h-3.5 w-3.5 shrink-0', DATA_ACCENT)} />
      <span data-ask-title className="shrink-0 text-[13px] font-semibold">
        {title}
      </span>
      <span className="min-w-0 truncate text-muted-foreground">{children}</span>
    </div>
  )
}
