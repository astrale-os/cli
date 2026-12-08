/**
 * The Index: the current Scene as a list down the left of the canvas. It lists what the
 * canvas draws, grouped as the canvas groups it, and shares its selection, its hover and
 * its collapsed modules — so pointing at a row points at the card, and the reverse.
 *
 * Keyboard: ↑/↓ move between rows, ← / → close and open a module (or step to its header),
 * Enter selects.
 *
 * On a canvas of several Domains each Domain is a row of its own, which opens and shuts in the
 * Index alone: the canvas draws every area it lists.
 *
 * Every entry is told apart at the rail's width (`linesApart`).
 */

import { Badge } from '@astrale-os/ui/badge'
import { ChevronDown, ChevronRight, PanelLeftClose } from 'lucide-react'
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { ScrollArea } from '@/components/ui/scroll-area'
import { toggled } from '@/lib/set'
import { domainAnchorRef, targetSurface } from '@/lib/targets'
import { cn } from '@/lib/utils'

import type { RuleOp, Scene, SceneGroup } from '../scene/types'

import { commentTarget } from '../canvas/comment-target'
import { moduleTint } from '../canvas/palette'
import { EmblemMark, GlyphMark } from '../canvas/parts'
import { pointing } from '../canvas/pointer'
import { useCanvas } from '../canvas/store'
import { TONE_TEXT } from '../canvas/tones'
import { DATA_ACCENT, DATA_GLYPH } from '../data/accent'
import { DomainIcon } from '../domain-icon'
import { ProviderMarks } from '../provider-mark'
import { columnsFrom, opColumns, OpMarks } from '../rules/rule-mark'
import { blankIcon } from '../scene/types'
import { SchemaIcon } from '../schema-icon'
import { linesApart, measureIn, sublabelRoom } from './label-lines'
import { type IndexAreaRow, type IndexItemRow, type IndexRow, indexRows } from './model'
import { ModulesSidebar, useRailCollapse } from './sidebar'

interface IndexRailProps {
  scene: Scene | undefined
  domainId: string
  selected?: string
  collapsed: ReadonlySet<string>
  onToggleGroup: (group: string) => void
  onSelect: (id: string) => void
  onClearSelection: () => void
  /** it lists an instance's data: its header wears the Data level's glyph and accent */
  dataLevel?: boolean
}

/** What an item row takes beside its name: its indent, glyph, gap and right padding. */
const ROW_CHROME = {
  grouped: 28,
  loose: 10,
  /** what a row listed under a Domain's row adds to its indent */
  area: 12,
  /** what a row listed under a group inside another adds to its indent */
  nested: 12,
  glyph: 14,
  gap: 6,
  end: 8,
  mark: 14,
  markGap: 2,
  /** the mark right after a name (`SceneNode.nameMark`), drawn solid or not, and the gap before it */
  nameMark: 12,
  solidNameMark: 16,
  nameMarkGap: 4,
} as const

/** How a row's name fits the rail: its lines, and whether its detail has room after them. */
interface NameFit {
  lines: readonly string[]
  detail: boolean
}

/** A row's whole name: the word that links it to its group's, then its own. */
const nameOf = (row: IndexItemRow) => (row.lead ? `${row.lead} ${row.label}` : row.label)

export function IndexRail({
  scene,
  domainId,
  selected,
  collapsed,
  onToggleGroup,
  onSelect,
  onClearSelection,
  dataLevel = false,
}: IndexRailProps) {
  const hovered = useCanvas((state) => state.hovered)
  const setHovered = useCanvas((state) => state.setHovered)
  const listRef = useRef<HTMLDivElement>(null)
  // The Domains shut in the Index, on a canvas of several.
  const [shutAreas, setShutAreas] = useState<ReadonlySet<string>>(new Set())
  const shut = useMemo(
    () => (shutAreas.size > 0 ? new Set([...collapsed, ...shutAreas]) : collapsed),
    [collapsed, shutAreas],
  )
  const toggleArea = (area: string) => setShutAreas((current) => toggled(current, area))
  const toggle = (row: IndexRow) =>
    row.type === 'area' ? toggleArea(row.id) : onToggleGroup(row.id)

  const rows = useMemo(() => (scene ? indexRows(scene, shut) : []), [scene, shut])

  // Each name in the room its row leaves it at the rail's width.
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = listRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const columns = useMemo(
    () => opColumns(rows.map((row) => (row.type === 'item' ? (row.ops ?? []) : []))),
    [rows],
  )
  const fits = useMemo(() => {
    const element = listRef.current
    const items = rows.filter((row): row is IndexItemRow => row.type === 'item')
    if (!element || width === 0) return new Map<string, NameFit>()
    const name = measureIn(element, 12.5, 'medium')
    const beside = measureIn(element, 11)
    const placed = items.map((row) => {
      const marks =
        (row.ops?.length ? columnsFrom(columns, row.ops).length : 0) + (row.emblem ? 1 : 0)
      const room =
        width -
        (row.group ? ROW_CHROME.grouped : ROW_CHROME.loose) -
        (row.area ? ROW_CHROME.area : 0) -
        (row.nested ? ROW_CHROME.nested : 0) -
        ROW_CHROME.glyph -
        ROW_CHROME.gap -
        ROW_CHROME.end -
        (row.nameMark
          ? ROW_CHROME.nameMarkGap +
            (row.nameMark.solid ? ROW_CHROME.solidNameMark : ROW_CHROME.nameMark)
          : 0) -
        (marks > 0
          ? marks * ROW_CHROME.mark + (marks - 1) * ROW_CHROME.markGap + ROW_CHROME.gap
          : 0)
      const sublabel = row.sublabel
        ? sublabelRoom(beside(row.sublabel), name(nameOf(row)) + ROW_CHROME.gap, room)
        : 0
      return {
        name: nameOf(row),
        room: room - (sublabel > 0 ? sublabel + ROW_CHROME.gap : 0),
      }
    })
    const lines = linesApart(placed, name)
    return new Map(
      items.map((row, index): [string, NameFit] => [
        row.id,
        {
          lines: lines[index]!,
          detail:
            row.detail !== undefined &&
            Math.max(...lines[index]!.map(name)) + ROW_CHROME.gap + beside(row.detail) <=
              placed[index]!.room,
        },
      ]),
    )
  }, [rows, width, columns])
  const groupOf = useMemo(
    () => new Map((scene?.index?.groups ?? scene?.groups ?? []).map((group) => [group.id, group])),
    [scene],
  )
  // One list reads its headings one way: each in its own case as soon as one is a phrase, and
  // each with a swatch only where one has a hue.
  const headings = [...groupOf.values()]
  const phrases = headings.some((group) => group.phrase)
  const swatches = headings.some((group) => group.hue !== undefined)

  // A selection made on the canvas brings its row into view.
  useEffect(() => {
    if (!selected) return
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-index-row="${CSS.escape(selected)}"]`,
    )
    row?.scrollIntoView({ block: 'nearest' })
  }, [selected, rows])

  const rowElements = () => [
    ...(listRef.current?.querySelectorAll<HTMLElement>('[data-index-row]') ?? []),
  ]
  const focusRow = (element: HTMLElement | undefined) => {
    if (!element) return
    element.focus()
    element.scrollIntoView({ block: 'nearest' })
  }

  const activate = (row: IndexRow) => (row.type === 'item' ? onSelect(row.id) : toggle(row))

  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const elements = rowElements()
    const current = (event.target as HTMLElement).closest<HTMLElement>('[data-index-row]')
    const index = current ? elements.indexOf(current) : -1
    const row = rows.find((candidate) => candidate.id === current?.dataset.indexRow)
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        focusRow(elements[Math.min(elements.length - 1, index + 1)])
        return
      case 'ArrowUp':
        event.preventDefault()
        focusRow(elements[Math.max(0, index - 1)])
        return
      case 'Home':
        event.preventDefault()
        focusRow(elements[0])
        return
      case 'End':
        event.preventDefault()
        focusRow(elements.at(-1))
        return
      case 'Enter':
      case ' ':
        if (!row) return
        event.preventDefault()
        activate(row)
        return
      case 'ArrowLeft': {
        if (!row) return
        event.preventDefault()
        if (row.type !== 'item' && !row.collapsed) return toggle(row)
        const up =
          row.type === 'item'
            ? (row.group ?? row.area)
            : row.type === 'group'
              ? (row.within ?? row.area)
              : undefined
        if (up) focusRow(elements.find((element) => element.dataset.indexRow === up))
        return
      }
      case 'ArrowRight':
        if (!row || row.type === 'item') return
        event.preventDefault()
        if (row.collapsed) toggle(row)
        else focusRow(elements[index + 1])
        return
    }
  }

  // The row Tab lands on: the selection when it is listed, the first row otherwise.
  const tabStop = rows.some((row) => row.id === selected) ? selected : rows[0]?.id

  return (
    <ModulesSidebar
      name="Index"
      onClearSelection={onClearSelection}
      header={<IndexHeader dataLevel={dataLevel} />}
    >
      <div
        data-index-rail=""
        data-testid="index-rail"
        {...targetSurface('index')}
        className="flex h-full flex-col"
      >
        <ScrollArea className="min-h-0 flex-1">
          <div
            ref={listRef}
            role="tree"
            aria-label="Index"
            className="py-1"
            onKeyDown={onListKey}
            onPointerLeave={() => setHovered(null)}
          >
            {scene?.index?.empty && rows.length > 0 && (
              <p className="px-4 pt-2 pb-1 text-label text-muted-foreground" data-index-empty="">
                {scene.index.empty}
              </p>
            )}
            {rows.map((row) =>
              row.type === 'area' ? (
                <AreaRowView
                  key={row.id}
                  row={row}
                  tabStop={tabStop === row.id}
                  onToggle={() => toggleArea(row.id)}
                />
              ) : row.type === 'group' ? (
                <GroupRowView
                  key={row.id}
                  id={row.id}
                  label={row.label}
                  hue={groupOf.get(row.id)?.hue}
                  joining={groupOf.get(row.id)?.joining}
                  domain={groupOf.get(row.id)?.domain}
                  phrase={phrases}
                  swatch={swatches}
                  count={groupOf.get(row.id)?.uncounted ? undefined : row.count}
                  collapsed={row.collapsed}
                  selected={selected === row.id}
                  hovered={hovered === row.id}
                  tabStop={tabStop === row.id}
                  domainId={groupOf.get(row.id)?.anchorDomain ?? domainId}
                  anchor={groupOf.get(row.id)?.anchor}
                  inArea={row.area !== undefined}
                  nested={row.within !== undefined}
                  quiet={row.quiet === true}
                  onToggle={() => onToggleGroup(row.id)}
                  onSelect={() => onSelect(row.id)}
                  onHover={setHovered}
                />
              ) : (
                <ItemRowView
                  key={row.id}
                  row={row}
                  fit={fits.get(row.id)}
                  columns={columns}
                  selected={selected === row.id}
                  hovered={hovered === row.id}
                  tabStop={tabStop === row.id}
                  domainId={domainId}
                  onSelect={() => onSelect(row.id)}
                  onHover={setHovered}
                />
              ),
            )}
            {scene && rows.length === 0 && (
              <p className="px-4 py-6 text-center text-label text-muted-foreground">
                {scene.index?.empty ?? 'Nothing to list.'}
              </p>
            )}
          </div>
        </ScrollArea>
      </div>
    </ModulesSidebar>
  )
}

/** The rail's title bar and its own close button. The Domain it lists is named in the bar. */
function IndexHeader({ dataLevel }: { dataLevel: boolean }) {
  const rail = useRailCollapse()
  return (
    <header className="flex h-10 shrink-0 items-center gap-0.5 border-b px-3">
      <h2
        className={cn(
          'mr-auto inline-flex items-center gap-1.5 text-body font-semibold',
          dataLevel && DATA_ACCENT,
        )}
      >
        {dataLevel && <DATA_GLYPH aria-hidden className="h-3.5 w-3.5 shrink-0" />}
        Index
      </h2>
      {rail && (
        <button
          type="button"
          title="Hide the Index"
          aria-label="Hide the Index"
          aria-expanded
          onClick={rail.collapse}
          className="-mr-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
      )}
    </header>
  )
}

const ROW =
  'relative flex h-7 cursor-default items-center gap-1.5 pr-2 text-body outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

/** A Domain's row on a canvas of several: its name and version, what it lists under it. */
function AreaRowView({
  row,
  tabStop,
  onToggle,
}: {
  row: IndexAreaRow
  tabStop: boolean
  onToggle: () => void
}) {
  return (
    <div
      role="treeitem"
      aria-expanded={!row.collapsed}
      tabIndex={tabStop ? 0 : -1}
      data-index-row={row.id}
      data-index-area={row.origin}
      data-tree-row=""
      data-comment-outline-inset=""
      {...commentTarget(domainAnchorRef(row.origin), row.label, row.domainId)}
      className={cn(ROW, 'mt-1.5 pl-1.5 font-semibold hover:bg-accent/40')}
      onClick={onToggle}
    >
      <span aria-hidden className="grid h-5 w-5 shrink-0 place-items-center text-muted-foreground">
        {row.collapsed ? (
          <ChevronRight className="h-3.5 w-3.5" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" />
        )}
      </span>
      <DomainIcon
        origin={row.origin}
        {...(row.icon ? { svg: row.icon } : {})}
        className="h-4 w-4"
      />
      <span className="min-w-0 truncate text-body">{row.label}</span>
      {/* the version gives way to the name: cut first, whole in its title */}
      {row.version && (
        <span
          title={row.version}
          className="min-w-0 shrink-[999] truncate text-meta font-normal tabular-nums text-muted-foreground"
        >
          {row.version}
        </span>
      )}
      <span className="ml-auto shrink-0 text-meta font-normal tabular-nums text-muted-foreground">
        {row.count}
      </span>
    </div>
  )
}

function GroupRowView({
  id,
  label,
  joining,
  domain,
  phrase,
  swatch,
  hue,
  count,
  collapsed,
  selected,
  hovered,
  tabStop,
  domainId,
  anchor,
  inArea,
  nested,
  quiet,
  onToggle,
  onSelect,
  onHover,
}: {
  id: string
  label: string
  /** read after it, quieter: the word that links it to each of its rows */
  joining?: string | undefined
  /** another Domain's: its icon before its name, a `Domain` tag after (`SceneGroup.domain`) */
  domain?: SceneGroup['domain']
  /** read on as many lines as it takes, not cut to one as a heading */
  phrase: boolean
  /** its hue before its name */
  swatch: boolean
  hue?: number
  /** none where the group counts nothing (`SceneGroup.uncounted`) */
  count: number | undefined
  collapsed: boolean
  selected: boolean
  hovered: boolean
  tabStop: boolean
  domainId: string
  anchor?: string
  /** listed under a Domain's row */
  inArea: boolean
  /** listed under a group it is drawn inside (`SceneGroup.within`) */
  nested: boolean
  /** listed quieter: what stands beside the Scene's own (`SceneGroup.quiet`) */
  quiet: boolean
  onToggle: () => void
  onSelect: () => void
  onHover: (id: string | null) => void
}) {
  const tint = hue === undefined ? undefined : moduleTint(hue)
  const name = joining ? `${label} ${joining}` : label
  return (
    <div
      role="treeitem"
      aria-expanded={!collapsed}
      aria-selected={selected}
      tabIndex={tabStop ? 0 : -1}
      data-index-row={id}
      data-tree-row=""
      data-comment-outline-inset=""
      {...commentTarget(anchor ?? id, label, domainId)}
      className={cn(
        ROW,
        phrase && 'h-auto min-h-7 py-[5px] leading-[18px]',
        'mt-1',
        inArea ? (nested ? 'pl-[30px]' : 'pl-[18px]') : nested ? 'pl-[18px]' : 'pl-1.5',
        selected ? 'bg-accent' : hovered ? 'bg-accent/60' : 'hover:bg-accent/40',
      )}
      onPointerEnter={(event) => {
        if (pointing.pointed(event.clientX, event.clientY)) onHover(id)
      }}
      onFocus={() => onHover(id)}
      onClick={onSelect}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={`${collapsed ? 'Open' : 'Close'} ${name}`}
        onClick={(event) => {
          event.stopPropagation()
          onToggle()
        }}
        className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
      >
        {collapsed ? (
          <ChevronRight className="h-3.5 w-3.5" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" />
        )}
      </button>
      {domain ? (
        <DomainIcon
          origin={domain.origin}
          {...(domain.svg ? { svg: domain.svg } : {})}
          className="h-3.5 w-3.5"
        />
      ) : (
        swatch && (
          <span
            aria-hidden
            className="h-2 w-2 shrink-0 rounded-[3px]"
            style={{ background: tint?.mark ?? 'var(--color-muted-foreground)' }}
          />
        )
      )}
      <span
        className={cn(
          'min-w-0 text-body font-semibold',
          !domain && 'flex-1',
          phrase ? 'break-words' : 'truncate',
          quiet && 'font-medium text-muted-foreground/80',
        )}
        style={{ color: tint?.text }}
      >
        {label}
        {joining && <span className="font-normal text-muted-foreground"> {joining}</span>}
      </span>
      {domain && (
        <Badge
          variant="outline"
          data-index-domain-tag=""
          className="mr-auto h-4 px-1.5 text-meta font-normal text-muted-foreground"
        >
          Domain
        </Badge>
      )}
      {count !== undefined && (
        <span className="shrink-0 text-meta tabular-nums text-muted-foreground">{count}</span>
      )}
    </div>
  )
}

function ItemRowView({
  row,
  fit,
  columns,
  selected,
  hovered,
  tabStop,
  domainId,
  onSelect,
  onHover,
}: {
  row: IndexItemRow
  /** how its name fits, once the rail is measured */
  fit?: NameFit | undefined
  /** the operations the list's marks are drawn from (`opColumns`) */
  columns: readonly RuleOp[]
  selected: boolean
  hovered: boolean
  tabStop: boolean
  domainId: string
  onSelect: () => void
  onHover: (id: string | null) => void
}) {
  const tone = TONE_TEXT[row.tone ?? 'node']
  const wrapped = fit !== undefined && fit.lines.length > 1
  const lines = fit?.lines ?? [nameOf(row)]
  const { icon } = row
  return (
    <div
      role="treeitem"
      aria-selected={selected}
      tabIndex={tabStop ? 0 : -1}
      data-index-row={row.id}
      data-tree-row=""
      data-comment-outline-inset=""
      {...commentTarget(row.anchor ?? row.id, row.label, row.anchorDomain ?? domainId)}
      title={row.title ?? (wrapped ? nameOf(row) : undefined)}
      data-index-quiet={row.quiet}
      data-index-faded={row.faded}
      data-index-absent={row.absent}
      className={cn(
        ROW,
        'group/row',
        wrapped && 'h-auto min-h-7 items-start py-1 leading-[18px]',
        row.quiet && !selected
          ? 'font-normal text-muted-foreground [&_svg]:opacity-60 [&_img]:opacity-60'
          : 'font-medium',
        row.faded && !selected && 'opacity-50 [&_svg]:grayscale [&_img]:grayscale',
        row.area
          ? row.nested
            ? 'pl-[52px]'
            : row.group
              ? 'pl-10'
              : 'pl-[22px]'
          : row.nested
            ? 'pl-10'
            : row.group
              ? 'pl-7'
              : 'pl-2.5',
        selected
          ? 'bg-accent text-foreground before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary'
          : hovered
            ? 'bg-accent/60'
            : 'hover:bg-accent/40',
      )}
      onPointerEnter={(event) => {
        // A row the list reflows under a still pointer is not hovered.
        if (pointing.pointed(event.clientX, event.clientY)) onHover(row.id)
      }}
      onFocus={() => onHover(row.id)}
      onClick={onSelect}
    >
      {icon?.domain ? (
        <DomainIcon
          origin={icon.domain.origin}
          {...(icon.domain.svg ? { svg: icon.domain.svg } : {})}
          className={cn(
            'h-3.5 w-3.5',
            wrapped && 'mt-0.5',
            // dashed, as its card's border: there, though not the Scene's own
            row.absent && 'outline-1 outline-offset-2 outline-dashed outline-muted-foreground/70',
          )}
        />
      ) : icon?.providers ? (
        <ProviderMarks
          providers={icon.providers}
          size={16}
          className={cn('-mx-px', wrapped && 'mt-px')}
        />
      ) : icon?.svg ? (
        <SchemaIcon
          svg={icon.svg}
          className={cn('h-3.5 w-3.5 shrink-0', wrapped && 'mt-0.5', tone)}
        />
      ) : blankIcon(icon) ? (
        // a function whose kind nothing tells wears no mark: its name still lines up
        <span aria-hidden className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <GlyphMark
          glyph={icon?.glyph ?? 'class'}
          title={icon?.title}
          className={cn('h-3.5 w-3.5', wrapped && 'mt-0.5', tone)}
        />
      )}
      {/* measured to fit, the name keeps its width and what follows it gives way */}
      <span
        data-index-name=""
        className={cn('flex min-w-0 flex-col', fit !== undefined && 'shrink-0')}
        {...(wrapped ? { 'data-index-lines': lines.length } : {})}
      >
        {lines.map((line, index) => (
          <span key={index} className="truncate">
            {index === 0 && row.lead && line.startsWith(row.lead) ? (
              <>
                <span className="text-muted-foreground">{row.lead}</span>
                {line.slice(row.lead.length)}
              </>
            ) : (
              line
            )}
          </span>
        ))}
      </span>
      {row.nameMark && (
        <GlyphMark
          {...row.nameMark}
          className={cn(
            '-ml-0.5 text-muted-foreground',
            row.nameMark.solid ? 'size-4' : 'size-3',
            wrapped && (row.nameMark.solid ? 'mt-px' : 'mt-[3px]'),
          )}
        />
      )}
      {row.sublabel && (
        <span
          className="min-w-0 shrink truncate text-meta font-normal text-muted-foreground"
          title={row.sublabel}
        >
          {row.sublabel}
        </span>
      )}
      {row.detail && fit?.detail && (
        <span
          className={cn(
            'shrink-0 text-meta font-normal text-muted-foreground opacity-0 group-hover/row:opacity-100 group-focus/row:opacity-100',
            (selected || hovered) && 'opacity-100',
          )}
        >
          {row.detail}
        </span>
      )}
      {row.ops && (
        <OpMarks
          ops={row.ops}
          columns={columns}
          held={row.opsHeld === true}
          className={cn('ml-auto', wrapped && 'mt-0.5')}
        />
      )}
      {row.state && (
        <span
          data-index-state={row.state.label}
          title={row.state.title}
          className={cn(
            'ml-auto inline-flex shrink-0 items-center gap-1.5 pl-2 text-meta font-normal',
            TONE_TEXT[row.state.tone ?? 'muted'],
          )}
        >
          {row.state.dot && (
            <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
          )}
          {row.state.label}
        </span>
      )}
      {row.emblem && (
        <EmblemMark
          emblem={row.emblem}
          className={cn(!row.ops && 'ml-auto', wrapped && 'mt-0.5')}
        />
      )}
    </div>
  )
}
