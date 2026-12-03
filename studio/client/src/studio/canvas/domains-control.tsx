/**
 * Which Domains a Structure canvas draws, and how: the open Domain always, each other one hidden,
 * reached (the Classes the open Domain's relationships accept, in its frame) or whole (an area of
 * its own). A Domain whose Schema the Studio cannot read is never offered whole: its reached
 * Classes are all that is known of it here.
 *
 * Reached is how a Domain is drawn when the reader has said nothing, and it wears no mark: a row
 * is the Domain's icon and name, and only a Domain drawn otherwise carries the mark of how. Each
 * other way is one click away, a toggle of its own; the Domains the open one reaches come first,
 * the others fold behind their count, and one click resets every choice.
 */

import type { DomainShare } from '@shared/contracts/workspace'

import { ChevronDown, Eye, EyeOff, Globe, Loader2, Maximize2, RotateCcw } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { CanvasToolbar } from '../../schema-studio/canvas-toolbar'
import { DomainIcon, useDomainIcon } from '../domain-icon'

export type DrawnAs = DomainShare | 'reached'

/** How a Domain is drawn when the reader has said nothing. */
export const DRAWN_BY_DEFAULT: DrawnAs = 'reached'

/** One other Domain the canvas can draw, and how it draws it now. */
export interface DomainChoice {
  origin: string
  label: string
  /** its Domain id, where the Studio holds its Schema: its icon is read from it */
  domainId?: string
  /** a Domain of the Workspace, or one outside it the open Domain depends on */
  place: 'workspace' | 'outside'
  /** whether the open Domain's Classes reach it: drawn by default, listed first */
  reaches: boolean
  drawn: DrawnAs
  /** why it cannot be drawn whole, when it cannot */
  noWhole?: string
  /** drawn whole while its Schema is still being read */
  reading?: boolean
  /** what the reader should know of how it is drawn: why it is not drawn as asked */
  note?: string
}

/** The ways other than the default, each a toggle on the row: pressed, the Domain is drawn so. */
const WAYS = {
  hidden: {
    label: (domain: string) => `Hide ${domain}`,
    hint: 'Hide it: each relationship that reaches it ends on one card for the Domain',
  },
  whole: {
    label: (domain: string) => `Draw ${domain} whole`,
    hint: 'Draw it whole: every Class it declares, in an area of its own',
  },
} as const

export function DomainsControl({
  home,
  choices,
  onChoose,
}: {
  home: { label: string; origin?: string; domainId?: string }
  choices: readonly DomainChoice[]
  onChoose: (origin: string, drawn: DrawnAs) => void
}) {
  const [open, setOpen] = useState(false)
  const changed = choices.filter((choice) => choice.drawn !== DRAWN_BY_DEFAULT)
  const inside = choices.filter((choice) => choice.place === 'workspace')
  const outside = choices.filter((choice) => choice.place === 'outside')
  const homeIcon = useDomainIcon(home.domainId)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <CanvasToolbar>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={
              changed.length > 0
                ? `Domains, ${changed.length} drawn otherwise than reached`
                : 'Domains'
            }
            data-testid="domains-control"
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5',
              open || changed.length > 0
                ? 'bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <Globe />
            Domains
            {changed.length > 0 && (
              <span
                className="grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10.5px] tabular-nums leading-none text-primary-foreground"
                data-domains-changed={changed.length}
              >
                {changed.length}
              </span>
            )}
          </button>
        </PopoverTrigger>
      </CanvasToolbar>
      <PopoverContent
        side="bottom"
        align="start"
        className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[296px] overflow-y-auto p-0"
        data-testid="domains-popover"
      >
        <div className="space-y-1.5 border-b px-3 pb-2.5 pt-2.5">
          <div className="flex h-6 items-center justify-between gap-2">
            <p className="text-[13px] font-semibold">Domains on this canvas</p>
            {changed.length > 0 && (
              <button
                type="button"
                data-domains-reset=""
                onClick={() => {
                  for (const choice of changed) onChoose(choice.origin, DRAWN_BY_DEFAULT)
                }}
                className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 [&_svg]:size-3.5"
              >
                <RotateCcw aria-hidden />
                Reset
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 text-[12.5px]" data-domain-home="">
            <DomainIcon
              {...(homeIcon ? { svg: homeIcon } : {})}
              {...(home.origin ? { origin: home.origin } : {})}
              className="size-4"
            />
            <span className="min-w-0 truncate font-medium" title={home.origin}>
              {home.label}
            </span>
            <span className="ml-auto text-[11.5px] text-muted-foreground">open</span>
          </div>
        </div>
        {choices.length === 0 ? (
          <p className="px-3 py-2.5 text-[12px] text-muted-foreground">
            {home.label} depends on no other Domain, and the Project holds no other.
          </p>
        ) : (
          <div className="space-y-2 px-3 pb-2.5 pt-2">
            <ChoiceList title="In the Project" choices={inside} onChoose={onChoose} />
            <ChoiceList title="Outside the Project" choices={outside} onChoose={onChoose} />
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** Whether a Domain is listed at rest: the open Domain reaches it, or it is drawn otherwise. */
const listed = (choice: DomainChoice) =>
  choice.reaches || choice.drawn !== DRAWN_BY_DEFAULT || choice.note !== undefined

/**
 * A group of Domains: those the open one reaches first, then the others behind their count. A row
 * listed once stays while the popover is open, so a choice never moves a row from under the
 * pointer.
 */
function ChoiceList({
  title,
  choices,
  onChoose,
}: {
  title: string
  choices: readonly DomainChoice[]
  onChoose: (origin: string, drawn: DrawnAs) => void
}) {
  const [unfolded, setUnfolded] = useState(false)
  const [kept] = useState(() => new Set(choices.filter(listed).map((choice) => choice.origin)))
  const id = useId()
  if (choices.length === 0) return null
  const ordered = [
    ...choices.filter((choice) => choice.reaches),
    ...choices.filter((choice) => !choice.reaches),
  ]
  const shown = unfolded
    ? ordered
    : ordered.filter((choice) => kept.has(choice.origin) || listed(choice))
  const folded = ordered.length - shown.length
  return (
    <section aria-label={title}>
      <h3 className="pb-0.5 text-[11.5px] text-muted-foreground">{title}</h3>
      <ul id={id}>
        {shown.map((choice) => (
          <ChoiceRow key={choice.origin} choice={choice} onChoose={onChoose} />
        ))}
      </ul>
      {(folded > 0 || unfolded) && ordered.some((choice) => !listed(choice)) && (
        <button
          type="button"
          aria-expanded={unfolded}
          aria-controls={id}
          data-domains-fold={unfolded ? 'open' : folded}
          onClick={() => setUnfolded((value) => !value)}
          className="-mx-1.5 flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {unfolded ? 'Fewer' : `${folded} more`}
          <ChevronDown
            aria-hidden
            className={cn('size-3.5 transition-transform', unfolded && 'rotate-180')}
          />
        </button>
      )}
    </section>
  )
}

/** A Domain on one line: its icon and name; its toggles under the pointer, a pressed one always. */
function ChoiceRow({
  choice,
  onChoose,
}: {
  choice: DomainChoice
  onChoose: (origin: string, drawn: DrawnAs) => void
}) {
  const icon = useDomainIcon(choice.domainId)
  const toggle = (way: keyof typeof WAYS) =>
    onChoose(choice.origin, choice.drawn === way ? DRAWN_BY_DEFAULT : way)
  return (
    <li data-domain-row={choice.origin} data-drawn-as={choice.drawn} className="group/domain">
      <div className="-mx-1.5 flex h-7 items-center gap-2 rounded-md px-1.5 transition-colors hover:bg-accent/50">
        <DomainIcon
          {...(icon ? { svg: icon } : {})}
          origin={choice.origin}
          className={cn('size-4', choice.drawn === 'hidden' && 'opacity-50')}
        />
        <span
          title={choice.origin}
          className={cn(
            'min-w-0 flex-1 truncate text-[12.5px] font-medium',
            choice.drawn === 'hidden' && 'font-normal text-muted-foreground',
          )}
        >
          {choice.label}
        </span>
        {choice.reading && (
          <Loader2
            role="img"
            aria-label="Reading its Schema"
            className="size-3.5 shrink-0 animate-spin text-muted-foreground"
          />
        )}
        <Toggle
          choice={choice}
          way="hidden"
          onPress={() => toggle('hidden')}
          glyph={choice.drawn === 'hidden' ? <EyeOff /> : <Eye />}
        />
        <Toggle
          choice={choice}
          way="whole"
          onPress={() => toggle('whole')}
          glyph={<Maximize2 />}
          {...(choice.noWhole === undefined ? {} : { refused: choice.noWhole })}
        />
      </div>
      {choice.note && (
        <p className="pb-1 pl-6 text-[11px] leading-snug text-muted-foreground">{choice.note}</p>
      )}
    </li>
  )
}

/**
 * One way a Domain may be drawn, as a toggle: pressed, it is drawn so and the toggle is its mark;
 * pressed again, it is reached. Shown under the pointer, on focus and on touch; a refused one
 * says why instead.
 */
function Toggle({
  choice,
  way,
  glyph,
  refused,
  onPress,
}: {
  choice: DomainChoice
  way: keyof typeof WAYS
  glyph: ReactNode
  refused?: string
  onPress: () => void
}) {
  const pressed = choice.drawn === way
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-pressed={pressed}
          aria-label={WAYS[way].label(choice.label)}
          aria-disabled={refused === undefined ? undefined : true}
          data-domain-choice={choice.origin}
          data-drawn={way}
          onClick={() => {
            if (refused === undefined) onPress()
          }}
          className={cn(
            'inline-grid size-6 shrink-0 place-items-center rounded-md transition focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 [&_svg]:size-3.5',
            pressed
              ? 'bg-primary/10 text-primary'
              : 'text-muted-foreground opacity-0 group-focus-within/domain:opacity-100 group-hover/domain:opacity-100 [@media(hover:none)]:opacity-100',
            refused === undefined
              ? !pressed && 'hover:bg-accent hover:text-foreground'
              : 'cursor-not-allowed text-muted-foreground/40',
          )}
        >
          {glyph}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-[240px] leading-snug">
        {refused ?? WAYS[way].hint}
      </TooltipContent>
    </Tooltip>
  )
}
