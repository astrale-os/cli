/**
 * Live, at the Project and the Domain levels: one button, `Live` and grey while off, `Connected`
 * with its icon green and breathing while on. Off is Build, the code in the folder; on, the Studio
 * reads what one instance runs, as its root or as whom View as chose. Beside it in Live, the
 * selector says which instance, and a chip whom it is viewed as, with the way back to root.
 *
 * Live reads as the instance's root, so it is offered only on an instance the user holds root on,
 * proven against the keys the instance publishes (`server/instances/root.ts`). Every other
 * instance is listed below, locked, with why. The first time, Live asks which instance; the
 * Project remembers it. View as (`../live/view-as.tsx`) chooses whom to view it as.
 */

import type { InstanceInfo } from '@shared/contracts/project'

import { IdentityAvatar } from '@astrale-os/ui/identity-finder'
import { ChevronsUpDown, Lock, Radio, Server, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import { MenuChoice } from '@/components/studio-kit'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useInstances } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import { INSTANCE_NAME, LIVE_PAD, LIVE_WORD } from '../bar/fold'
import { ViewAs } from '../live/view-as'
import { drifts } from './live'
import { useMapView } from './selection'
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

export function LiveButton({
  differs = false,
  fold = false,
}: {
  differs?: boolean
  /** beside the Domain tabs: on a narrow bar its word gives way to its icon */
  fold?: boolean
}) {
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
              aria-pressed={on}
              data-testid="live-button"
              data-live={on ? 'on' : 'off'}
              onClick={toggleLive}
              className={cn(
                'relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md pl-1.5 pr-2.5 text-body transition-colors duration-200 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background',
                on ? 'font-medium text-success' : 'text-muted-foreground hover:text-foreground',
                fold && LIVE_PAD[on ? 'on' : 'off'],
              )}
            >
              {/* on air: the icon green and breathing; off, grey like its word */}
              <span
                {...(on ? { 'data-live-pulse': '' } : {})}
                className={cn(
                  'grid h-5 w-5 shrink-0 place-items-center rounded-full transition-colors duration-200',
                  on && 'bg-success text-primary-foreground',
                )}
              >
                <Radio className={on ? 'h-3 w-3' : 'h-4 w-4'} aria-hidden />
              </span>
              <span className={cn(fold && LIVE_WORD[on ? 'on' : 'off'])}>
                {on ? 'Connected' : 'Live'}
              </span>
              {differs && (
                <span
                  data-drift=""
                  role="img"
                  aria-label="The Draft differs from what is installed"
                  className="absolute left-5 top-1 h-1.5 w-1.5 rounded-full bg-warning ring-2 ring-card"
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
export function InstanceSelector({
  fold = false,
  origin,
}: {
  /** beside the Domain tabs: on a narrow bar its name narrows, then gives way to its icon */
  fold?: boolean
  /** the open Domain's origin, at the Domain level: View as lists its Identities first */
  origin?: string
}) {
  const on = useProjectView((state) => state.mode === 'live')
  const goLive = useProjectView((state) => state.goLive)
  const select = useMapView((state) => state.select)
  const { root, name, info } = useLiveInstance()
  const [open, setOpen] = useState(false)
  if (!on || !name) return null
  const locked = info?.root !== undefined && !rooted(info)
  return (
    <>
      <ViewingAs instance={name} fold={fold} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="instance-selector"
            aria-label={`Live on ${name}`}
            className={cn(
              'inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-body font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              open && 'bg-accent',
            )}
          >
            {locked ? (
              <Lock className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
            ) : (
              <Server className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
            )}
            <span className={cn('max-w-40 truncate', fold && INSTANCE_NAME)}>{name}</span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="bottom"
          align="end"
          data-testid="instance-menu"
          className="w-80 p-1.5"
        >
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
          <ViewAs
            instance={name}
            {...(origin === undefined ? {} : { origin })}
            {...(info?.root?.status === 'proven' ? { root: info.root.identity } : {})}
            onDone={() => setOpen(false)}
          />
        </PopoverContent>
      </Popover>
    </>
  )
}

/** Whom Live views `instance` as, while it is not its root, and the way back to root. */
function ViewingAs({ instance, fold }: { instance: string; fold: boolean }) {
  const viewer = useProjectView((state) =>
    state.viewer?.instance === instance ? state.viewer : undefined,
  )
  const viewAs = useProjectView((state) => state.viewAs)
  if (!viewer) return null
  return (
    <span
      data-testid="viewing-as"
      data-viewer={viewer.id}
      title={`Viewing as ${viewer.name}`}
      className="mr-1 inline-flex h-7 min-w-0 shrink items-center gap-1.5 rounded-full border border-identity/25 bg-identity/10 pl-1 pr-0.5 text-label font-medium text-identity"
    >
      <IdentityAvatar
        name={viewer.name}
        className={cn(
          'grid h-5 w-5 shrink-0 place-items-center overflow-hidden bg-identity/15 text-meta font-semibold',
          viewer.round ? 'rounded-full' : 'rounded',
        )}
      />
      <span className={cn('max-w-40 truncate', fold && INSTANCE_NAME)}>
        Viewing as {viewer.name}
      </span>
      <button
        type="button"
        aria-label="View as root"
        title="View as root"
        data-testid="viewing-as-clear"
        onClick={() => viewAs(undefined)}
        className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-identity/80 transition-colors hover:bg-identity/15 hover:text-identity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </span>
  )
}

function MenuLabel({ children }: { children: ReactNode }) {
  return <p className="px-2 pb-1 pt-1 text-label font-medium text-muted-foreground">{children}</p>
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
      <p className="px-2 py-1.5 text-body text-muted-foreground">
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
  // a listing that failed says so, and is asked again: what it left out is not known to be absent
  const unlisted = data.unlisted !== undefined && (
    <p
      className="px-2 py-1.5 text-body text-muted-foreground"
      title={data.unlisted}
      data-instances-unlisted=""
    >
      Couldn’t list the instances.{' '}
      <button type="button" className="underline" onClick={() => void refetch()}>
        Try again
      </button>
    </p>
  )
  if (data.instances.length === 0)
    return (
      unlisted || (
        <p className="px-2 py-1.5 text-body text-muted-foreground">
          No instance yet. Add one with <span className="font-mono">astrale instance</span>.
        </p>
      )
    )
  // where an instance runs is said only where it tells two apart
  const regions = new Set(data.instances.map((instance) => regionOf(instance.url)))
  const region = (instance: InstanceInfo) => (regions.size > 1 ? regionOf(instance.url) : undefined)
  const open = data.instances.filter(rooted)
  const locked = data.instances.filter((instance) => !rooted(instance))
  return (
    <div className="max-h-80 overflow-y-auto" role="group" aria-label="Instances">
      {unlisted}
      {open.length === 0 &&
        !unlisted &&
        // none is said rooted only where every root was checked; else it is asked again
        (locked.every((instance) => instance.root?.status === 'none') ? (
          <p className="px-2 py-1.5 text-body text-muted-foreground" data-instances-rootless="">
            You hold root on none of them.
          </p>
        ) : (
          <p className="px-2 py-1.5 text-body text-muted-foreground" data-instances-unchecked="">
            Root not checked on every instance yet.{' '}
            <button type="button" className="underline" onClick={() => void refetch()}>
              Check again
            </button>
          </p>
        ))}
      {open.map((instance) => (
        <MenuChoice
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
                className="flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-body text-muted-foreground/80"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{instance.name}</span>
                <span className="ml-auto shrink-0 text-label">{region(instance)}</span>
              </div>
            </TooltipTrigger>
            <TooltipContent side="left" className="max-w-64" data-root-reason={instance.name}>
              {why}
              {fix && <span className="mt-1 block font-mono text-label opacity-80">{fix}</span>}
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
