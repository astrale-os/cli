/**
 * Live, at the Project and the Domain levels: one button, grey while off, green and breathing while
 * on. Off is Build, the code in the folder; on, the Studio reads what one instance runs, as its root
 * or as someone it is viewed as. Beside it in Live, the selector says which instance and as whom.
 *
 * Viewing an instance as anyone takes its root identity, so Live is offered only on an instance the
 * user holds root on, proven against the keys the instance publishes (`server/instances/root.ts`).
 * Every other instance is listed below, locked, with why. The first time, Live asks which instance;
 * the Project remembers it.
 */

import type { InstanceInfo } from '@shared/contracts/workspace'

import { Check, ChevronsUpDown, Lock, Radio, Server, ShieldCheck, UserRound } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useInstances } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import { useWorkspaceView } from '../workspace/selection'
import { PEOPLE, personOf } from './fixtures'
import { drifts } from './live'
import { useProjectView } from './store'
import { useLiveInstance, useProjectFacts } from './use-project'

export const LIVE_SHORTCUT = 'L'

/** Turns Live on or off from anywhere: the button asks which instance where it has none to use. */
const TOGGLE_LIVE = 'studio:toggle-live'
export const toggleLive = () => window.dispatchEvent(new Event(TOGGLE_LIVE))

/** Root, proven: what lets Live view an instance as anyone. */
const rooted = (instance: InstanceInfo | undefined) => instance?.root?.status === 'proven'

/** The Project's map: Live there also says whether the Draft differs from what is installed. */
export function ProjectLiveButton() {
  const on = useProjectView((state) => state.mode === 'live')
  const { domains } = useProjectFacts()
  const { installed } = useLiveInstance()
  return (
    <LiveButton
      differs={!on && installed.status === 'ready' && drifts(domains, installed.domains)}
    />
  )
}

export function LiveButton({ differs = false }: { differs?: boolean }) {
  const on = useProjectView((state) => state.mode === 'live')
  const goLive = useProjectView((state) => state.goLive)
  const { root, name, info } = useLiveInstance()
  const [choosing, setChoosing] = useState(false)
  // the instance the Project remembers was rooted when chosen: it lets Live in until a listing
  // says otherwise, and a listing that could not check it says nothing
  const ready = name !== undefined && (info?.root === undefined || rooted(info))

  useEffect(() => {
    const toggle = () => {
      const view = useProjectView.getState()
      if (view.mode === 'live') view.setMode('build')
      else if (ready) view.setMode('live')
      else setChoosing(true)
    }
    window.addEventListener(TOGGLE_LIVE, toggle)
    return () => window.removeEventListener(TOGGLE_LIVE, toggle)
  }, [ready])

  const tip = on
    ? `Live on ${name}`
    : !ready
      ? 'Live: what an instance runs'
      : differs
        ? `Live on ${name} · the Draft differs`
        : `Live on ${name}`
  return (
    <Popover open={choosing} onOpenChange={setChoosing}>
      <Tooltip>
        <PopoverAnchor asChild>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Live"
              aria-pressed={on}
              data-testid="live-button"
              data-live={on ? 'on' : 'off'}
              {...(on ? { 'data-live-pulse': '' } : {})}
              onClick={toggleLive}
              className={cn(
                'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background',
                on
                  ? 'bg-success text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <Radio className="h-4 w-4" aria-hidden />
              {differs && (
                <span
                  data-drift=""
                  role="img"
                  aria-label="The Draft differs from what is installed"
                  className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-warning ring-2 ring-card"
                />
              )}
            </button>
          </TooltipTrigger>
        </PopoverAnchor>
        <TooltipContent side="bottom">
          {tip}
          <span className="ml-1.5 text-muted-foreground">{LIVE_SHORTCUT}</span>
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        side="bottom"
        align="end"
        data-testid="instance-picker"
        className="w-72 p-1.5"
      >
        <MenuLabel>Live on</MenuLabel>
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

/** Beside Live while it is on: which instance, and whom it is viewed as. Both are chosen here. */
export function InstanceSelector() {
  const on = useProjectView((state) => state.mode === 'live')
  const goLive = useProjectView((state) => state.goLive)
  const viewAs = useProjectView((state) => state.viewAs)
  const viewer = personOf(useProjectView((state) => state.viewer))
  const select = useWorkspaceView((state) => state.select)
  const { root, name, info } = useLiveInstance()
  const [open, setOpen] = useState(false)
  if (!on || !name) return null
  const locked = info?.root !== undefined && !rooted(info)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="instance-selector"
          aria-label={`Live on ${name}${viewer ? `, viewed as ${viewer.name}` : ''}`}
          className={cn(
            'inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            open && 'bg-accent',
          )}
        >
          {locked ? (
            <Lock className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
          ) : (
            <Server className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
          )}
          <span className="max-w-40 truncate">{name}</span>
          {viewer && (
            <span
              data-viewing-as={viewer.id}
              className="inline-flex min-w-0 items-center gap-1 border-l border-border pl-1.5 font-normal"
            >
              <UserRound className="h-3.5 w-3.5 shrink-0 text-identity" aria-hidden />
              <span className="truncate">as {viewer.name}</span>
            </span>
          )}
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" data-testid="instance-menu" className="w-72 p-1.5">
        <MenuLabel>Instance</MenuLabel>
        <InstanceChoices
          current={name}
          onPick={(instance) => {
            setOpen(false)
            if (!root || instance.name === name) return
            goLive(root, instance.name)
            select(undefined)
          }}
        />
        <div className="-mx-1.5 my-1.5 h-px bg-border" />
        <MenuLabel>View as</MenuLabel>
        <div role="group" aria-label="View as" data-testid="view-as">
          <Choice
            current={!viewer}
            onPick={() => {
              setOpen(false)
              viewAs(undefined)
            }}
            icon={<ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />}
            label="You"
            trailing="Root"
            {...(info?.root?.status === 'proven' ? { title: info.root.identity } : {})}
            data-viewer="root"
          />
          {PEOPLE.map((person) => (
            <Choice
              key={person.id}
              current={viewer?.id === person.id}
              onPick={() => {
                setOpen(false)
                viewAs(person.id)
              }}
              icon={<UserRound className="h-3.5 w-3.5 shrink-0 text-identity" aria-hidden />}
              label={person.name}
              trailing={person.role}
              data-viewer={person.id}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <p className="px-2 pb-1 pt-1 text-[11.5px] font-medium text-muted-foreground">{children}</p>
  )
}

function Choice({
  current,
  onPick,
  icon,
  label,
  trailing,
  title,
  ...data
}: {
  current: boolean
  onPick: () => void
  icon: ReactNode
  label: string
  trailing?: ReactNode
  title?: string
} & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={current}
      title={title}
      onClick={onPick}
      {...data}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
    >
      {icon}
      <span className="min-w-0 truncate font-medium">{label}</span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground">
        {trailing}
        <Check className={cn('h-3.5 w-3.5 text-success', !current && 'invisible')} aria-hidden />
      </span>
    </button>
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

/** Why Live cannot view an instance, said where it is listed. */
function lockedBecause(instance: InstanceInfo): { why: string; fix?: string } {
  const root = instance.root
  if (root === undefined)
    return { why: 'Its root is not checked yet: the CLI did not list it in time.' }
  if (root.status === 'unproven') return { why: root.reason }
  return {
    why: 'You hold no root identity on it, and Live needs root to view it as anyone.',
    fix: `astrale instance root import ${instance.name}`,
  }
}

/** Every instance the CLI lists: those the user holds root on, then the others, locked. */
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
      <div className="space-y-2 px-2 py-1.5" role="status" aria-label="Listing the instances">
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
  const region = (instance: InstanceInfo) => (regions.size > 1 ? regionOf(instance.url) : undefined)
  const open = data.instances.filter(rooted)
  const locked = data.instances.filter((instance) => !rooted(instance))
  return (
    <div className="max-h-80 overflow-y-auto" role="group" aria-label="Instances">
      {open.length === 0 && (
        <p className="px-2 py-1.5 text-[12.5px] text-muted-foreground">
          No instance you hold root on.
        </p>
      )}
      {open.map((instance) => (
        <Choice
          key={instance.name}
          current={instance.name === current}
          onPick={() => onPick(instance)}
          icon={<Server className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          label={instance.name}
          trailing={region(instance)}
          data-instance={instance.name}
          data-root="proven"
        />
      ))}
      {locked.length > 0 && open.length > 0 && <div className="mx-2 my-1 h-px bg-border/70" />}
      {locked.map((instance) => {
        const { why, fix } = lockedBecause(instance)
        return (
          <Tooltip key={instance.name}>
            <TooltipTrigger asChild>
              <div
                role="menuitemradio"
                aria-checked={false}
                aria-disabled
                tabIndex={-1}
                data-instance={instance.name}
                data-root={instance.root?.status ?? 'unknown'}
                className="flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-muted-foreground/80"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{instance.name}</span>
                <span className="ml-auto shrink-0 text-[12px]">{region(instance)}</span>
              </div>
            </TooltipTrigger>
            <TooltipContent side="left" className="max-w-64" data-root-reason={instance.name}>
              {why}
              {fix && <span className="mt-1 block font-mono text-[11.5px] opacity-80">{fix}</span>}
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
