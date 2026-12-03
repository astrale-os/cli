/**
 * A Domain's tabs, in two groups. Structure, Behavior, Rules and Views read the code: they are
 * always there. Query, Access and Scenarios read data, which Live gives: greyed and glyph-only while
 * Live is off, named once it is on, behind a divider and Live's own dot.
 *
 * Each tab wears one sober hue (`--tab-*`, the colour of what it draws where there is one): a
 * tinted chip around its glyph, filled when the tab is read. The label carries no colour.
 */

import type { CSSProperties } from 'react'

import {
  AppWindow,
  KeyRound,
  ListChecks,
  type LucideIcon,
  ShieldCheck,
  SquareFunction,
  TextSearch,
  Waypoints,
} from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { DATA_TAB_NAMES, type DataTab } from '../data/tabs'
import { LENS_NAMES, type LensId } from '../lenses/keys'

export type DomainTab = LensId | DataTab

/** Why what reads data cannot, while Live is off. */
export const LIVE_CLOSED = 'Turn Live on to read data'

export interface DomainTabSpec {
  id: DomainTab
  label: string
  question: string
  shortcut: string
  icon: LucideIcon
  /** it reads data, which only Live gives */
  live: boolean
}

const ICONS: Record<DomainTab, LucideIcon> = {
  structure: Waypoints,
  behavior: SquareFunction,
  rules: ShieldCheck,
  views: AppWindow,
  query: TextSearch,
  access: KeyRound,
  scenarios: ListChecks,
}

export const BUILD_TABS: readonly DomainTabSpec[] = LENS_NAMES.filter((lens) => lens.available).map(
  ({ id, label, question, shortcut }) => ({
    id,
    label,
    question,
    shortcut,
    icon: ICONS[id],
    live: false,
  }),
)

/** Numbered after the Build tabs: one row of digits for one row of tabs. */
export const LIVE_TABS: readonly DomainTabSpec[] = DATA_TAB_NAMES.map(
  ({ id, label, question }, index) => ({
    id,
    label,
    question,
    shortcut: String(BUILD_TABS.length + index + 1),
    icon: ICONS[id],
    live: true,
  }),
)

const TAB =
  'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md pl-1 pr-2.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default'

/** Below this width a tab other than the current one shows its chip alone; its name stays its accessible name. */
const LABEL_NARROW = 'max-[1400px]:sr-only'

export function DomainTabs({
  active,
  live,
  liveUnavailable,
  onPick,
}: {
  active: DomainTab
  /** Live is on */
  live: boolean
  /** why the Live tabs cannot be read even in Live */
  liveUnavailable?: string | undefined
  onPick: (id: DomainTab) => void
}) {
  const closed = !live ? LIVE_CLOSED : liveUnavailable
  return (
    <nav
      aria-label="Domain tabs"
      data-testid="lens-switch"
      data-live={live ? 'on' : 'off'}
      data-tour="lenses"
      className="flex shrink-0 items-center rounded-lg bg-muted p-0.5"
    >
      <div role="group" aria-label="Build" className="flex items-center gap-0.5">
        {BUILD_TABS.map((spec) => (
          <Tab key={spec.id} spec={spec} current={spec.id === active} onPick={onPick} />
        ))}
      </div>
      <span aria-hidden className="mx-1.5 h-4 w-px shrink-0 bg-border" />
      <div
        role="group"
        aria-label="Live"
        data-live-group={live ? 'on' : 'off'}
        className="flex items-center gap-0.5"
      >
        <span
          aria-hidden
          className={cn(
            'mr-1 h-1.5 w-1.5 shrink-0 rounded-full transition-colors',
            live ? 'bg-success' : 'border border-muted-foreground/45',
          )}
        />
        {LIVE_TABS.map((spec) => (
          <Tab
            key={spec.id}
            spec={spec}
            current={live && spec.id === active}
            onPick={onPick}
            {...(closed === undefined ? {} : { closed })}
          />
        ))}
      </div>
    </nav>
  )
}

function Tab({
  spec,
  current,
  closed,
  onPick,
}: {
  spec: DomainTabSpec
  current: boolean
  /** why it cannot be read: disabled, its chip alone, its tooltip says why */
  closed?: string
  onPick: (id: DomainTab) => void
}) {
  const { id, label, question, shortcut, icon: Icon, live } = spec
  const off = closed !== undefined
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* a disabled button gets no pointer events: the tooltip hangs off a wrapper */}
        <span className="inline-flex">
          <button
            type="button"
            aria-pressed={current}
            aria-label={label}
            disabled={off}
            {...(live ? { 'data-tab': id } : { 'data-lens': id })}
            onClick={() => onPick(id)}
            style={{ '--tab': `var(--tab-${id})` } as CSSProperties}
            className={cn(
              TAB,
              current
                ? 'bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.06)]'
                : off
                  ? 'pr-1 text-muted-foreground/60'
                  : 'text-muted-foreground hover:bg-card/60 hover:text-foreground max-[1400px]:pr-1',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] transition-colors',
                current
                  ? 'bg-[var(--tab)] text-card'
                  : off
                    ? 'text-muted-foreground/55'
                    : 'bg-[color-mix(in_oklch,var(--tab)_14%,transparent)] text-[var(--tab)]',
              )}
            >
              <Icon className="h-3.5 w-3.5" />
            </span>
            <span className={cn(off ? 'sr-only' : !current && LABEL_NARROW)}>{label}</span>
          </button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-72">
        {off ? (
          <span data-tab-closed={id}>
            <span className="font-medium">{label}</span> · {closed}
          </span>
        ) : (
          <>
            {question}
            <span className="ml-1.5 text-muted-foreground">{shortcut}</span>
          </>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
