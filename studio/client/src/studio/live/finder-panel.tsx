/**
 * The Finder of `@astrale-os/ui`, exploring an instance's data in Live: its Domains, their Classes,
 * the Nodes of the chosen ones, filtered by rules on their properties, one previewed beside them.
 * It reads through the Shell's Finder source over the instance, as Live's reader (`./sources.ts`), and
 * opens on the Domain Studio has open. Laid out as the UI package's node browser, explore only:
 * a row opens its preview instead of being chosen.
 */

import type { LiveFiles, LiveReader } from '@shared/contracts/live'

import {
  Finder,
  FinderAddRule,
  FinderCell,
  FinderClasses,
  type FinderClass,
  FinderClearRules,
  FinderColumnHeader,
  FinderDomains,
  FinderHeader,
  FinderIcon,
  type FinderImage,
  FinderNodeRow,
  type FinderNodeDetail,
  FinderOption,
  FinderPath,
  type FinderPathSegment,
  FinderPreview,
  type FinderRow,
  FinderRows,
  FinderRuleOperator,
  FinderRuleProperty,
  FinderRuleRemove,
  FinderRuleValue,
  FinderRules,
  FinderTable,
  type FinderTableColumn,
  finderCellText,
  useFinder,
} from '@astrale-os/ui/finder'
import { formatFinderCount, formatFinderValue, initialsOf } from '@astrale-os/ui/finder'
import { readerKey } from '@shared/contracts/live'
import { fileRefOf } from '@shared/schema/file-value'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Box, ChevronRight, ListFilter, Waypoints, X } from 'lucide-react'
import {
  createContext,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useContext,
  useState,
} from 'react'

import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useLiveReader } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import { FileValue } from '../file-value'
import { StateChip } from '../state-chip'
import { NO_ACCESS } from '../states'
import { downloadLiveFile } from './file-download'
import { type AroundNode, LiveGraphMode, showOnGraph } from './live-graph'
import { type QueryMode, QueryModeProvider, QueryModeSlot, QueryModeSwitch } from './query-mode'
import { isNoAccess, liveSourcesOf } from './sources'

const noop = () => {}

const MODE_KEY = 'astrale-studio.live-query-mode'

/** The mode last chosen, on this browser: Graph until the Finder is chosen. */
function rememberedMode(): QueryMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'finder' ? 'finder' : 'graph'
  } catch {
    return 'graph'
  }
}

/**
 * Live's Query tab, on the instance Live is on, in two modes: the Domain's Queries run and drawn
 * as a graph (`./live-graph.tsx`), or the Finder exploring the instance's data from the open
 * Domain. The mode last chosen is kept.
 */
export function LiveQuery({ domainId, origin }: { domainId: string; origin: string }) {
  const reader = useLiveReader()
  const [mode, setMode] = useState<QueryMode>(rememberedMode)
  const choose = (next: QueryMode) => {
    setMode(next)
    try {
      localStorage.setItem(MODE_KEY, next)
    } catch {
      // kept for the page only
    }
  }
  if (!reader) return <Note>Choose an instance for Live.</Note>
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="live-query" data-mode={mode}>
      <QueryModeProvider value={<QueryModeSwitch mode={mode} onChoose={choose} />}>
        <div className="min-h-0 flex-1">
          {mode === 'graph' ? (
            <LiveGraphMode domainId={domainId} origin={origin} reader={reader} />
          ) : (
            <LiveFinder
              reader={reader}
              origin={origin}
              onShow={(node) => {
                showOnGraph(domainId, reader, node)
                choose('graph')
              }}
            />
          )}
        </div>
      </QueryModeProvider>
    </div>
  )
}

/** Shows a Node of the Finder on the graph; absent where there is no graph to show it on. */
const ShowContext = createContext<((node: AroundNode) => void) | undefined>(undefined)

/** Whom the Finder reads as: a file's bytes are read as the same reader. */
const ReaderContext = createContext<LiveReader | undefined>(undefined)

/** What a Class holds where its Schema cannot be read: no file, its values shown as served. */
const NO_FILES: LiveFiles = Object.freeze({})

/**
 * Which Properties of `cls` hold a file, from the Schema the instance runs: nothing while it is
 * read; none where it cannot be.
 */
function useLiveFiles(reader: LiveReader | undefined, cls: string): LiveFiles | undefined {
  const files = useQuery({
    queryKey: ['live', 'files', reader ? readerKey(reader) : '', cls],
    enabled: reader !== undefined,
    staleTime: 5 * 60_000,
    retry: (failures, error) => !isNoAccess(error) && failures < 2,
    queryFn: ({ signal }) => liveSourcesOf(reader!).graph.files({ class: cls, signal }),
  })
  return files.isError ? NO_FILES : files.data
}

export function LiveFinder({
  reader,
  origin,
  onShow,
}: {
  reader: LiveReader
  origin?: string
  onShow?: (node: AroundNode) => void
}) {
  return (
    <ReaderContext.Provider value={reader}>
      <ShowContext.Provider value={onShow}>
        <Finder
          // another instance, or another identity on it, is another graph: the Finder starts over
          key={readerKey(reader)}
          source={liveSourcesOf(reader).finder}
          maximum={1}
          {...(origin ? { defaultPlace: { domain: origin } } : {})}
          onConfirm={noop}
          onCancel={noop}
          data-testid="live-finder"
          className="@container/finder flex h-full min-h-0 min-w-0 flex-col bg-background text-body text-foreground"
        >
          <Bar />
          <div className="relative flex min-h-0 flex-1 border-t @max-2xl/finder:flex-col">
            <DomainsColumn />
            <ClassesColumn />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <RulesBar />
              <NodesTable />
            </div>
            <PreviewPanel />
          </div>
        </Finder>
      </ShowContext.Provider>
    </ReaderContext.Provider>
  )
}

// ── Look ──────────────────────────────────────────────────────────────────────────────────────

const iconSmall =
  'grid size-4 shrink-0 place-items-center overflow-hidden rounded-[3px] text-muted-foreground group-data-selected/option:text-current group-data-active/row:text-current [&_img]:size-full [&_img]:object-contain [&_svg]:size-full'
const iconDomain =
  'grid size-5 shrink-0 place-items-center overflow-hidden rounded-[5px] [&_img]:size-full [&_img]:object-contain data-fallback:bg-muted data-fallback:ring-1 data-fallback:ring-border data-fallback:ring-inset data-fallback:text-meta data-fallback:font-semibold data-fallback:text-muted-foreground'
const column =
  'group/list flex w-44 shrink-0 flex-col gap-px overflow-y-auto border-r p-1.5 outline-none focus-visible:bg-accent/30 @4xl/finder:w-52 @max-2xl/finder:w-auto @max-2xl/finder:flex-row @max-2xl/finder:overflow-x-auto @max-2xl/finder:overflow-y-hidden @max-2xl/finder:border-r-0 @max-2xl/finder:border-b'
const option =
  'group/option flex min-h-8 cursor-default select-none items-center gap-2 rounded-md px-2 py-1 hover:bg-accent/50 data-selected:bg-accent data-selected:text-accent-foreground group-focus-visible/list:data-active:ring-1 group-focus-visible/list:data-active:ring-ring/60 group-focus-visible/list:data-active:ring-inset @max-2xl/finder:max-w-56 @max-2xl/finder:shrink-0'
const field =
  'h-7 min-w-0 rounded-md border border-input bg-background px-2 text-label outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 dark:bg-input/30'
const iconButton =
  'grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50'

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * A drawing a property holds (`<svg …>`), as an image address, as the Shell's `svgDataUri` makes
 * it: an SVG shown as an image runs no script, so it is encoded, never sanitized.
 */
function drawingOf(value: unknown): FinderImage | undefined {
  if (typeof value !== 'string' || !/^\s*<svg[\s>]/iu.test(value)) return undefined
  const source = value.trim()
  const rooted = /^<svg\b[^>]*\bxmlns\s*=/iu.test(source)
    ? source
    : source.replace(/^<svg\b/iu, `<svg xmlns="${SVG_NS}"`)
  return { src: `data:image/svg+xml;utf8,${encodeURIComponent(rooted)}` }
}

function ClassIcon({ icon, className }: { icon: FinderImage | undefined; className?: string }) {
  return (
    <FinderIcon
      icon={icon}
      fallback={<Box strokeWidth={1.75} aria-hidden />}
      className={cn(iconSmall, className)}
    />
  )
}

function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return Array.from({ length: rows }, (_, index) => (
    <div key={index} className="flex h-8 items-center gap-2 px-2 @max-2xl/finder:w-28">
      <Skeleton className="size-4 rounded-[3px]" />
      <Skeleton className="h-3 flex-1" style={{ maxWidth: `${80 - index * 9}%` }} />
    </div>
  ))
}

/**
 * What went wrong, said in place, with a way to read again; what the reader may not read, said as
 * such.
 */
function Failure({
  retry,
  error,
  children,
}: {
  retry: () => void
  error?: unknown
  children: ReactNode
}) {
  const reason = error instanceof Error ? error.message : undefined
  if (isNoAccess(error))
    return (
      <div role="status" className="px-2 py-3">
        <StateChip state={NO_ACCESS} className="text-label" data-reason={reason} />
      </div>
    )
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 px-2 py-3 text-label text-muted-foreground"
    >
      <span title={reason}>{children}</span>
      <button
        type="button"
        className={buttonVariants({ variant: 'outline', size: 'xs' })}
        onClick={retry}
      >
        Retry
      </button>
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="px-2 py-3 text-label text-muted-foreground">{children}</p>
}

// ── Bar: where the Finder stands, how many Nodes, and the filter ─────────────────────────────

function Bar() {
  const finder = useFinder()
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 px-2">
      <PathBar />
      <span className="ml-auto" />
      <NodeCount />
      {finder.table.status !== 'idle' && (
        <FinderAddRule
          className={cn(buttonVariants({ variant: 'ghost', size: 'xs' }), 'gap-1')}
          title="Filter (⌘F)"
          data-testid="finder-filter"
        >
          <ListFilter className="!size-3.5" aria-hidden />
          {finder.filtersOpen ? 'Add rule' : 'Filter'}
        </FinderAddRule>
      )}
      <QueryModeSlot />
    </div>
  )
}

function NodeCount() {
  const { count } = useFinder()
  if (count.status === 'idle' || count.status === 'error') return null
  if (!count.value) return <Skeleton className="h-3.5 w-16" />
  const one = count.value.value === 1 && !count.value.more
  return (
    <span
      aria-live="polite"
      data-testid="finder-count"
      className="shrink-0 text-label tabular-nums text-muted-foreground"
    >
      {formatFinderCount(count.value)} {one ? 'Node' : 'Nodes'}
    </span>
  )
}

function PathBar() {
  return (
    <FinderPath
      aria-label="Location"
      className="flex min-w-0 items-center gap-0.5 overflow-hidden text-label text-muted-foreground"
    >
      {(segment, index) => (
        <>
          {index > 0 && <ChevronRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden />}
          <button
            type="button"
            onClick={segment.go}
            className="flex min-w-0 shrink items-center gap-1.5 rounded px-1.5 py-0.5 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <PathSegment segment={segment} />
          </button>
        </>
      )}
    </FinderPath>
  )
}

function PathSegment({ segment }: { segment: FinderPathSegment }) {
  switch (segment.kind) {
    case 'accepted':
      return <span className="truncate">Everything</span>
    case 'domain':
      return (
        <>
          <FinderIcon
            icon={segment.icon}
            fallback={initialsOf(segment.name)}
            className={cn(iconDomain, 'size-4')}
          />
          <span className="truncate">{segment.name}</span>
        </>
      )
    case 'classes':
      return <span className="truncate">{segment.classes.map((item) => item.name).join(', ')}</span>
    case 'rules':
      return (
        <span className="truncate">
          {segment.count === 1 ? '1 rule' : `${segment.count} rules`}
        </span>
      )
  }
}

// ── Domains and Classes ───────────────────────────────────────────────────────────────────────

function DomainsColumn() {
  const finder = useFinder()
  return (
    <FinderDomains
      aria-label="Domains"
      data-testid="finder-domains"
      className={column}
      loading={<ListSkeleton />}
      empty={<Note>No Domain you can read</Note>}
      error={(retry) => (
        <Failure retry={retry} error={finder.domains.error}>
          Couldn’t read the Domains
        </Failure>
      )}
    >
      {(entry) => (
        <FinderOption
          className={option}
          title={entry.kind === 'domain' ? entry.domain.origin : undefined}
        >
          {entry.kind === 'accepted' ? (
            <span className="min-w-0 flex-1 truncate">Everything</span>
          ) : (
            <>
              <FinderIcon
                icon={entry.domain.icon}
                fallback={initialsOf(entry.domain.name)}
                className={iconDomain}
              />
              <span className="min-w-0 flex-1 truncate">{entry.domain.name}</span>
            </>
          )}
          <ChevronRight
            className="h-3 w-3 shrink-0 text-muted-foreground group-data-selected/option:text-current @max-2xl/finder:hidden"
            aria-hidden
          />
        </FinderOption>
      )}
    </FinderDomains>
  )
}

function ClassesColumn() {
  const finder = useFinder()
  return (
    <FinderClasses
      aria-label="Classes"
      data-testid="finder-classes"
      className={column}
      loading={<ListSkeleton rows={4} />}
      empty={<Note>No Class you can read</Note>}
      error={(retry) => (
        <Failure retry={retry} error={finder.classes.error}>
          Couldn’t read the Classes
        </Failure>
      )}
    >
      {(item: FinderClass) => (
        <FinderOption className={option} title={item.description}>
          <ClassIcon icon={item.icon} />
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
        </FinderOption>
      )}
    </FinderClasses>
  )
}

// ── Filter rules ──────────────────────────────────────────────────────────────────────────────

function RulesBar() {
  const finder = useFinder()
  if (!finder.filtersOpen) return null
  return (
    <div className="flex shrink-0 items-start gap-2 border-b bg-muted/30 px-2 py-2">
      <FinderRules aria-label="Filters" className="flex min-w-0 flex-1 flex-col gap-1.5">
        {(rule) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <FinderRuleProperty rule={rule} aria-label="Property" className={field} />
            <FinderRuleOperator rule={rule} aria-label="Operator" className={field} />
            <FinderRuleValue
              rule={rule}
              className="flex flex-wrap items-center gap-1.5"
              fieldClassName={cn(field, 'w-36')}
              choiceClassName="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-label hover:bg-accent"
            />
            <FinderRuleRemove rule={rule} aria-label="Remove the rule" className={iconButton}>
              <X className="h-3 w-3" aria-hidden />
            </FinderRuleRemove>
          </div>
        )}
      </FinderRules>
      <FinderClearRules className={buttonVariants({ variant: 'ghost', size: 'xs' })}>
        Clear
      </FinderClearRules>
    </div>
  )
}

// ── Nodes ─────────────────────────────────────────────────────────────────────────────────────

/** Each column's narrowest width in rem, and its share of what is left. */
function track(item: FinderTableColumn): { minimum: number; share: number } {
  if (item.kind === 'name') return { minimum: 12, share: 2 }
  switch (item.property?.kind) {
    case 'instant':
      return { minimum: 7.5, share: 1 }
    case 'number':
    case 'boolean':
      return { minimum: 5, share: 0.6 }
    default:
      return { minimum: 7, share: 1 }
  }
}

function columnLabel(item: FinderTableColumn): string {
  if (item.kind === 'class') return 'Class'
  if (item.kind === 'name' && !item.property) return 'Name'
  return item.label
}

function NodesTable() {
  const finder = useFinder()
  const tracks = finder.table.columns.map(track)
  const layout = {
    '--finder-columns': tracks
      .map((item) => `minmax(${item.minimum}rem, ${item.share}fr)`)
      .join(' '),
    '--finder-min-width': `${tracks.reduce((total, item) => total + item.minimum, 0)}rem`,
  } as CSSProperties
  return (
    <FinderTable
      aria-label="Nodes"
      data-testid="finder-nodes"
      style={layout}
      className="group/table relative min-h-0 flex-1 overflow-auto outline-none data-stale:[&_[data-slot=finder-row]]:opacity-60"
    >
      {finder.table.status !== 'idle' && (
        <FinderHeader className="sticky top-0 z-[1] grid min-w-(--finder-min-width) grid-cols-(--finder-columns) border-b bg-background text-label text-muted-foreground">
          {(item) => (
            <FinderColumnHeader
              column={item}
              className={cn(
                'flex h-8 min-w-0 items-center px-3 font-medium [&>button]:flex [&>button]:min-w-0 [&>button]:items-center [&>button]:gap-1 [&>button]:rounded [&>button]:outline-none [&>button]:hover:text-foreground [&>button]:focus-visible:ring-2 [&>button]:focus-visible:ring-ring/50',
                item.property?.kind === 'number' && 'justify-end',
              )}
            >
              <span className="truncate">{columnLabel(item)}</span>
              <SortMark column={item} />
            </FinderColumnHeader>
          )}
        </FinderHeader>
      )}
      <FinderRows
        idle={<Note>Choose a Class to list its Nodes</Note>}
        loading={<TableSkeleton />}
        empty={<NoNodes />}
        error={(retry) => (
          <Failure retry={retry} error={finder.table.error}>
            Couldn’t read the Nodes
          </Failure>
        )}
        more={<TableSkeleton rows={2} />}
        moreError={(retry) => (
          <Failure retry={retry} error={finder.table.moreError}>
            Couldn’t read more
          </Failure>
        )}
        className="pb-1"
      >
        {(row) => <NodeRow row={row} />}
      </FinderRows>
    </FinderTable>
  )
}

function SortMark({ column: item }: { column: FinderTableColumn }) {
  const order = useFinder().table.order
  if (!item.property || order?.property !== item.property.key) return null
  const Arrow = order.direction === 'asc' ? ArrowUp : ArrowDown
  return <Arrow className="h-3 w-3 text-foreground" aria-hidden />
}

function NodeRow({ row }: { row: FinderRow }) {
  const finder = useFinder()
  const previewed = finder.preview?.id === row.node.id
  // exploring: a row opens its preview, and nothing is chosen
  const look = (event: MouseEvent) => {
    event.preventDefault()
    finder.setActive('nodes', row.node.id)
    finder.openPreview(row.node.id)
  }
  return (
    <FinderNodeRow
      row={row}
      onClick={look}
      onDoubleClick={(event) => event.preventDefault()}
      data-previewed={previewed ? '' : undefined}
      className="group/row grid min-w-(--finder-min-width) cursor-default select-none grid-cols-(--finder-columns) border-b border-border/50 hover:bg-accent/50 data-active:bg-accent data-[previewed]:bg-accent group-focus-visible/table:data-active:ring-1 group-focus-visible/table:data-active:ring-inset group-focus-visible/table:data-active:ring-ring/60"
    >
      {finder.table.columns.map((item) =>
        item.kind === 'name' ? (
          <FinderCell
            key={item.key}
            row={row}
            column={item}
            className="flex h-8 min-w-0 items-center gap-2 px-3"
          >
            <ClassIcon icon={row.nodeClass?.icon} />
            <span className={cn('min-w-0 flex-1 truncate', row.unnamed && 'text-muted-foreground')}>
              {row.node.name ?? 'No name'}
            </span>
          </FinderCell>
        ) : (
          <FinderCell
            key={item.key}
            row={row}
            column={item}
            className={cn(
              'flex h-8 min-w-0 items-center px-3',
              item.property?.kind === 'number' && 'justify-end tabular-nums',
            )}
            // a drawing's source is no title
            {...(drawingIn(row, item) ? { title: undefined } : {})}
          >
            <Value row={row} column={item} />
          </FinderCell>
        ),
      )}
    </FinderNodeRow>
  )
}

/** A cell's value: a drawing shows as itself, an instant as its day, the rest as text. */
const valueIn = (row: FinderRow, item: FinderTableColumn): unknown =>
  item.property ? row.node.values[item.property.key] : undefined

const drawingIn = (row: FinderRow, item: FinderTableColumn) => drawingOf(valueIn(row, item))

function Value({ row, column: item }: { row: FinderRow; column: FinderTableColumn }) {
  const drawing = drawingIn(row, item)
  if (drawing) return <FinderIcon icon={drawing} className={iconSmall} />
  return (
    <span className="truncate">
      {item.property?.kind === 'instant' ? day(valueIn(row, item)) : finderCellText(row, item)}
    </span>
  )
}

/**
 * A value of the Node the preview shows: a file as a file, with its download, where its Class
 * says the Property holds one; anything else as the Finder shows it. A value shaped as a file
 * waits for the Schema to say what it is.
 */
function HeldValue({
  detail,
  property,
  files,
  reader,
}: {
  detail: FinderNodeDetail
  property: FinderNodeDetail['properties'][number]
  files: LiveFiles | undefined
  reader: LiveReader | undefined
}) {
  const file = fileRefOf(property.value)
  if (file !== undefined && files === undefined && reader !== undefined)
    return <Skeleton className="h-4 w-24" />
  if (file === undefined || files?.[property.key] === undefined)
    return <PropertyValue value={property.value} kind={property.kind} />
  const name = property.key.slice(property.key.lastIndexOf('.') + 1)
  return (
    <FileValue
      file={file}
      {...(reader
        ? {
            download: () =>
              downloadLiveFile(
                { ...reader, node: detail.id, property: property.key },
                file,
                detail.name === undefined ? name : `${detail.name} ${name}`,
              ),
          }
        : {})}
    />
  )
}

/** A property in the preview: a drawing shows as itself, larger; the rest as text. */
function PropertyValue({
  value,
  kind,
}: {
  value: unknown
  kind: Parameters<typeof formatFinderValue>[1]
}) {
  const drawing = drawingOf(value)
  if (drawing) return <FinderIcon icon={drawing} className={cn(iconSmall, 'size-8 rounded-md')} />
  return formatFinderValue(value, kind)
}

const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

/** An instant in a cell shows its day; the cell's title and the preview carry the time. */
function day(value: unknown): string {
  if (typeof value !== 'string') return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dayFormat.format(date)
}

function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return Array.from({ length: rows }, (_, index) => (
    <div key={index} className="flex h-8 items-center gap-2 border-b border-border/50 px-3">
      <Skeleton className="size-4 rounded-[3px]" />
      <Skeleton className="h-3" style={{ width: `${36 - (index % 4) * 6}%` }} />
    </div>
  ))
}

function NoNodes() {
  const finder = useFinder()
  if (finder.appliedRules.length === 0) return <Note>No Nodes</Note>
  return (
    <div className="flex flex-col items-start gap-2 px-3 py-3 text-label text-muted-foreground">
      No Node matches these rules
      <FinderClearRules className={buttonVariants({ variant: 'outline', size: 'xs' })}>
        Clear the rules
      </FinderClearRules>
    </div>
  )
}

// ── Preview ───────────────────────────────────────────────────────────────────────────────────

function PreviewPanel() {
  return (
    <FinderPreview
      aria-label="Preview"
      data-testid="finder-preview"
      className="flex w-72 max-w-full shrink-0 flex-col gap-4 overflow-y-auto border-l bg-background p-4 @max-5xl/finder:absolute @max-5xl/finder:inset-y-0 @max-5xl/finder:right-0 @max-5xl/finder:z-[2] @max-5xl/finder:shadow-lg"
    >
      {(preview) =>
        preview.status === 'error' ? (
          <Failure retry={preview.retry} error={preview.error}>
            Couldn’t read this Node
          </Failure>
        ) : preview.detail ? (
          <PreviewDetail detail={preview.detail} />
        ) : (
          <ListSkeleton rows={4} />
        )
      }
    </FinderPreview>
  )
}

function PreviewDetail({ detail }: { detail: FinderNodeDetail }) {
  const finder = useFinder()
  const show = useContext(ShowContext)
  const reader = useContext(ReaderContext)
  const files = useLiveFiles(reader, detail.class)
  const nodeClass = finder.classOf(detail.class)
  const properties = detail.properties.filter(
    (property) =>
      property.key !== nodeClass?.nameProperty &&
      property.value !== undefined &&
      property.value !== null &&
      property.value !== '',
  )
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-2">
        <ClassIcon icon={nodeClass?.icon} className="mt-0.5 size-5" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p
            className={cn(
              'break-words font-medium',
              detail.name === undefined && 'text-muted-foreground',
            )}
          >
            {detail.name ?? 'No name'}
          </p>
          <p className="text-label text-muted-foreground">{nodeClass?.name ?? detail.class}</p>
        </div>
        {show && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Show on the graph"
                data-testid="finder-show-on-graph"
                className={iconButton}
                onClick={() =>
                  show({
                    id: detail.id,
                    class: detail.class,
                    label: detail.name ?? nodeClass?.name ?? 'A Node',
                  })
                }
              >
                <Waypoints className="h-3.5 w-3.5" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Show on the graph</TooltipContent>
          </Tooltip>
        )}
        <button
          type="button"
          aria-label="Close the preview"
          className={iconButton}
          onClick={() => finder.closePreview()}
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
      {properties.length > 0 && (
        <dl className="grid grid-cols-[minmax(0,1fr)] gap-3 text-label">
          {properties.map((property) => (
            <div key={property.key} className="grid gap-0.5">
              <dt className="text-muted-foreground">{property.label}</dt>
              <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                <HeldValue detail={detail} property={property} files={files} reader={reader} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
