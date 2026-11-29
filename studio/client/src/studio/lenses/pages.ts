/**
 * Views lens: what people see, page by page. A View is a card, the door; every page its router
 * declares is a card after it: what its code calls it, its path, what it reads, and what it can
 * do, by the Class it does it to. An arrow from one page to another is a link its code writes,
 * with the words on it when it writes them.
 *
 * - The canvas reads left to right by how far a page is from the door: the View, the page it
 *   opens on, the pages one click away, two, and last the pages no link read leads to. A link
 *   of a layout counts from every page it frames.
 * - A page's card reads the same from the middle zoom in: its rows are what it is read for.
 * - A layout — a route that frames the pages under it — stands with the View, said to be on the
 *   pages it frames; its links are the ways in from each of them, drawn faint so they never
 *   drown the journeys. One that reaches nothing and leads nowhere is not drawn.
 * - A View whose frontend declares no route the reading knows is one page: its own card says
 *   everything its code reaches. Nothing is guessed from a folder's layout.
 * - Several Views are framed apart, each by its name. A View whose code is not read is its card
 *   alone, which says why.
 * - A card keeps the ids of what it reaches: its actions are the Behavior lens's functions and
 *   its reads the Queries, so the Inspector opens each from a page.
 *
 * Read from what the Domain's sources say of each View's code (`ViewReachRead.pages`), never run.
 */

import type {
  DomainAnatomy,
  IrClass,
  StudioSchemaBundle,
  ViewPage,
  ViewPages,
  ViewRouter,
} from '@shared/contracts/schema'

import { publicationOf } from '@shared/contracts/versions'
import { parseClassRefKey } from '@shared/schema/identity'

import {
  type LensOption,
  listed,
  type Scene,
  type SceneBadge,
  type SceneBand,
  type SceneFold,
  type SceneGroup,
  type SceneLink,
  type SceneNode,
  type SceneRow,
} from '../scene/types'
import { classOfRead, type Reachable, VIEW_KIND, type ViewFacts, viewPlace, viewsOf } from './views'

export const VIEWS_OPTIONS: LensOption[] = []

/** How many names a card's row lists before counting the rest. */
const NAMES_SHOWN = 3

/** How each way of declaring pages is said, after "read from". */
export const ROUTER_WORDS: Record<ViewRouter, string> = {
  'tanstack-file': 'its router, a route per file',
  'tanstack-code': 'its router, routes built in code',
  'react-router': 'its router',
  none: 'no route declaration',
}

/** The selection target of a page: `page.<view>:<its id among the View's pages>`. */
export const pageId = (slug: string, page: string) => `page.${slug}:${page}`

/** The View and the page a selection target names. */
export function parsePageId(id: string): { slug: string; page: string } | undefined {
  if (!id.startsWith('page.')) return undefined
  const rest = id.slice('page.'.length)
  const at = rest.indexOf(':')
  return at < 0 ? undefined : { slug: rest.slice(0, at), page: rest.slice(at + 1) }
}

/** What a component's name says it is, never what it is about: `InvoicesPage` is about invoices. */
const ROLE = /^(component|page|view|route|screen)$/i

/**
 * A name its code writes as one word (`NewIssue`), in words: `New issue`. Without the role it
 * ends in (`ProjectsView` reads `Projects`), where that leaves a name.
 */
export function nameWords(name: string): string {
  const all = name.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|[\s_-]+/u).filter(Boolean)
  while (all.length > 1 && ROLE.test(all.at(-1)!)) all.pop()
  return all
    .map((word, index) =>
      index === 0
        ? word.charAt(0).toUpperCase() + word.slice(1)
        : /^[A-Z0-9]+$/.test(word)
          ? word
          : word.toLowerCase(),
    )
    .join(' ')
}

/**
 * What a page is called: what its code calls the component it renders, in words, else its path;
 * a layout with no name of its own, `Layout`.
 */
export function pageTitle(page: Pick<ViewPage, 'path' | 'layout' | 'name'>): string {
  if (page.name !== undefined) return nameWords(page.name)
  return page.layout ? 'Layout' : page.path
}

/**
 * What a page's card says after its name: its path, when its name is not it; for a layout, how
 * many of the View's `pages` it frames.
 */
export function pagePlace(
  page: Pick<ViewPage, 'path' | 'layout' | 'name' | 'frames'>,
  pages: number,
): string | undefined {
  if (page.layout) {
    const framed = page.frames?.length ?? 0
    return framed >= pages ? 'on every page' : `on ${framed} ${framed === 1 ? 'page' : 'pages'}`
  }
  return page.name === undefined ? undefined : page.path
}

/** A View's pages, when its code is read. */
export function pagesOf(view: Pick<ViewFacts, 'reach'>): ViewPages | undefined {
  return view.reach?.status === 'read' ? view.reach.pages : undefined
}

/** A Class as a card names it: its own name, whichever Domain declares it. */
const className = (key: string) => parseClassRefKey(key)?.name ?? key

/** The last word of a definition's id: `issues.issue.page` reads `page`. */
const shortId = (id: string) => id.split('.').at(-1) ?? id

/** Whether a page's own code reaches `what`: calls the function, reads the Class, uses the definition. */
export function pageReaches(
  page: Pick<ViewPage, 'calls' | 'reads' | 'definitions'>,
  what: Reachable,
  domain: string,
): boolean {
  if (what.kind === 'function') return page.calls.some((call) => call.key === what.key)
  if (what.kind === 'definition')
    return page.definitions.some((use) => use.kind === what.definition && use.id === what.id)
  return page.reads.some((read) => {
    const ref = classOfRead(read.class, domain)
    return ref.origin === what.origin && ref.name === what.name
  })
}

export interface PageActions {
  /** the Class the Methods are declared on; none for the Domain's own functions */
  owner?: string
  /** each callable's key (`Issue.assign`, `summarize`) and the name a row reads */
  calls: { key: string; name: string }[]
}

/** What a page can do, by the Class it does it to: the largest first, the Domain's functions last. */
export function actionsOf(page: Pick<ViewPage, 'calls'>): PageActions[] {
  const byOwner = new Map<string, PageActions>()
  for (const { key } of page.calls) {
    const dot = key.indexOf('.')
    const owner = dot < 0 ? undefined : key.slice(0, dot)
    const held = byOwner.get(owner ?? '') ?? { ...(owner ? { owner } : {}), calls: [] }
    held.calls.push({ key, name: dot < 0 ? key : key.slice(dot + 1) })
    byOwner.set(owner ?? '', held)
  }
  return [...byOwner.values()].sort(
    (left, right) =>
      Number(left.owner === undefined) - Number(right.owner === undefined) ||
      right.calls.length - left.calls.length ||
      (left.owner ?? '').localeCompare(right.owner ?? ''),
  )
}

/** A callable's name as an action reads: `addComment` is `add comment`. */
export const actionWords = (name: string) => nameWords(name).toLowerCase()

/**
 * A card's rows for what some code reaches: the things it reads, then what it does to each Class,
 * then what else it uses. A relationship read is how a thing is reached, not a thing a reader
 * looks for: a card names the Node Classes.
 */
function rowsOf(
  id: string,
  reach: Pick<ViewPage, 'calls' | 'reads' | 'definitions'>,
  isThing: (key: string) => boolean,
): SceneRow[] {
  const rows: SceneRow[] = []
  const things = reach.reads.filter((read) => isThing(read.class))
  if (things.length > 0)
    rows.push({
      id: `${id}#reads`,
      label: 'reads',
      detail: listed(
        things.map((read) => className(read.class)),
        NAMES_SHOWN,
      ),
    })
  for (const { owner, calls } of actionsOf(reach))
    rows.push({
      id: `${id}#${owner ?? 'functions'}`,
      label: owner ?? 'does',
      detail: listed(
        calls.map((call) => actionWords(call.name)),
        NAMES_SHOWN,
      ),
    })
  const mutations = reach.definitions.filter((use) => use.kind === 'mutation')
  if (mutations.length > 0)
    rows.push({
      id: `${id}#mutations`,
      label: 'mutations',
      detail: listed(
        mutations.map((use) => shortId(use.id)),
        NAMES_SHOWN,
      ),
    })
  return rows
}

/** What a card's search matches of what its code reaches. */
const keywordsOf = (reach: Pick<ViewPage, 'calls' | 'reads' | 'definitions'>) => [
  ...reach.calls.map((call) => call.key),
  ...reach.definitions.map((use) => use.id),
  ...reach.reads.map((read) => className(read.class)),
]

const untoldBadge = (count: number, what: string, title: string): SceneBadge[] =>
  count === 0
    ? []
    : [{ label: `${count} ${what}${count === 1 ? '' : 's'} can’t be told`, tone: 'warning', title }]

/** The columns the canvas reads in: the View and its layouts, then its pages by distance. */
const COLUMN = { view: 0, first: 1 } as const

/**
 * How far each page is from the page the View opens on, in links: that page 0, the pages it
 * links to 1, and so on. A layout's links count from every page it frames. A page no link read
 * leads to has no distance.
 */
export function clicksFrom(read: ViewPages, start: string): Map<string, number> {
  const pages = read.pages.filter((page) => !page.layout)
  const layouts = read.pages.filter((page) => page.layout)
  const leaving = (path: string) => [
    ...(pages.find((page) => page.path === path)?.links ?? []),
    ...layouts.filter((layout) => layout.frames?.includes(path)).flatMap((layout) => layout.links),
  ]
  const distance = new Map([[start, 0]])
  const queue = [start]
  while (queue.length > 0) {
    const from = queue.shift()!
    for (const link of leaving(from)) {
      if (distance.has(link.to) || !pages.some((page) => page.path === link.to)) continue
      distance.set(link.to, distance.get(from)! + 1)
      queue.push(link.to)
    }
  }
  return distance
}

/** Whether a page's code reaches nothing of the Domain and writes no link. */
const saysNothing = (page: ViewPage) =>
  page.calls.length + page.reads.length + page.definitions.length === 0 &&
  page.links.length + page.unresolved.length === 0

/** The page a View opens on: the one at `/`. */
const startOf = (read: ViewPages) =>
  read.pages.find((page) => !page.layout && page.path === '/')?.path

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six']

/** What a column of pages `clicks` from the door is headed. */
function bandLabel(clicks: number): string {
  if (clicks === 0) return 'Opens on'
  const count = NUMBER_WORDS[clicks] ?? String(clicks)
  return `${count} ${clicks === 1 ? 'click' : 'clicks'} away`
}

/** The View's own card: the door. With no page read, it says why, or all its code reaches. */
function viewNode(
  view: ViewFacts,
  read: ViewPages | undefined,
  isThing: (key: string) => boolean,
  group: string | undefined,
  ranked: boolean,
): SceneNode {
  const kind = VIEW_KIND[view.kind]
  const place = viewPlace(view)
  // a View with no route is one page: its card holds what a page's would
  const whole = read?.router === 'none' ? read.pages[0] : undefined
  const rows = whole ? rowsOf(view.id, whole, isThing) : []
  const reach = view.reach
  const gaps = reach?.status === 'read' ? reach.gaps : []
  return {
    id: view.id,
    kind: 'view',
    shape: 'card',
    label: view.slug,
    ...(place === undefined ? {} : { sublabel: place }),
    ...(group ? { group } : {}),
    ...(ranked ? { column: COLUMN.view } : {}),
    icon: { glyph: 'view' },
    tone: 'view',
    badges: [
      ...(view.entrypoint
        ? [
            {
              label: 'entrypoint',
              tone: 'view' as const,
              title: 'The View this Domain opens first',
            },
          ]
        : []),
      ...(kind ? [{ label: kind, tone: 'muted' as const }] : []),
      ...(whole
        ? [
            read!.gaps.length > 0
              ? {
                  label: 'pages not read',
                  tone: 'warning' as const,
                  title: read!.gaps.map((gap) => gap.reason).join('\n'),
                }
              : {
                  label: 'one page',
                  tone: 'muted' as const,
                  outline: true,
                  title: 'Its frontend declares no route the Studio knows: it is read as one page',
                },
          ]
        : []),
      ...(view.published
        ? [
            {
              label: 'declared only',
              tone: 'muted' as const,
              outline: true,
              title: 'A published bundle holds its Schema alone: no View code comes with it',
            },
          ]
        : reach === undefined || reach.status === 'unread'
          ? [
              {
                label: 'code not read',
                tone: 'warning' as const,
                title: reach?.reason ?? 'The Studio does not read this View’s code.',
              },
            ]
          : reach.status === 'none'
            ? [
                {
                  label: 'no code found',
                  tone: 'muted' as const,
                  outline: true,
                  title: reach.reason,
                },
              ]
            : []),
      ...untoldBadge(
        gaps.length,
        'place',
        gaps.map((gap) => `${gap.file}:${gap.line}: ${gap.reason}`).join('\n'),
      ),
    ],
    ...(view.description === undefined ? {} : { note: view.description }),
    ...(rows.length > 0 ? { rows, rowsAlways: true as const } : {}),
    keywords: [
      ...(view.description === undefined ? [] : [view.description]),
      ...(kind === undefined ? [] : [kind]),
      ...(view.entrypoint ? ['entrypoint'] : []),
      ...(whole ? keywordsOf(whole) : []),
    ],
  }
}

function pageNode(
  view: ViewFacts,
  page: ViewPage,
  read: ViewPages,
  isThing: (key: string) => boolean,
  group: string | undefined,
  column: number | undefined,
): SceneNode {
  const id = pageId(view.slug, page.id)
  const rows = rowsOf(id, page, isThing)
  const place = pagePlace(page, read.pages.filter((each) => !each.layout).length)
  return {
    id,
    kind: page.layout ? 'layout' : 'page',
    shape: 'card',
    label: pageTitle(page),
    ...(place === undefined ? {} : { sublabel: place }),
    ...(group ? { group } : {}),
    ...(column === undefined ? {} : { column }),
    icon: { glyph: 'view' },
    tone: page.layout ? 'muted' : 'view',
    badges: untoldBadge(
      page.unresolved.length,
      'link',
      'Links whose target the code computes, or that name no page read',
    ),
    ...(rows.length > 0 ? { rows, rowsAlways: true as const } : {}),
    keywords: [page.path, ...(page.name === undefined ? [] : [page.name]), ...keywordsOf(page)],
  }
}

export function projectViews(
  bundle: StudioSchemaBundle,
  _options: unknown,
  _focus?: unknown,
  anatomy?: DomainAnatomy,
): Scene {
  const ir = bundle.ir
  const views = ir ? viewsOf(bundle, anatomy) : []
  const framed = views.length > 1
  // a Class the Schema knows as a relationship is no thing; one it does not know reads as one
  const isThing = (key: string) =>
    (ir?.classes[key] ?? (ir?.importedClassesByKey as Record<string, IrClass> | undefined)?.[key])
      ?.type !== 'edge'
  const nodes: SceneNode[] = []
  const links: SceneLink[] = []
  const groups: SceneGroup[] = []
  const folded: SceneFold[] = []
  // The canvas reads in columns as soon as one View has pages; every card is then ranked.
  const ranked = views.some((view) => {
    const read = pagesOf(view)
    return read !== undefined && read.router !== 'none'
  })
  let deepest = 0
  let orphans = false
  /** Pages no link leads to, to place once the deepest column is known. */
  const unreached: SceneNode[] = []

  for (const view of views) {
    const read = pagesOf(view)
    const group = framed ? `views.${view.slug}` : undefined
    if (group) groups.push({ id: group, label: view.slug })
    nodes.push(viewNode(view, read, isThing, group, ranked))
    if (read === undefined || read.router === 'none') continue

    const start = startOf(read)
    const clicks = start === undefined ? new Map<string, number>() : clicksFrom(read, start)
    for (const page of read.pages) {
      // a layout that reaches nothing and leads nowhere has nothing to say on the canvas: the
      // View's own page still lists it
      if (page.layout && saysNothing(page)) continue
      const distance = page.layout ? undefined : clicks.get(page.path)
      const node = pageNode(
        view,
        page,
        read,
        isThing,
        group,
        page.layout ? COLUMN.view : distance === undefined ? undefined : COLUMN.first + distance,
      )
      nodes.push(node)
      if (!page.layout && distance === undefined) unreached.push(node)
      else if (distance !== undefined) deepest = Math.max(deepest, distance)

      const from = pageId(view.slug, page.id)
      for (const link of page.links) {
        const target = read.pages.find((each) => !each.layout && each.path === link.to)
        links.push({
          id: `goes.${from}→${link.to}`,
          kind: 'link',
          // a click on the arrow goes where it leads
          opens: pageId(view.slug, link.to),
          label: link.label ?? '',
          name: `${pageTitle(page)} → ${target ? pageTitle(target) : link.to}`,
          ...(group ? { group } : {}),
          from: { nodes: [from] },
          to: { nodes: [pageId(view.slug, link.to)] },
          directed: true,
          tone: 'view',
          // a layout's links are the ways in from everywhere: faint until lit
          ...(page.layout ? { ambient: true } : {}),
        })
      }
    }
    if (start !== undefined)
      links.push({
        id: `opens.${view.id}`,
        kind: 'link',
        opens: pageId(view.slug, start),
        label: 'opens on',
        name: `${view.slug} opens on ${pageTitle(read.pages.find((page) => !page.layout && page.path === start)!)}`,
        ...(group ? { group } : {}),
        from: { nodes: [view.id] },
        to: { nodes: [pageId(view.slug, start)] },
        directed: true,
        tone: 'view',
      })
    if (read.gaps.length > 0)
      folded.push({
        label: framed ? `Routes of ${view.slug} not read` : 'Routes not read',
        count: read.gaps.length,
        reason: 'their path is computed',
      })
  }
  // The pages no link read leads to stand last, apart from every journey.
  for (const node of unreached) node.column = COLUMN.first + deepest + 1
  orphans = unreached.length > 0

  const bands: SceneBand[] = ranked
    ? [
        { column: COLUMN.view, label: views.length === 1 ? 'View' : 'Views' },
        ...Array.from({ length: deepest + 1 }, (_, clicks) => ({
          column: COLUMN.first + clicks,
          label: bandLabel(clicks),
        })),
        ...(orphans
          ? [{ column: COLUMN.first + deepest + 1, label: 'No link read leads here' }]
          : []),
      ]
    : []
  const shape = nodes
    .map((node) =>
      [
        node.id,
        node.label,
        node.sublabel,
        node.column,
        node.note,
        ...(node.badges ?? []).map((badge) => badge.label),
        ...(node.rows ?? []).map((row) => `${row.label}=${row.detail}`),
      ].join('|'),
    )
    .concat(links.map((link) => `${link.id}|${link.label}`))
    .join('\n')
  return {
    key: `views:${bundle.domainId}:${bundle.renderFingerprint}:${nodes.length}:${links.length}:${hash(shape)}`,
    nodes,
    links,
    groups,
    folded,
    // an arrow each way between two pages reads what the links say, never a count
    trunkLabel: 'labels',
    // ranked, the pages of one distance are a list, and the links between two lists one band
    ...(bands.length > 0 ? { bands, lines: 'ribbons' as const } : {}),
    ...(nodes.length === 0
      ? {
          empty: publicationOf(bundle.domainId)
            ? 'The published Schema declares no View.'
            : 'This Domain declares no View: nothing here is shown to people.',
        }
      : {}),
  }
}

/** A short, stable mark of a text: the Scene's key changes when what its cards say does. */
function hash(text: string): string {
  let value = 0
  for (let index = 0; index < text.length; index += 1)
    value = (Math.imul(value, 31) + text.charCodeAt(index)) | 0
  return (value >>> 0).toString(36)
}
