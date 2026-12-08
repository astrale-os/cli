/**
 * A Domain's tabs, in two groups. Structure, Behavior, Rules and Views read the code: they are
 * always there. Query, Access and Scenarios read data, behind a divider and Live's own dot: in
 * Build the Domain's datasets (Access and Scenarios; Query greyed and glyph-only), in Live the
 * instance's own (Query and Access; Scenarios, a dataset's, not shown).
 *
 * Each tab wears one sober hue (`--tab-*`, the colour of what it draws where there is one): a
 * tinted chip around its glyph, filled when the tab is read. The label carries no colour.
 *
 * On a narrow bar the labels give way to the chips, and at the narrowest the tabs fold into the
 * one in use, which lists them all (`fold.ts`).
 */

import {
  AppWindow,
  ChevronsUpDown,
  KeyRound,
  ListChecks,
  type LucideIcon,
  ShieldCheck,
  SquareFunction,
  TextSearch,
  Waypoints,
} from 'lucide-react'
import { type CSSProperties, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { DATA_TAB_NAMES, type DataTab, dataTabIn } from '../data/tabs'
import { LENS_NAMES, type LensId } from '../lenses/keys'
import {
  type Crowding,
  OTHER_TAB_PAD,
  OTHER_TAB_WORD,
  TAB_IN_USE_PAD,
  TAB_IN_USE_WORD,
  TAB_MENU,
  TAB_STRIP,
} from './fold'

export type DomainTab = LensId | DataTab

/** Why what reads the instance cannot, while Live is off. */
export const LIVE_CLOSED = 'Turn Live on to read the instance'

export interface DomainTabSpec {
  id: DomainTab
  label: string
  question: string
  shortcut: string
  icon: LucideIcon
  /** it reads data: a dataset's in Build, the instance's in Live */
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
export const DATA_TAB_SPECS: readonly DomainTabSpec[] = DATA_TAB_NAMES.map(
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
  'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md pl-1 pr-2.5 text-body font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default'
/** The tab read, raised out of the muted strip. */
const RAISED = 'bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.06)]'

const hue = (id: DomainTab) => ({ '--tab': `var(--tab-${id})` }) as CSSProperties

export function DomainTabs({
  active,
  live,
  liveUnavailable,
  crowding = 'spare',
  onPick,
}: {
  active: DomainTab
  /** Live is on */
  live: boolean
  /** what else the bar holds: the fuller, the sooner the tabs fold (`fold.ts`) */
  crowding?: Crowding
  /** why the data tabs cannot be read at all */
  liveUnavailable?: string | undefined
  onPick: (id: DomainTab) => void
}) {
  const tabs = dataTabsIn(live, liveUnavailable)
  return (
    <nav
      aria-label="Domain tabs"
      data-testid="lens-switch"
      data-live={live ? 'on' : 'off'}
      data-tour="lenses"
      className="flex shrink-0 items-center rounded-lg bg-muted p-0.5"
    >
      <div className={cn('flex items-center', TAB_STRIP[crowding])}>
        <div role="group" aria-label="Build" className="flex items-center gap-0.5">
          {BUILD_TABS.map((spec) => (
            <Tab
              key={spec.id}
              spec={spec}
              current={spec.id === active}
              crowding={crowding}
              onPick={onPick}
            />
          ))}
        </div>
        <span aria-hidden className="mx-1.5 h-4 w-px shrink-0 bg-border" />
        <div
          role="group"
          aria-label="Live"
          data-live-group={live ? 'on' : 'off'}
          className="flex items-center gap-0.5"
        >
          <LiveDot live={live} />
          {tabs.map(({ spec, closed }) => (
            <Tab
              key={spec.id}
              spec={spec}
              current={closed === undefined && spec.id === active}
              crowding={crowding}
              onPick={onPick}
              {...(closed === undefined ? {} : { closed })}
            />
          ))}
        </div>
      </div>
      <TabMenu
        active={active}
        live={live}
        tabs={tabs}
        onPick={onPick}
        className={TAB_MENU[crowding]}
      />
    </nav>
  )
}

/** The data tabs shown in Build or Live, each with why it cannot be read, if it cannot. */
function dataTabsIn(
  live: boolean,
  unavailable: string | undefined,
): { spec: DomainTabSpec; closed?: string }[] {
  return DATA_TAB_SPECS.flatMap((spec) => {
    const state = dataTabIn(spec.id as DataTab, live)
    if (state === 'hidden') return []
    const closed = unavailable ?? (state === 'closed' ? LIVE_CLOSED : undefined)
    return [closed === undefined ? { spec } : { spec, closed }]
  })
}

/** Live's own dot before its tabs: green while on, a ring while off. */
function LiveDot({ live, className }: { live: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'mr-1 h-1.5 w-1.5 shrink-0 rounded-full transition-colors',
        live ? 'bg-success' : 'border border-muted-foreground/45',
        className,
      )}
    />
  )
}

/** A tab's glyph in its hue: tinted at rest, filled when read, grey while it cannot be read. */
function Chip({ icon: Icon, current, off }: { icon: LucideIcon; current: boolean; off: boolean }) {
  return (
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
  )
}

/** A lens's glyph in its tab's hue, wherever a lens is named outside the bar. */
export function LensChip({ lens }: { lens: LensId }) {
  return (
    <span data-lens-chip={lens} style={hue(lens)} className="inline-flex shrink-0">
      <Chip icon={ICONS[lens]} current={false} off={false} />
    </span>
  )
}

/**
 * At the narrowest, the tabs folded into the one in use: its chip opens them all, the code's then
 * the data's, each with its digit. A data tab that cannot be read stays listed, greyed, with why.
 */
function TabMenu({
  active,
  live,
  tabs,
  onPick,
  className,
}: {
  active: DomainTab
  live: boolean
  tabs: readonly { spec: DomainTabSpec; closed?: string }[]
  onPick: (id: DomainTab) => void
  className: string
}) {
  const [open, setOpen] = useState(false)
  const current =
    tabs.find(({ spec, closed }) => closed === undefined && spec.id === active)?.spec ??
    BUILD_TABS.find((spec) => spec.id === active) ??
    BUILD_TABS[0]!
  const closed = tabs.find((tab) => tab.closed !== undefined)?.closed
  const pick = (id: DomainTab) => {
    setOpen(false)
    if (id !== current.id) onPick(id)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="tab-menu"
          aria-label={`${current.label}: switch tab`}
          title={`${current.label}: switch tab`}
          style={hue(current.id)}
          className={cn(TAB, RAISED, 'gap-1 pr-1.5', className)}
        >
          <Chip icon={current.icon} current off={false} />
          <ChevronsUpDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="center"
        role="menu"
        aria-label="Domain tabs"
        className="w-56 p-1"
      >
        {BUILD_TABS.map((spec) => (
          <MenuTab key={spec.id} spec={spec} current={spec.id === current.id} onPick={pick} />
        ))}
        <div aria-hidden className="-mx-1 my-1 h-px bg-border" />
        {closed !== undefined && (
          <p className="flex items-center gap-2 px-2 pb-1 pt-0.5 text-label text-muted-foreground">
            <LiveDot live={live} className="mr-0" />
            {closed}
          </p>
        )}
        {tabs.map(({ spec, closed: why }) => (
          <MenuTab
            key={spec.id}
            spec={spec}
            current={why === undefined && spec.id === current.id}
            onPick={pick}
            {...(why === undefined ? {} : { closed: why })}
          />
        ))}
      </PopoverContent>
    </Popover>
  )
}

function MenuTab({
  spec,
  current,
  closed,
  onPick,
}: {
  spec: DomainTabSpec
  current: boolean
  closed?: string
  onPick: (id: DomainTab) => void
}) {
  const off = closed !== undefined
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={current}
      disabled={off}
      {...(spec.live ? { 'data-menu-tab': spec.id } : { 'data-menu-lens': spec.id })}
      onClick={() => onPick(spec.id)}
      style={hue(spec.id)}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-body font-medium transition-colors focus-visible:bg-accent focus-visible:outline-none disabled:cursor-default',
        current
          ? 'text-foreground'
          : off
            ? 'text-muted-foreground/60'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      <Chip icon={spec.icon} current={current} off={off} />
      <span className="min-w-0 flex-1 truncate">{spec.label}</span>
      <span className="text-meta font-normal text-muted-foreground">{spec.shortcut}</span>
    </button>
  )
}

function Tab({
  spec,
  current,
  closed,
  crowding,
  onPick,
}: {
  spec: DomainTabSpec
  current: boolean
  /** why it cannot be read: disabled, its chip alone, its tooltip says why */
  closed?: string
  crowding: Crowding
  onPick: (id: DomainTab) => void
}) {
  const { id, label, question, shortcut, icon, live } = spec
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
            style={hue(id)}
            className={cn(
              TAB,
              current
                ? cn(RAISED, TAB_IN_USE_PAD[crowding])
                : off
                  ? 'pr-1 text-muted-foreground/60'
                  : cn(
                      'text-muted-foreground hover:bg-card/60 hover:text-foreground',
                      OTHER_TAB_PAD,
                    ),
            )}
          >
            <Chip icon={icon} current={current} off={off} />
            <span
              className={off ? 'sr-only' : current ? TAB_IN_USE_WORD[crowding] : OTHER_TAB_WORD}
            >
              {label}
            </span>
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
