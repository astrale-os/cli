/**
 * View as: whom Live views an instance as. Once an identity is chosen, every Live read is that
 * identity's own (`./sources.ts`, `server/instances/live.ts`): the instance decides what it sees.
 * It lists the user, as root, whom it views as, and the relevant few of the instance's Identities
 * (`relevantOf`); typing searches all those that act for someone (people, groups, Roles, service
 * accounts…), with the identity finder of `@astrale-os/ui`, styled as the Shell's identity
 * browser. The search itself is the root's: who to view as is found whoever Live views as now.
 * The instance views only as an identity that signs in: the others are listed, marked, and not
 * chosen (`signingInOf`); a group's members are still opened.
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
import { type LiveSeen, rootReader } from '@shared/contracts/live'
import { ChevronLeft, ChevronRight, Search, ShieldCheck, UsersRound, X } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react'

import { MenuChoice } from '@/components/studio-kit'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import { useProjectView, type Viewer } from '../project/store'
import { liveSourcesOf } from './sources'

/** The Shell's people and groups: listed before anything is typed, wherever View as opens. */
const PEOPLE = 'shell.astrale.ai:class.User'
const GROUPS = 'shell.astrale.ai:class.Group'
/** The Kernel's own Identities that are its machinery: they act, but no one views Live as them. */
const MACHINERY: ReadonlySet<string> = new Set([
  'kernel.astrale.ai:class.Domain',
  'kernel.astrale.ai:class.Function',
  'kernel.astrale.ai:class.View',
])

/**
 * The instance's Identities View as offers. An instance holds too many to list (its platform Roles
 * alone are dozens), so before anything is typed only the relevant few are: the open Domain's own
 * Identities (its Roles), people and groups, a few of each. Typing finds every other that acts for
 * someone, the platform's Roles included; an opened kind or group lists all of it. The Kernel's
 * Domains, Functions and Views are never offered. `listing` says whether the finder lists one kind
 * page by page rather than every kind's first few.
 */
export function relevantOf(
  source: IdentityFinderSource,
  origin: string | undefined,
  listing: () => boolean,
): IdentityFinderSource {
  const featured = (kind: string) =>
    kind === PEOPLE || kind === GROUPS || (origin !== undefined && kind.startsWith(`${origin}:`))
  return {
    ...source,
    kinds: async (input) => (await source.kinds(input)).filter((kind) => !MACHINERY.has(kind.key)),
    identities: (search) =>
      search.text === '' &&
      search.within === undefined &&
      !listing() &&
      !search.kinds.every(featured)
        ? Promise.resolve({ identities: [] })
        : source.identities(search),
  }
}

/** What names an identity's sign-in, as the Kernel holds it: its issuer and its subject there. */
const ISSUER = 'kernel.astrale.ai:class.Identity.property.iss'
const SUBJECT = 'kernel.astrale.ai:class.Identity.property.sub'
/** Why an Identity is not chosen, said on hover. */
export const SIGNS_IN =
  'The instance can view only as an identity that signs in, and this one doesn’t.'

const filled = (value: unknown) => typeof value === 'string' && value !== ''

/**
 * Whether an Identity signs in, as the root read it with its values: it has an issuer and a
 * subject. Undefined when that was not read: the root read no values, or they were withheld.
 */
export function signsInOf(node: LiveSeen['nodes'][string] | undefined): boolean | undefined {
  if (node?.values === undefined) return undefined
  if (node.withheld.includes(ISSUER) || node.withheld.includes(SUBJECT)) return undefined
  return filled(node.values[ISSUER]) && filled(node.values[SUBJECT])
}

/**
 * The source, each page of its Identities checked for those the instance cannot be viewed as: the
 * Kernel impersonates only an Identity that signs in, one with an issuer and a subject. Those are
 * passed to `unable`, as the root reads them; one whose sign-in the root cannot read stays
 * choosable, and the instance says so if it refuses it.
 */
export function signingInOf(
  source: IdentityFinderSource,
  seen: (input: { ids: readonly string[]; values: true; signal: AbortSignal }) => Promise<LiveSeen>,
  unable: (ids: readonly string[]) => void,
): IdentityFinderSource {
  return {
    ...source,
    identities: async (search) => {
      const page = await source.identities(search)
      const ids = page.identities.map((identity) => identity.id)
      if (ids.length === 0) return page
      let nodes: LiveSeen['nodes']
      try {
        ;({ nodes } = await seen({ ids, values: true, signal: search.signal }))
      } catch (error) {
        // unknown, so none is marked: the instance says if it refuses one
        if (search.signal.aborted) throw error
        return page
      }
      const unsigned = ids.filter((id) => signsInOf(nodes[id]) === false)
      if (unsigned.length > 0) unable(unsigned)
      return page
    },
  }
}

export function ViewAs({
  instance,
  origin,
  root,
  onDone,
}: {
  instance: string
  /** the open Domain's origin: its own Identities are among the few listed before typing */
  origin?: string
  /** the root identity's local label, named on hover */
  root?: string
  onDone: () => void
}) {
  const viewer = useProjectView((state) =>
    state.viewer?.instance === instance ? state.viewer : undefined,
  )
  const viewAs = useProjectView((state) => state.viewAs)
  const finder = useRef<IdentityFinderController | null>(null)
  // the Identities of `instance` it cannot be viewed as, each with why
  const [unable, setUnable] = useState<{ instance: string; ids: ReadonlyMap<string, string> }>()
  const source = useMemo(() => {
    const root = liveSourcesOf(rootReader(instance))
    return signingInOf(
      relevantOf(root.identities, origin, () => finder.current?.view === 'list'),
      (input) => root.graph.seen(input),
      (ids) =>
        setUnable((was) => ({
          instance,
          ids: new Map([
            ...(was?.instance === instance ? was.ids : []),
            ...ids.map((id) => [id, SIGNS_IN] as const),
          ]),
        })),
    )
  }, [instance, origin])
  return (
    <IdentityFinder
      key={instance}
      source={source}
      {...(unable?.instance === instance ? { unavailable: unable.ids } : {})}
      maximum={1}
      sectionSize={3}
      searchDelay={180}
      onConfirm={([choice]) => {
        if (choice) {
          const controller = finder.current
          viewAs({
            instance,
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

/**
 * Keeps the finder's controller: for what a choice does not carry (its kind), and for whether it
 * lists one kind. Its effect runs before the finder's own, which read once the controller changed.
 */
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
        className="h-full min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-muted-foreground"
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
  return (
    <div className="flex min-h-0 flex-col">
      {resting ? (
        <div role="group" aria-label="Viewed as" className="pb-1">
          <MenuChoice
            current={!viewer}
            onPick={asRoot}
            icon={<ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />}
            label="You"
            trailing="Root"
            {...(root ? { title: root } : {})}
            data-viewer="root"
          />
          {viewer && (
            <MenuChoice
              current
              onPick={() => finder.cancel()}
              icon={
                <IdentityAvatar
                  name={viewer.name}
                  className={cn(
                    'grid h-5 w-5 shrink-0 place-items-center overflow-hidden bg-identity/15 text-meta font-semibold text-identity',
                    viewer.round ? 'rounded-full' : 'rounded',
                  )}
                />
              }
              label={viewer.name}
              data-viewer={viewer.id}
            />
          )}
        </div>
      ) : (
        <Opened />
      )}
      <Results resting={resting} />
    </div>
  )
}

/** Where the search stands once a kind or a group is opened, and the way back. */
function Opened() {
  const finder = useIdentityFinder()
  const last = finder.path[finder.path.length - 1]
  if (!last && !finder.kind) return null
  return (
    <div className="flex min-w-0 items-center gap-1 px-1 pb-1 text-label text-muted-foreground">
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
  'group/row flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-md px-2 py-1 text-body data-[active]:bg-accent data-[disabled]:opacity-55'

/** The finder's Identities; at rest, the relevant few, and no word when there are none. */
function Results({ resting }: { resting: boolean }) {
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
    if (
      !resting &&
      shown.length === 0 &&
      finder.sections.every((section) => section.status !== 'loading')
    )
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
      className="sticky top-0 z-[1] bg-popover px-2 pb-0.5 pt-1.5 text-label font-medium text-muted-foreground"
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
        className={cn(ROW, 'min-h-7 text-label text-muted-foreground')}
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
          className="grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-meta font-medium text-muted-foreground"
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
          <span className="truncate text-label text-muted-foreground">
            <Match text={identity.detail} />
          </span>
        )}
      </span>
      {row.unavailable !== undefined && (
        <span className="shrink-0 text-meta font-medium text-muted-foreground" data-unable>
          Can’t view as
        </span>
      )}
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
    <p className="px-2 py-1.5 text-body text-muted-foreground" data-testid="view-as-empty">
      {text !== '' ? `No one matches “${text}”` : 'Type a name'}
    </p>
  )
}

function Failure({ children }: { children: ReactNode }) {
  const finder = useIdentityFinder()
  return (
    <p className="flex items-center gap-2 px-2 py-1.5 text-body text-muted-foreground">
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
