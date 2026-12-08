/**
 * The Views lens's model: each View the Domain declares, as the screens people move between; the
 * frames (a menu) its router wraps round them; the sections its routes nest into; where each
 * screen's links lead; what each screen shows and changes, of this Domain and of the others; what
 * needs the builder's attention; and what Studio cannot tell, said as such. Pure, and read only
 * from what `viewsOf` reads: the Schema's Views, their routes, and what their code reaches, read
 * from source and never run.
 *
 * The canvas draws it (`./map`); the Inspector reads a screen, a link and a section from it.
 */

import type {
  DomainAnatomy,
  SourceGap,
  SourceSite,
  StudioSchemaBundle,
  ViewClassRead,
  ViewDefinitionUse,
  ViewPage,
  ViewPages,
} from '@shared/contracts/schema'

import { type IrClassRef, parseClassRefKey } from '@shared/schema/identity'

import { definitionName } from '../inspector/calls'
import { classSelectionId } from '../inspector/model'
import { callableTargetOf } from '../inspector/target'
import { behaviorModel, type ChangeVerb } from '../lenses/behavior'
import { clicksFrom, nameWords, pageTitle } from '../lenses/pages'
import { classOfRead, type ViewFacts, viewsOf } from '../lenses/views'
import { domainName, originShort } from '../project/words'
import { definitionTarget, foreignCallableOf } from '../schema/definitions'
import { resolveClass } from '../schema/inheritance'

/** What a screen does with a thing: shows a Class, runs a Query, calls a callable, writes. */
export type UseKind = 'read' | 'query' | 'call' | 'mutation'

/** What a Mutation a screen runs does, by its verb: the Classes or relationships it lands on. */
export interface ScreenChange {
  verb: ChangeVerb
  /** what it lands on, by name: a Class, or a relationship for a link */
  names: string[]
}

/** One thing a screen uses, of this Domain or of another. */
export interface ScreenUse {
  /** names it among a screen's uses */
  id: string
  kind: UseKind
  /** the Class a Method is declared on */
  owner?: string
  /** how it reads: a Class's name, a callable's or a definition's in words */
  name: string
  /** the Domain declaring it, when another Domain does */
  domain?: { origin: string; name: string }
  /** what opens it, on the lens that answers it; none where no Schema read declares it */
  target?: { lens: 'structure' | 'behavior'; id: string }
  /** where the code names it */
  sites: readonly SourceSite[]
  /** a read: the Class it shows */
  ref?: IrClassRef
  /** a read of a relationship: a path the screen walks between what it shows */
  relationship?: true
  /** a read: the definitions it reads through, in words */
  through?: string[]
  /** a Mutation: what its build changes, as the reading tells it */
  changes?: ScreenChange[]
  /** a Mutation whose changes the reading cannot tell in full: why, in one plain line */
  untold?: string
}

/** A link a screen's code writes to another screen of its View. */
export interface ScreenLink {
  /** the screen it leads to, by id among its View's screens */
  to: string
  /** the words on it, each once, as written; none where the code writes none */
  labels: string[]
  /** where the code writes it */
  sites: SourceSite[]
}

/**
 * One screen of a View: a page its router declares, or the whole View read as one. A frame is a
 * layout the router wraps round other screens (a menu, a guard): its links are on each of them.
 */
export interface Screen {
  /** its id among the View's pages (`ViewPage.id`) */
  id: string
  name: string
  /** its path within the View; none for a View read as one screen, or a frame */
  path?: string
  params: readonly string[]
  frame: boolean
  /** a frame's screens, by id */
  frames: string[]
  /** the screen the View opens on */
  start: boolean
  /** where the code declares it */
  site?: SourceSite
  /** the section of the View it belongs to, by id; none for the View's own */
  section?: string
  /** what its own code uses, a frame's aside: this Domain's first, then each other's */
  uses: ScreenUse[]
  /** where its own links lead */
  links: ScreenLink[]
  /** the screens and frames whose links lead to it, by id */
  from: string[]
  /**
   * The other Domains it uses that some screen of its View does not: what sets it apart. A Domain
   * every screen uses (the Kernel, through the layout) is the View's, not this screen's.
   */
  reaches: string[]
  /** what Studio cannot tell of it, each where the code says it: a link the code computes */
  unknowns: Untold[]
}

/**
 * Screens whose routes nest together: those a frame other than the View's own wraps, or those
 * whose paths share their first part (`/tickets`, `/tickets/new`).
 */
export interface Section {
  /** the frame's id, or the shared path */
  id: string
  name: string
  /** the path its screens share */
  path: string
  /** its screens, by id: its frame first */
  screens: string[]
}

/** Something to fix: a call no Schema declares, a route that serves nothing. */
export interface Notice {
  tone: 'error' | 'warning'
  /** what needs fixing, in a few words: `Ticket · merge · not declared` */
  label: string
  /** why, in one plain line, read on intent */
  hint: string
  site?: SourceSite
}

/**
 * What Studio cannot tell: what is unknown in a few words, and why in one plain line, read on
 * intent; with where in the code when the reading says. Said once, with how many places in the
 * code say it when more than one does.
 */
export interface Untold {
  /** `Reads · unknown`, `Link target unknown` */
  label: string
  hint: string
  site?: SourceSite
  places?: number
}

/** How a View's screens are known. */
export type ScreensRead =
  /** from its router's routes */
  | 'router'
  /** its code declares no route the reading knows: one screen */
  | 'one'
  /** its code is not read, or no code serves it */
  | 'none'

export interface ViewScreens {
  view: ViewFacts
  name: string
  /** where its code comes from */
  source: 'vite' | 'external' | 'inline' | 'none' | 'unknown'
  read: ScreensRead
  /** why it shows no screen, when none is read */
  why?: string
  /** its frames first, then its screens: the one it opens on, then by clicks from it */
  screens: Screen[]
  sections: Section[]
  attention: Notice[]
  /** what Studio cannot tell of the View as a whole; each screen says its own */
  untold: Untold[]
}

export interface ViewsModel {
  views: ViewScreens[]
}

const words = (name: string) => nameWords(name).toLowerCase()

function callUse(bundle: StudioSchemaBundle, key: string, sites: readonly SourceSite[]): ScreenUse {
  const foreign = foreignCallableOf(key)
  if (foreign !== undefined) {
    const declared = resolveClass(bundle, foreign.ref)?.methods[foreign.method] !== undefined
    return {
      id: `call:${key}`,
      kind: 'call',
      owner: foreign.ref.name,
      name: words(foreign.method),
      domain: { origin: foreign.ref.origin, name: domainName(foreign.ref.origin) },
      ...(declared ? { target: { lens: 'behavior', id: callableTargetOf(key) } } : {}),
      sites,
    }
  }
  const dot = key.lastIndexOf('.')
  const owner = dot < 0 ? undefined : key.slice(0, dot)
  const member = dot < 0 ? key : key.slice(dot + 1)
  const declared =
    owner === undefined
      ? bundle.ir?.functions[key] !== undefined
      : bundle.ir?.classes[owner]?.methods[member] !== undefined
  return {
    id: `call:${key}`,
    kind: 'call',
    ...(owner === undefined ? {} : { owner }),
    name: owner === undefined ? nameWords(member) : words(member),
    ...(declared ? { target: { lens: 'behavior', id: callableTargetOf(key) } } : {}),
    sites,
  }
}

/** A relationship's or a Class's selection id, by its name. */
function targetName(id: string): string {
  const token = id.slice(id.indexOf('.') + 1)
  return parseClassRefKey(token)?.name ?? token
}

/** What a Mutation changes, as Behavior reads its build; unknown where Behavior has no reading. */
function changesOf(bundle: StudioSchemaBundle, id: string): Pick<ScreenUse, 'changes' | 'untold'> {
  const mutation =
    bundle.ir === null ? undefined : behaviorModel(bundle).mutations.get(`mutation.${id}`)
  if (mutation === undefined)
    return { changes: [], untold: 'Studio has no reading of this mutation’s build.' }
  const changes = mutation.changes
    .filter((change) => change.consequence === undefined)
    .map((change): ScreenChange => ({
      verb: change.verb,
      names: (change.verb === 'link' || change.verb === 'unlink'
        ? change.relationships
        : change.nodes
      ).map(targetName),
    }))
  const [gap] = mutation.gaps
  return { changes, ...(gap === undefined ? {} : { untold: sentence(gap) }) }
}

function definitionUse(bundle: StudioSchemaBundle, use: ViewDefinitionUse): ScreenUse {
  const known = bundle.overlay.definitions.find(
    (definition) => definition.kind === use.kind && definition.id === use.id,
  )
  return {
    id: `${use.kind}:${use.id}`,
    kind: use.kind,
    // its plain name, as Behavior titles it: its id shows in its code alone
    name: plainName(bundle, use.id),
    ...(known ? { target: { lens: 'behavior', id: definitionTarget(use) } } : {}),
    sites: use.sites,
    ...(use.kind === 'mutation' ? changesOf(bundle, use.id) : {}),
  }
}

const plainName = (bundle: StudioSchemaBundle, id: string) =>
  definitionName(id, bundle.ir === null ? undefined : originShort(bundle.ir.domain))

function readUse(bundle: StudioSchemaBundle, read: ViewClassRead): ScreenUse {
  const domain = bundle.ir?.domain ?? bundle.domainId
  const ref = classOfRead(read.class, domain)
  const own = ref.origin === domain
  const cls = resolveClass(bundle, ref)
  const known = cls !== undefined
  return {
    id: `read:${ref.origin}:${ref.name}`,
    kind: 'read',
    name: ref.name,
    ref,
    ...(cls?.type === 'edge' ? { relationship: true as const } : {}),
    ...(own ? {} : { domain: { origin: ref.origin, name: domainName(ref.origin) } }),
    ...(known
      ? { target: { lens: 'structure', id: classSelectionId(ref, bundle.ir?.domain) } }
      : {}),
    sites: read.sites,
    ...(read.definitions.length > 0
      ? { through: read.definitions.map((id) => plainName(bundle, id)) }
      : {}),
  }
}

const KIND_ORDER: Record<UseKind, number> = { read: 0, query: 1, mutation: 2, call: 3 }

/** What reaches some code reads, keyed as a screen's uses key them. */
type Reached = Pick<ViewPage, 'calls' | 'reads' | 'definitions'>

/**
 * What some code uses, each thing once: this Domain's first, then each other Domain's by name;
 * within a Domain, what it shows, then what it runs, then what it changes, then what it calls.
 */
function usesOf(bundle: StudioSchemaBundle, reached: Reached): ScreenUse[] {
  const byId = new Map<string, ScreenUse>()
  const add = (use: ScreenUse) => {
    const held = byId.get(use.id)
    byId.set(use.id, held ? { ...held, sites: [...held.sites, ...use.sites] } : use)
  }
  for (const read of reached.reads) add(readUse(bundle, read))
  for (const use of reached.definitions) add(definitionUse(bundle, use))
  for (const call of reached.calls) add(callUse(bundle, call.key, call.sites))
  return [...byId.values()].sort(
    (left, right) =>
      Number(left.domain !== undefined) - Number(right.domain !== undefined) ||
      (left.domain?.name ?? '').localeCompare(right.domain?.name ?? '') ||
      KIND_ORDER[left.kind] - KIND_ORDER[right.kind] ||
      (left.owner ?? '').localeCompare(right.owner ?? '') ||
      left.name.localeCompare(right.name),
  )
}

/** A screen's uses, grouped by Domain in their order: this Domain's first, labelled `own`. */
export function byDomain(
  uses: readonly ScreenUse[],
): { domain?: ScreenUse['domain']; uses: ScreenUse[] }[] {
  const groups: { domain?: ScreenUse['domain']; uses: ScreenUse[] }[] = []
  for (const use of uses) {
    const last = groups.at(-1)
    if (last !== undefined && last.domain?.origin === use.domain?.origin) last.uses.push(use)
    else groups.push({ ...(use.domain ? { domain: use.domain } : {}), uses: [use] })
  }
  return groups
}

/** What a screen is for, by verb: shows, then each change, then calls. */
export type Intent = 'show' | ChangeVerb | 'call'

export const INTENT_ORDER: readonly Intent[] = [
  'show',
  'create',
  'update',
  'transition',
  'link',
  'unlink',
  'delete',
  'call',
]

/**
 * What a screen's code does, by verb, each with what it lands on by name: the Classes it shows
 * (the relationships it walks between them aside), what the Mutations it runs change, the
 * callables it calls. Only what the reading tells: a callable's effect is its own, read on
 * Behavior, and a Mutation's untold changes are said apart.
 */
export function intentsOf(uses: readonly ScreenUse[]): { verb: Intent; names: string[] }[] {
  const by = new Map<Intent, Set<string>>()
  const add = (verb: Intent, name: string) => {
    const names = by.get(verb) ?? new Set<string>()
    names.add(name)
    by.set(verb, names)
  }
  for (const use of uses) {
    if (use.kind === 'read' && use.relationship === undefined) add('show', use.name)
    else if (use.kind === 'call') add('call', use.owner ? `${use.owner} · ${use.name}` : use.name)
    for (const change of use.changes ?? []) for (const name of change.names) add(change.verb, name)
  }
  return INTENT_ORDER.flatMap((verb) => {
    const names = by.get(verb)
    return names === undefined ? [] : [{ verb, names: [...names] }]
  })
}

/** A link's words that say more than where it leads: `Tickets` on a link to Tickets says nothing. */
export function linkWords(link: ScreenLink, target: Pick<Screen, 'name'>): string[] {
  const name = target.name.toLowerCase()
  return link.labels.filter((label) => label.toLowerCase() !== name)
}

/** The page a View opens on: the one at `/`, else the first. */
function startOf(pages: readonly ViewPage[]): ViewPage | undefined {
  return pages.find((page) => page.path === '/') ?? pages[0]
}

/** Where some links lead among a View's screens, each target once, its words and sites merged. */
function linksOf(page: ViewPage, byPath: ReadonlyMap<string, ViewPage>): ScreenLink[] {
  const out = new Map<string, ScreenLink>()
  for (const link of page.links) {
    const target = byPath.get(link.to)
    if (target === undefined || target === page) continue
    const held = out.get(target.id) ?? { to: target.id, labels: [], sites: [] }
    if (link.label !== undefined && !held.labels.includes(link.label)) held.labels.push(link.label)
    held.sites.push(...link.sites)
    out.set(target.id, held)
  }
  return [...out.values()]
}

/** The first part of a path, when it is a word and not a parameter: `tickets` of `/tickets/$id`. */
function firstPart(path: string | undefined): string | undefined {
  const part = path?.split('/').find((each) => each !== '')
  return part === undefined || /^[$:*]/.test(part) ? undefined : part
}

/** The path some paths share, part by part: `/billing/invoices` of it and `/billing/invoices/$id`. */
function sharedPath(paths: readonly string[]): string {
  const split = paths.map((path) => path.split('/').filter((part) => part !== ''))
  const shared: string[] = []
  for (let at = 0; split.every((parts) => at < parts.length); at++) {
    const part = split[0]![at]!
    if (/^[$:*]/.test(part) || !split.every((parts) => parts[at] === part)) break
    shared.push(part)
  }
  return `/${shared.join('/')}`
}

/**
 * The sections a View's routes nest into. A frame that wraps some screens and not all (billing's
 * own menu) holds them; then screens whose paths share their first part, two or more, are one.
 * What holds every screen is the View, no section of it.
 */
function sectionsOf(screens: Screen[]): Section[] {
  const pages = screens.filter((screen) => !screen.frame)
  const placed = new Set<string>()
  const sections: Section[] = []
  const frames = screens
    .filter((screen) => screen.frame && screen.frames.length < pages.length)
    .sort((left, right) => left.frames.length - right.frames.length)
  for (const frame of frames) {
    const held = frame.frames.filter((id) => !placed.has(id))
    if (held.length === 0) continue
    for (const id of held) placed.add(id)
    const paths = pages.filter((page) => held.includes(page.id)).map((page) => page.path ?? '/')
    sections.push({
      id: frame.id,
      name:
        frame.name === 'Layout' ? nameWords(firstPart(sharedPath(paths)) ?? 'Layout') : frame.name,
      path: sharedPath(paths),
      screens: [frame.id, ...held],
    })
  }
  const byPart = new Map<string, Screen[]>()
  for (const page of pages) {
    const part = firstPart(page.path)
    if (part === undefined || placed.has(page.id)) continue
    byPart.set(part, [...(byPart.get(part) ?? []), page])
  }
  for (const [part, held] of byPart) {
    if (held.length < 2 || held.length === pages.length) continue
    const path = `/${part}`
    const index = held.find((page) => page.path === path || page.path === `${path}/`)
    sections.push({
      id: path,
      name: index?.name ?? nameWords(part),
      path,
      screens: held.map((page) => page.id),
    })
  }
  return sections
}

/**
 * A View's screens from its router: its frames, then the screen it opens on, then by clicks from
 * it, then the rest; each in its section.
 */
function routedScreens(
  bundle: StudioSchemaBundle,
  read: ViewPages,
): Pick<ViewScreens, 'screens' | 'sections'> {
  const pages = read.pages.filter((page) => !page.layout)
  const layouts = read.pages.filter((page) => page.layout)
  const start = startOf(pages)
  const clicks = start === undefined ? new Map<string, number>() : clicksFrom(read, start.path)
  const byPath = new Map(pages.map((page) => [page.path, page]))
  const order = [...pages].sort(
    (left, right) =>
      (clicks.get(left.path) ?? Infinity) - (clicks.get(right.path) ?? Infinity) ||
      left.path.localeCompare(right.path),
  )
  const screenOf = (page: ViewPage): Screen => {
    const links = linksOf(page, byPath)
    return {
      id: page.id,
      name: page === start && page.name === undefined ? 'Home' : pageTitle(page),
      ...(page.layout ? {} : { path: page.path }),
      params: page.params,
      frame: page.layout === true,
      frames: (page.frames ?? []).flatMap((path) => {
        const framed = byPath.get(path)
        return framed === undefined ? [] : [framed.id]
      }),
      start: page === start,
      site: { file: page.file, line: page.line },
      uses: usesOf(bundle, page),
      links,
      from: page.layout
        ? []
        : read.pages
            .filter((other) => other !== page && other.links.some((link) => link.to === page.path))
            .map((other) => other.id),
      reaches: [],
      unknowns: page.unresolved.map((gap) => ({ ...unknownOf(gap.reason), site: site(gap) })),
    }
  }
  const screens = withReaches([...layouts, ...order].map(screenOf))
  const sections = sectionsOf(screens)
  const sectionOf = new Map(
    sections.flatMap((section) => section.screens.map((id) => [id, section.id] as const)),
  )
  return {
    screens: screens.map((screen) => {
      const section = sectionOf.get(screen.id)
      return section === undefined ? screen : { ...screen, section }
    }),
    sections,
  }
}

/** Where a View's code comes from, as its route and its reading say. */
function sourceOf(view: ViewFacts): ViewScreens['source'] {
  if (view.kind === 'inline-html') return 'inline'
  if (view.kind === 'spa') return view.url !== undefined ? 'external' : 'vite'
  if (view.reach?.status === 'none' && !view.noCode) return 'none'
  return 'unknown'
}

const site = (gap: Pick<SourceGap, 'file' | 'line'>): SourceSite => ({
  file: gap.file,
  line: gap.line,
})

/** A callable the code names, in words: `Invoice · refund`, `Summarize`. */
function calledWords(key: string): string {
  const dot = key.lastIndexOf('.')
  return dot < 0 ? nameWords(key) : `${key.slice(0, dot)} · ${words(key.slice(dot + 1))}`
}

function screensOf(bundle: StudioSchemaBundle, view: ViewFacts): ViewScreens {
  const name = nameWords(view.slug)
  const source = sourceOf(view)
  const attention: Notice[] = []
  const untold: Untold[] = []
  if (view.drift === 'missing-impl' && view.mount !== undefined)
    attention.push({
      tone: 'warning',
      label: 'Route · missing',
      hint: `It mounts at ${view.mount}, which no route of its frontend serves.`,
    })
  if (view.handshake === 'none')
    untold.push({
      label: 'Reads · unknown',
      hint: 'Its route gives it no Kernel and no identity, so it fetches what it shows itself.',
    })
  const reach = view.reach
  if (view.noCode !== undefined || reach === undefined || reach.status !== 'read') {
    const why =
      view.noCode === 'published'
        ? 'A Publication doesn’t publish its Views’ code.'
        : view.noCode === 'instance'
          ? 'This deployment doesn’t publish its Views’ code.'
          : reach === undefined
            ? 'Studio can’t show this View’s code yet.'
            : reach.status === 'read'
              ? undefined
              : reach.reason
    if (reach?.status !== 'none' && why !== undefined)
      untold.push({
        label: 'Uses · unknown',
        hint: why,
        ...(reach?.status === 'unread' && reach.file !== undefined
          ? { site: { file: reach.file, line: reach.line ?? 1 } }
          : {}),
      })
    return {
      view,
      name,
      source,
      read: 'none',
      ...(why === undefined ? {} : { why }),
      screens: [],
      sections: [],
      attention,
      untold: once(untold),
    }
  }
  for (const gap of reach.gaps) {
    if (gap.undeclared !== undefined)
      attention.push({
        tone: 'error',
        label: `${calledWords(gap.undeclared)} · not declared`,
        hint: 'No Schema declares it, so the call fails.',
        site: site(gap),
      })
    else untold.push({ ...unknownOf(gap.reason), site: site(gap) })
  }
  for (const gap of reach.pages.gaps) untold.push({ ...unknownOf(gap.reason), site: site(gap) })
  if (reach.scope === 'frontend' && reach.sharedWith.length > 0)
    untold.push({
      label: 'Own code · unknown',
      hint: `${listWords(reach.sharedWith.map(nameWords))} ${reach.sharedWith.length === 1 ? 'starts' : 'start'} from the same code, so which part is this View’s isn’t known.`,
    })
  if (reach.pages.router !== 'none')
    return {
      view,
      name,
      source,
      read: 'router',
      ...routedScreens(bundle, reach.pages),
      attention,
      untold: once(untold),
    }
  const [only] = reach.pages.pages
  untold.push({
    label: 'Screens · unknown',
    hint: 'Its code declares no route Studio reads, so it shows as one screen.',
  })
  return {
    view,
    name,
    source,
    read: 'one',
    screens: [
      {
        id: only?.id ?? '/',
        name,
        params: [],
        frame: false,
        frames: [],
        start: true,
        ...(only === undefined ? {} : { site: { file: only.file, line: only.line } }),
        uses: usesOf(bundle, reach),
        links: [],
        from: [],
        reaches: [],
        unknowns: [],
      },
    ],
    sections: [],
    attention,
    untold: once(untold),
  }
}

/**
 * Each screen with the other Domains it uses that some other screen does not; a frame's are its
 * own, on every screen it frames.
 */
function withReaches(screens: readonly Screen[]): Screen[] {
  const domainsOf = (screen: Screen) =>
    new Set(screen.uses.flatMap((use) => (use.domain ? [use.domain.name] : [])))
  const pages = screens.filter((screen) => !screen.frame).map(domainsOf)
  const everywhere = (name: string) =>
    pages.length > 1 && pages.every((domains) => domains.has(name))
  return screens.map((screen) => ({
    ...screen,
    reaches: [...domainsOf(screen)].filter((name) => screen.frame || !everywhere(name)),
  }))
}

/** What Studio cannot tell, each thing once: the first place that says it, and how many do. */
function once(untold: readonly Untold[]): Untold[] {
  const byWords = new Map<string, Untold>()
  for (const item of untold) {
    const key = `${item.label}\n${item.hint}`
    const known = byWords.get(key)
    if (known === undefined) byWords.set(key, { ...item })
    else known.places = (known.places ?? 1) + (item.places ?? 1)
  }
  return [...byWords.values()]
}

/** A reason the reading gives, as a sentence: capitalised, ended. */
function sentence(reason: string): string {
  const text = reason.charAt(0).toUpperCase() + reason.slice(1)
  return /[.:!?`]$/.test(text) ? text : `${text}.`
}

/** What a shell-react hook whose target is unknown runs, as a builder names it. */
const TARGET_WORDS: Readonly<Record<string, string>> = {
  useAction: 'Call',
  useMutation: 'Mutation',
  useQuery: 'Query',
  preload: 'Query',
  queryRefresh: 'Query',
}

/** What a shell-react hook whose calls the reading does not interpret reaches. */
const HOOK_UNKNOWNS: Readonly<Record<string, { label: string; hint: string }>> = {
  useKernel: {
    label: 'Kernel calls · unknown',
    hint: 'It talks to the Kernel directly, which Studio doesn’t read.',
  },
  useKernelClient: {
    label: 'Kernel calls · unknown',
    hint: 'It talks to the Kernel directly, which Studio doesn’t read.',
  },
  useDynamicDomain: {
    label: 'Domain · unknown',
    hint: 'It picks a Domain while it runs, which Studio can’t tell.',
  },
  useDynamicObject: {
    label: 'Object · unknown',
    hint: 'It picks what it reads while it runs, which Studio can’t tell.',
  },
}

/**
 * What a reading's gap leaves unknown, in a few words, and why in one plain line. A gap the
 * reading words in a way this does not know keeps its own words as the line.
 */
function unknownOf(reason: string): { label: string; hint: string } {
  const handed = /^(?:calls|hands) `(\w+)`/.exec(reason)?.[1]
  if (handed !== undefined && /\b(?:target|parameter)\b/.test(reason)) {
    const what = TARGET_WORDS[handed] ?? 'Call'
    return {
      label: `${what} · unknown`,
      hint: `Which ${what.toLowerCase()} it runs is decided in code Studio doesn’t follow.`,
    }
  }
  if (reason.startsWith('names a callable through a key'))
    return {
      label: 'Call · unknown',
      hint: 'What it calls is named in code Studio doesn’t follow.',
    }
  if (reason.startsWith('names a callable of the dependency'))
    return {
      label: 'Call · unknown',
      hint: 'It calls another Domain in a way Studio doesn’t follow.',
    }
  const shared = /^names `([^`]+)`, which more than one Domain/.exec(reason)?.[1]
  if (shared !== undefined)
    return {
      label: 'Call · unknown',
      hint: `Several Domains it depends on declare ${calledWords(shared)}: whose it calls isn’t known.`,
    }
  // what the behavior data says it cannot tell of a View's code
  if (reason.startsWith('calls something the reading cannot tell'))
    return {
      label: 'Calls · unknown',
      hint: 'It calls something, or loads code, Studio can’t read.',
    }
  if (/^reads .+ by a computed name$/.test(reason))
    return {
      label: 'Call · unknown',
      hint: 'What it calls is named in code Studio doesn’t follow.',
    }
  if (/^(?:hands|stores|returns) (?!`)/.test(reason))
    return {
      label: 'Calls · unknown',
      hint: 'It hands what it calls to code Studio doesn’t follow.',
    }
  if (reason.startsWith('reads through'))
    return { label: 'Read · unknown', hint: 'Which Class it shows is decided in code.' }
  const unread = /^uses `(\w+)`, whose calls/.exec(reason)?.[1]
  if (unread !== undefined)
    return (
      HOOK_UNKNOWNS[unread] ?? {
        label: 'Calls · unknown',
        hint: 'It calls through a hook whose target Studio doesn’t read.',
      }
    )
  if (reason.startsWith('uses the namespace'))
    return { label: 'Uses · unknown', hint: 'It uses a whole module, so all of it counts as used.' }
  if (reason.startsWith('declares a definition whose id'))
    return { label: 'Query or mutation · unknown', hint: 'Its name is computed in code.' }
  if (reason.startsWith('declares a route whose path'))
    return {
      label: 'Route · unknown',
      hint: 'Its path is computed in code, so its screen isn’t shown.',
    }
  if (reason.startsWith('its pages could not be read'))
    return { label: 'Screens · unknown', hint: 'Studio couldn’t read its routes.' }
  if (reason.startsWith('links to a page the code computes'))
    return { label: 'Link target unknown', hint: 'Where the link leads is computed in code.' }
  const to = /^links to `([^`]+)`, which names no page read/.exec(reason)?.[1]
  if (to !== undefined)
    return {
      label: 'Link target unknown',
      hint: `The link leads to ${to}, which is none of the screens Studio read.`,
    }
  if (
    /^(?:imports|re-exports|loads|runs an inline|is an entry module|declares a Vite alias)/.test(
      reason,
    )
  )
    return { label: 'Code · unknown', hint: 'Part of its code is out of Studio’s reach.' }
  if (reason.startsWith('the reading cannot read this code'))
    return { label: 'Code · unknown', hint: 'Studio couldn’t read this file.' }
  return { label: 'Code · unknown', hint: sentence(reason) }
}

function listWords(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** The Views lens's model of a Domain: the entrypoint's View first, then the Schema's order. */
export function viewsModelOf(bundle: StudioSchemaBundle, anatomy?: DomainAnatomy): ViewsModel {
  const views = viewsOf(bundle, anatomy).map((view) => {
    // what the Schema says of it, where its route says nothing
    const description = view.description ?? bundle.ir?.views[view.slug]?.description
    return screensOf(bundle, description === undefined ? view : { ...view, description })
  })
  return { views }
}
