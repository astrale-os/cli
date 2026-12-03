/**
 * Build | Live, at the Project level: Build is the code in the folder, Live what one instance
 * runs. Live is green while it is on, and wears a quiet dot in Build when the Draft differs from
 * what is installed. The first time, Live asks which instance; the Project remembers it, and the
 * selector beside the switch changes it.
 */

import type { InstanceInfo } from '@shared/contracts/workspace'

import { Check, ChevronsUpDown, Hammer, type LucideIcon, Radio, Server } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useInstances } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import { useWorkspaceView } from '../workspace/selection'
import { personOf } from './fixtures'
import { drifts } from './live'
import { type Mode, useProjectView } from './store'
import { useLiveInstance, useProjectFacts } from './use-project'

export const MODE_SHORTCUTS = { build: 'B', live: 'L' } as const

const SEGMENT =
  'relative inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold transition-[background-color,color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background'

const CURRENT: Record<Mode, string> = {
  build: 'bg-foreground/10 text-foreground',
  live: 'bg-success text-primary-foreground shadow-[0_1px_3px_color-mix(in_oklch,var(--success)_45%,transparent)]',
}

/** Asks for Live from anywhere: the switch opens its picker where the Project has no instance. */
const ASK_LIVE = 'studio:ask-live'
export const askForLive = () => window.dispatchEvent(new Event(ASK_LIVE))

export function ModeSwitch() {
  const mode = useProjectView((state) => state.mode)
  const setMode = useProjectView((state) => state.setMode)
  const goLive = useProjectView((state) => state.goLive)
  const { domains } = useProjectFacts()
  const { root, name, installed } = useLiveInstance()
  const [choosing, setChoosing] = useState(false)
  const differs = installed.status === 'ready' && drifts(domains, installed.domains)

  useEffect(() => {
    const ask = () => (name ? setMode('live') : setChoosing(true))
    window.addEventListener(ASK_LIVE, ask)
    return () => window.removeEventListener(ASK_LIVE, ask)
  }, [name, setMode])

  return (
    <Popover open={choosing} onOpenChange={setChoosing}>
      <PopoverAnchor asChild>
        <div
          role="group"
          aria-label="Mode"
          data-testid="mode-switch"
          data-mode={mode}
          className="flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-background p-[3px] shadow-xs"
        >
          <Segment
            mode="build"
            label="Build"
            icon={Hammer}
            current={mode === 'build'}
            onPick={() => setMode('build')}
            tip="The code in the Project"
          />
          <Segment
            mode="live"
            label="Live"
            icon={Radio}
            current={mode === 'live'}
            onPick={askForLive}
            tip={
              !name
                ? 'What an instance runs'
                : differs && mode === 'build'
                  ? `The Draft differs from what ${name} runs`
                  : `What ${name} runs`
            }
            dot={differs && mode === 'build'}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="end"
        data-testid="instance-picker"
        className="w-72 p-1.5"
      >
        <p className="px-2 pb-1.5 pt-1 text-[13px] font-semibold">Which instance?</p>
        <InstanceChoices
          current={name}
          onPick={(instance) => {
            setChoosing(false)
            if (root) goLive(root, instance.name)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

function Segment({
  mode,
  label,
  icon: Icon,
  current,
  onPick,
  tip,
  dot = false,
}: {
  mode: Mode
  label: string
  icon: LucideIcon
  current: boolean
  onPick: () => void
  tip: string
  dot?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-pressed={current}
          data-mode={mode}
          onClick={onPick}
          className={cn(
            SEGMENT,
            current ? CURRENT[mode] : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
        >
          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {label}
          {dot && (
            <span
              data-drift=""
              aria-label="The Draft differs from what is installed"
              role="img"
              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-warning"
            />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {tip}
        <span className="ml-1.5 text-muted-foreground">{MODE_SHORTCUTS[mode]}</span>
      </TooltipContent>
    </Tooltip>
  )
}

/** Beside the switch in Live: which instance, and whom it is viewed as when not yourself. */
export function InstanceSelector() {
  const goLive = useProjectView((state) => state.goLive)
  const viewer = personOf(useProjectView((state) => state.viewer))
  const select = useWorkspaceView((state) => state.select)
  const { root, name } = useLiveInstance()
  const [open, setOpen] = useState(false)
  if (!name) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="instance-selector"
          title="Switch instance"
          className={cn(
            'inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            open && 'bg-accent',
          )}
        >
          <Server className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
          <span className="max-w-40 truncate">{name}</span>
          {viewer && (
            <span className="truncate font-normal text-muted-foreground">as {viewer.name}</span>
          )}
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" role="menu" className="w-72 p-1.5">
        <InstanceChoices
          current={name}
          onPick={(instance) => {
            setOpen(false)
            if (!root || instance.name === name) return
            goLive(root, instance.name)
            select(undefined)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** `acme.eu.astrale.ai` → `eu`: what tells two instances apart besides their names. */
function regionOf(url: string): string | undefined {
  try {
    const parts = new URL(url).hostname.split('.')
    return parts.length > 3 ? parts[1] : undefined
  } catch {
    return undefined
  }
}

/** Every instance the CLI lists. */
function InstanceChoices({
  current,
  onPick,
}: {
  current: string | undefined
  onPick: (instance: InstanceInfo) => void
}) {
  const { data, isError, refetch } = useInstances()
  if (isError)
    return (
      <p className="px-2 py-1.5 text-[12.5px] text-muted-foreground">
        The CLI listed no instance.{' '}
        <button type="button" className="underline" onClick={() => void refetch()}>
          Try again
        </button>
      </p>
    )
  if (!data)
    return (
      <div className="space-y-2 px-2 py-1.5">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-4 w-36" />
      </div>
    )
  if (data.instances.length === 0)
    return (
      <p className="px-2 py-1.5 text-[12.5px] text-muted-foreground">
        No instance yet. Add one with <span className="font-mono">astrale instance</span>.
      </p>
    )
  // where an instance runs is said only where it tells two apart
  const regions = new Set(data.instances.map((instance) => regionOf(instance.url)))
  return (
    <div className="max-h-80 overflow-y-auto">
      {data.instances.map((instance) => (
        <button
          key={instance.name}
          type="button"
          role="menuitemradio"
          aria-checked={instance.name === current}
          data-instance={instance.name}
          onClick={() => onPick(instance)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
        >
          <Server className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 truncate font-medium">{instance.name}</span>
          <span className="min-w-0 truncate text-[12px] text-muted-foreground">
            {regions.size > 1 && regionOf(instance.url)}
          </span>
          {instance.name === current && (
            <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-success" />
          )}
        </button>
      ))}
    </div>
  )
}
