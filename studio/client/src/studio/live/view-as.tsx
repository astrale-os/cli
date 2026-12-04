/**
 * View as: whom Live is to view an instance as. The choice is kept, not applied yet: every read
 * stays the root's, as the menu says above it. At rest it lists only the user, as root, and whom
 * it was chosen as; typing searches the instance's Identities, every kind of them (people, groups,
 * Roles, service accounts…), with the identity finder of `@astrale-os/ui`, styled as the Shell's
 * identity browser and read as the instance's root (`./sources.ts`).
 */

import {
  IdentityAvatar,
  IdentityFinder,
  type IdentityFinderController,
  type IdentityFinderSource,
  IdentityFinderInput,
  IdentityFinderList,
  IdentityFinderOption,
  type IdentityKind,
  type IdentityRow,
  useIdentityFinder,
} from '@astrale-os/ui/identity-finder'
import { Check, ChevronLeft, ChevronRight, Search, ShieldCheck, UsersRound, X } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useMemo, useRef } from 'react'

import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import { useProjectView, type Viewer } from '../project/store'
import { liveSourcesOf } from './sources'

/**
 * The instance's Identities, but none listed before anything is typed: an instance holds too many
 * to list, and at rest the selector shows only the user and whom it views as.
 */
function searched(source: IdentityFinderSource): IdentityFinderSource {
  return {
    ...source,
    identities: (search) =>
      search.text === '' && search.within === undefined
        ? Promise.resolve({ identities: [] })
        : source.identities(search),
  }
}

export function ViewAs({
  instance,
  root,
  onDone,
}: {
  instance: string
  /** the root identity's local label, named on hover */
  root?: string
  onDone: () => void
}) {
  const viewer = useProjectView((state) => state.viewer)
  const viewAs = useProjectView((state) => state.viewAs)
  const source = useMemo(() => searched(liveSourcesOf(instance).identities), [instance])
  const finder = useRef<IdentityFinderController | null>(null)
  return (
    <IdentityFinder
      key={instance}
      source={source}
      maximum={1}
      sectionSize={3}
      searchDelay={180}
      onConfirm={([choice]) => {
        if (choice) {
          const controller = finder.current
          viewAs({
            id: choice.id,
            name: choice.name,
            class: choice.class,
            // the first kind is the people's: a round picture, as the identity browser draws it
            round: controller?.kinds.list[0]?.key === choice.class,
          })
        }
        onDone()
      }}
      onCancel={onDone}
      role="group"
      aria-label="View as"
      data-testid="view-as"
    >
      <Keep into={finder} />
      <SearchField />
      <Body
        viewer={viewer}
        root={root}
        asRoot={() => {
          viewAs(undefined)
          onDone()
        }}
      />
    </IdentityFinder>
  )
}

/** Keeps the finder's controller, for what a choice does not carry: its kind. */
function Keep({ into }: { into: RefObject<IdentityFinderController | null> }) {
  const finder = useIdentityFinder()
  useEffect(() => {
    into.current = finder
  })
  return null
}

function SearchField() {
  const finder = useIdentityFinder()
  return (
    <label className="mx-0.5 mb-1 flex h-8 items-center gap-2 rounded-md border border-input bg-background px-2 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30 dark:bg-input/30">
      <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <IdentityFinderInput
        aria-label="Search people, groups and Roles"
        placeholder="Search people, groups, Roles…"
        data-testid="view-as-search"
        className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
      />
      {finder.searching && finder.text !== '' ? (
        <span
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground"
        />
      ) : finder.text !== '' ? (
        <button
          type="button"
          aria-label="Clear the search"
          className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => finder.setText('')}
        >
          <X className="h-3 w-3" aria-hidden />
        </button>
      ) : null}
    </label>
  )
}

function Body({
  viewer,
  root,
  asRoot,
}: {
  viewer: Viewer | undefined
  root?: string
  asRoot: () => void
}) {
  const finder = useIdentityFinder()
  const resting = finder.text.trim() === '' && finder.path.length === 0 && !finder.kind
  if (resting)
    return (
      <div role="group" aria-label="Viewed as">
        <Resting
          current={!viewer}
          onPick={asRoot}
          icon={<ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />}
          label="You"
          trailing="Root"
          {...(root ? { title: root } : {})}
          data-viewer="root"
        />
        {viewer && (
          <Resting
            current
            onPick={() => finder.cancel()}
            icon={
              <IdentityAvatar
                name={viewer.name}
                className={cn(
                  'grid h-5 w-5 shrink-0 place-items-center overflow-hidden bg-identity/15 text-[9.5px] font-semibold text-identity',
                  viewer.round ? 'rounded-full' : 'rounded',
                )}
              />
            }
            label={viewer.name}
            data-viewer={viewer.id}
          />
        )}
      </div>
    )
  return (
    <div className="flex min-h-0 flex-col">
      <Opened />
      <Results />
    </div>
  )
}

function Resting({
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

/** Where the search stands once a kind or a group is opened, and the way back. */
function Opened() {
  const finder = useIdentityFinder()
  const last = finder.path[finder.path.length - 1]
  if (!last && !finder.kind) return null
  return (
    <div className="flex min-w-0 items-center gap-1 px-1 pb-1 text-[12px] text-muted-foreground">
      <button
        type="button"
        aria-label="Back"
        className="grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-accent hover:text-foreground"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() =>
          finder.path.length > 0 ? finder.goTo(finder.path.length - 1) : finder.setKind(undefined)
        }
      >
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span className="truncate font-medium text-foreground">
        {last ? (last.name ?? 'No name') : finder.kind?.name}
      </span>
    </div>
  )
}

const ROW =
  'group/row flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-md px-2 py-1 text-[13px] data-[active]:bg-accent data-[disabled]:opacity-55'

function Results() {
  const finder = useIdentityFinder()
  const rowByKey = new Map(finder.rows.map((row) => [row.key, row]))
  let options: ReactNode[] = []
  let status: ReactNode = null
  if (finder.kinds.status === 'error') {
    status = <Failure>Couldn’t read who is on this instance</Failure>
  } else if (finder.kinds.status === 'loading' && finder.kinds.list.length === 0) {
    status = <Rows count={3} />
  } else if (finder.view === 'list' && finder.list) {
    const { list } = finder
    if (list.status === 'error') status = <Failure>Couldn’t read these</Failure>
    else if (list.status === 'loading' && list.identities.length === 0) status = <Rows count={4} />
    else if (list.identities.length === 0) status = <Empty />
    else {
      options = finder.rows.map((row) => <Row key={row.key} row={row} />)
      if (list.more && !list.moreFailed) options.push(<EndOfList key="end" />)
      if (list.moreFailed) status = <Failure>Couldn’t read more</Failure>
    }
  } else {
    const shown = finder.sections.filter(
      (section) => section.status === 'loading' || section.identities.length > 0,
    )
    if (shown.length === 0 && finder.sections.every((section) => section.status !== 'loading'))
      status = <Empty />
    options = shown.map((section) => (
      <div key={section.kind.key} role="group" aria-label={section.kind.name} className="pb-1">
        <Heading kind={section.kind} />
        {section.status === 'loading' && section.identities.length === 0 ? (
          <Rows count={1} />
        ) : (
          <>
            {section.identities.flatMap((identity) => {
              const row = rowByKey.get(identity.id)
              return row ? [<Row key={row.key} row={row} />] : []
            })}
            {section.more && (
              <Row
                row={
                  rowByKey.get(`kind:${section.kind.key}`) ?? {
                    type: 'kind',
                    key: `kind:${section.kind.key}`,
                    kind: section.kind,
                  }
                }
              />
            )}
          </>
        )}
      </div>
    ))
  }
  return (
    <>
      <IdentityFinderList
        aria-label="Identities"
        data-testid="view-as-results"
        className={cn('max-h-80 overflow-y-auto outline-none', options.length === 0 && 'hidden')}
      >
        {options}
      </IdentityFinderList>
      {status}
    </>
  )
}

function Heading({ kind }: { kind: IdentityKind }) {
  return (
    <div
      aria-hidden
      className="sticky top-0 z-[1] bg-popover px-2 pb-0.5 pt-1.5 text-[11.5px] font-medium text-muted-foreground"
    >
      {kind.name}
    </div>
  )
}

function Row({ row }: { row: IdentityRow }) {
  const finder = useIdentityFinder()
  if (row.type === 'kind')
    return (
      <IdentityFinderOption
        row={row}
        className={cn(ROW, 'min-h-7 text-[12px] text-muted-foreground')}
      >
        <span className="grid h-6 w-6 shrink-0 place-items-center">
          <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </span>
        <span className="flex-1 truncate">All {row.kind.name}</span>
      </IdentityFinderOption>
    )
  const { identity } = row
  const round = row.kind === undefined || finder.kinds.list[0]?.key === row.kind.key
  return (
    <IdentityFinderOption
      row={row}
      className={ROW}
      title={row.unavailable}
      data-identity={identity.id}
    >
      {round ? (
        <IdentityAvatar
          {...(identity.name === undefined ? {} : { name: identity.name })}
          className="grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-[10px] font-medium text-muted-foreground"
        />
      ) : (
        <span
          aria-hidden
          className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
        >
          <UsersRound className="h-3.5 w-3.5" />
        </span>
      )}
      <span className="grid min-w-0 flex-1">
        <span
          className={cn('truncate', identity.name === undefined && 'italic text-muted-foreground')}
        >
          {identity.name === undefined ? 'No name' : <Match text={identity.name} />}
        </span>
        {identity.detail && (
          <span className="truncate text-[11.5px] text-muted-foreground">
            <Match text={identity.detail} />
          </span>
        )}
      </span>
      {identity.members && (
        // the pointer's way in; the keyboard opens the active row with ArrowRight
        <span
          aria-hidden
          title="Members"
          className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            finder.open(identity)
          }}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </span>
      )}
    </IdentityFinderOption>
  )
}

/** The text, the first word that starts with what was typed set in bold. */
function Match({ text }: { text: string }) {
  const { text: typed } = useIdentityFinder()
  const query = typed.trim().toLocaleLowerCase()
  if (query === '') return text
  const lower = text.toLocaleLowerCase()
  let at = -1
  for (let index = 0; index <= lower.length - query.length; index += 1) {
    const boundary = index === 0 || /[\s@._-]/u.test(lower[index - 1]!)
    if (boundary && lower.startsWith(query, index)) {
      at = index
      break
    }
  }
  if (at < 0) return text
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent font-semibold text-current">
        {text.slice(at, at + query.length)}
      </mark>
      {text.slice(at + query.length)}
    </>
  )
}

/** Reads the next page once the end of the list scrolls into view. */
function EndOfList() {
  const { loadMore } = useIdentityFinder()
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = sentinel.current
    if (!element) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [loadMore])
  return <div ref={sentinel} aria-hidden className="h-px" />
}

function Rows({ count }: { count: number }) {
  return (
    <div role="status" aria-label="Searching" className="space-y-2 px-2 py-1.5">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-2.5">
          <Skeleton className="h-6 w-6 rounded-full" />
          <Skeleton className="h-3.5 w-32" />
        </div>
      ))}
    </div>
  )
}

function Empty() {
  const finder = useIdentityFinder()
  const text = finder.text.trim()
  return (
    <p className="px-2 py-1.5 text-[12.5px] text-muted-foreground" data-testid="view-as-empty">
      {text !== '' ? `No one matches “${text}”` : 'Type a name'}
    </p>
  )
}

function Failure({ children }: { children: ReactNode }) {
  const finder = useIdentityFinder()
  return (
    <p className="flex items-center gap-2 px-2 py-1.5 text-[12.5px] text-muted-foreground">
      <span className="min-w-0 flex-1">{children}</span>
      <button
        type="button"
        className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline"
        onClick={() => finder.retry()}
      >
        Retry
      </button>
    </p>
  )
}
