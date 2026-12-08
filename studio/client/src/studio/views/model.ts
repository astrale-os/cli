/**
 * The Views page's model: each View the Domain declares, as the screens people see; what each
 * screen uses of this Domain and of the others; what needs the builder's attention; and what
 * Studio cannot tell, said as such. Pure, and read only from what `viewsOf` reads: the Schema's
 * Views, their routes, and what their code reaches, read from source and never run.
 *
 * A page draws this model; another page could draw the same one (`./index.tsx`).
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
  ViewReachRead,
} from '@shared/contracts/schema'

import { definitionName } from '../inspector/calls'
import { classSelectionId } from '../inspector/model'
import { callableTargetOf } from '../inspector/target'
import { clicksFrom, nameWords, pageTitle } from '../lenses/pages'
import { classOfRead, type ViewFacts, viewsOf } from '../lenses/views'
import { domainName, originShort } from '../project/words'
import { definitionTarget, foreignCallableOf } from '../schema/definitions'
import { resolveClass } from '../schema/inheritance'

/** What a screen does with a thing: shows a Class, runs a Query, calls a callable, writes. */
export type UseKind = 'read' | 'query' | 'call' | 'mutation'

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
}

/** One screen of a View: a page its router declares, or the whole View read as one. */
export interface Screen {
  /** its id among the View's pages (`ViewPage.id`) */
  id: string
  name: string
  /** its path within the View; none for a View read as one screen */
  path?: string
  params: readonly string[]
  /** the screen the View opens on */
  start: boolean
  /** where the code declares it */
  site?: SourceSite
  /** what it uses, its layouts' included: this Domain's first, then each other's */
  uses: ScreenUse[]
  /**
   * The other Domains it uses that some screen of its View does not: what sets it apart. A Domain
   * every screen uses (the Kernel, through the layout) is the View's, not this screen's.
   */
  reaches: string[]
  /** the screens its links lead to, by id, with the words on the link when written */
  goesTo: { id: string; label?: string }[]
  /** the screens whose links lead to it, by id */
  from: string[]
}

/** Something to fix: a call no Schema declares, a route that serves nothing. */
export interface Notice {
  tone: 'error' | 'warning'
  title: string
  detail: string
  site?: SourceSite
}

/**
 * What Studio cannot tell, in words, with where in the code when the reading says: said once,
 * with how many places in the code say it when more than one does.
 */
export interface Untold {
  text: string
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
  screens: Screen[]
  attention: Notice[]
  untold: Untold[]
}

/** A callable of the Domain no screen calls. */
export interface Uncalled {
  key: string
  owner?: string
  name: string
  target: string
}

export interface ViewsModel {
  views: ViewScreens[]
  /**
   * The Domain's callables no screen calls; absent unless every View's code is read in full,
   * since one the reading cannot follow may call any of them
   */
  uncalled?: Uncalled[]
}

const words = (name: string) => nameWords(name).toLowerCase()

/** What reaches a View's or a page's code reads, keyed as a screen's uses key them. */
type Reached = Pick<ViewReachRead, 'calls' | 'reads' | 'definitions'>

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

function definitionUse(bundle: StudioSchemaBundle, use: ViewDefinitionUse): ScreenUse {
  const known = bundle.overlay.definitions.find(
    (definition) => definition.kind === use.kind && definition.id === use.id,
  )
  const domain = bundle.ir === null ? undefined : originShort(bundle.ir.domain)
  return {
    id: `${use.kind}:${use.id}`,
    kind: use.kind,
    // its plain name, as Behavior titles it: its id shows in its code alone
    name: definitionName(use.id, domain),
    ...(known ? { target: { lens: 'behavior', id: definitionTarget(use) } } : {}),
    sites: use.sites,
  }
}

function readUse(bundle: StudioSchemaBundle, read: ViewClassRead): ScreenUse {
  const domain = bundle.ir?.domain ?? bundle.domainId
  const ref = classOfRead(read.class, domain)
  const own = ref.origin === domain
  const known = resolveClass(bundle, ref) !== undefined
  return {
    id: `read:${ref.origin}:${ref.name}`,
    kind: 'read',
    name: ref.name,
    ...(own ? {} : { domain: { origin: ref.origin, name: domainName(ref.origin) } }),
    ...(known
      ? { target: { lens: 'structure', id: classSelectionId(ref, bundle.ir?.domain) } }
      : {}),
    sites: read.sites,
  }
}

const KIND_ORDER: Record<UseKind, number> = { read: 0, query: 1, call: 2, mutation: 3 }

/**
 * What some code uses, each thing once: this Domain's first, then each other Domain's by name;
 * within a Domain, what it shows, then what it runs, then what it changes.
 */
export function usesOf(bundle: StudioSchemaBundle, reached: readonly Reached[]): ScreenUse[] {
  const byId = new Map<string, ScreenUse>()
  const add = (use: ScreenUse) => {
    const held = byId.get(use.id)
    byId.set(use.id, held ? { ...held, sites: [...held.sites, ...use.sites] } : use)
  }
  for (const reach of reached) {
    for (const read of reach.reads) add(readUse(bundle, read))
    for (const use of reach.definitions) add(definitionUse(bundle, use))
    for (const call of reach.calls) add(callUse(bundle, call.key, call.sites))
  }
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

/** The page a View opens on: the one at `/`, else the first. */
function startOf(pages: readonly ViewPage[]): ViewPage | undefined {
  return pages.find((page) => page.path === '/') ?? pages[0]
}

/** A View's screens from its router: the one it opens on, then by clicks from it, then the rest. */
function routedScreens(bundle: StudioSchemaBundle, read: ViewPages): ScreenOnly[] {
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
  return order.map((page): ScreenOnly => {
    const framing = layouts.filter((layout) => layout.frames?.includes(page.path))
    const leaving = [page, ...framing].flatMap((each) => each.links)
    const goesTo = new Map<string, { id: string; label?: string }>()
    for (const link of leaving) {
      const target = byPath.get(link.to)
      if (target === undefined || target === page || goesTo.has(target.id)) continue
      goesTo.set(target.id, {
        id: target.id,
        ...(link.label === undefined ? {} : { label: link.label }),
      })
    }
    return {
      id: page.id,
      name: page === start && page.name === undefined ? 'Home' : pageTitle(page),
      path: page.path,
      params: page.params,
      start: page === start,
      site: { file: page.file, line: page.line },
      uses: usesOf(bundle, [page, ...framing]),
      goesTo: [...goesTo.values()],
      from: pages
        .filter((other) => other !== page && other.links.some((link) => link.to === page.path))
        .map((other) => other.id),
    }
  })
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
      title: 'No route serves it',
      detail: `It mounts at ${view.mount}, which no route of its frontend serves.`,
    })
  if (view.handshake === 'none')
    untold.push({
      text: 'What it reads: its route hands it no Kernel and no identity, so it reads on its own.',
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
        text: `What it shows and uses: ${why.charAt(0).toLowerCase()}${why.slice(1)}`,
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
      attention,
      untold: once(untold),
    }
  }
  for (const gap of reach.gaps) {
    if (gap.undeclared !== undefined)
      attention.push({
        tone: 'error',
        title: 'Not declared',
        detail: calledWords(gap.undeclared),
        site: site(gap),
      })
    else untold.push({ text: sentence(gap.reason), site: site(gap) })
  }
  for (const gap of reach.pages.gaps) untold.push({ text: sentence(gap.reason), site: site(gap) })
  if (reach.scope === 'frontend' && reach.sharedWith.length > 0)
    untold.push({
      text: `Which of it is this View’s: ${listWords(reach.sharedWith.map(nameWords))} ${reach.sharedWith.length === 1 ? 'starts' : 'start'} from the same code.`,
    })
  const routed = reach.pages.router !== 'none'
  const screens = routed
    ? routedScreens(bundle, reach.pages)
    : [
        {
          id: reach.pages.pages[0]?.id ?? '/',
          name,
          params: [],
          start: true,
          ...(reach.pages.pages[0] === undefined
            ? {}
            : { site: { file: reach.pages.pages[0].file, line: reach.pages.pages[0].line } }),
          uses: usesOf(bundle, [reach]),
          goesTo: [],
          from: [],
        },
      ]
  if (!routed)
    untold.push({
      text: 'Its screens: its code declares no route Studio reads, so it shows as one.',
    })
  // a link the reading could not follow, said with the screen that writes it
  else
    for (const page of reach.pages.pages) {
      const writer = screens.find((each) => each.id === page.id)?.name ?? pageTitle(page)
      for (const gap of page.unresolved)
        untold.push({ text: `${writer}: ${gap.reason}`, site: site(gap) })
    }
  return {
    view,
    name,
    source,
    read: routed ? 'router' : 'one',
    screens: withReaches(screens),
    attention,
    untold: once(untold),
  }
}

/** A screen as its own code says it, before the View's other screens set it apart. */
type ScreenOnly = Omit<Screen, 'reaches'>

/** Each screen with the other Domains it uses that some other screen does not. */
function withReaches(screens: readonly ScreenOnly[]): Screen[] {
  const domainsOf = (screen: ScreenOnly) =>
    new Set(screen.uses.flatMap((use) => (use.domain ? [use.domain.name] : [])))
  const each = screens.map(domainsOf)
  const everywhere = (name: string) => each.length > 1 && each.every((domains) => domains.has(name))
  return screens.map((screen, index) => ({
    ...screen,
    reaches: [...each[index]!].filter((name) => !everywhere(name)),
  }))
}

/** What Studio cannot tell, each thing once: the first place that says it, and how many do. */
function once(untold: readonly Untold[]): Untold[] {
  const byText = new Map<string, Untold>()
  for (const item of untold) {
    const known = byText.get(item.text)
    if (known === undefined) byText.set(item.text, { ...item })
    else known.places = (known.places ?? 1) + 1
  }
  return [...byText.values()]
}

/** A reason the reading gives, as a sentence: capitalised, ended. */
function sentence(reason: string): string {
  const text = reason.charAt(0).toUpperCase() + reason.slice(1)
  return /[.:!?`]$/.test(text) ? text : `${text}.`
}

function listWords(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/**
 * The Domain's own callables no screen calls: its functions, and the Methods its Classes declare
 * that run (not abstract). Said only when every View's code is read in full.
 */
function uncalledOf(
  bundle: StudioSchemaBundle,
  views: readonly ViewScreens[],
): Uncalled[] | undefined {
  const ir = bundle.ir
  if (ir === null || views.length === 0) return undefined
  const reads: ViewReachRead[] = []
  for (const each of views) {
    const reach = each.view.reach
    if (each.view.noCode !== undefined || reach === undefined || reach.status === 'unread')
      return undefined
    if (reach.status === 'read') {
      if (reach.gaps.length > 0 || reach.scope === 'frontend') return undefined
      reads.push(reach)
    }
  }
  if (reads.length === 0) return undefined
  const called = new Set(reads.flatMap((reach) => reach.calls.map((call) => call.key)))
  const uncalled: Uncalled[] = []
  for (const [name, callable] of Object.entries(ir.functions))
    if (!called.has(name))
      uncalled.push({ key: callable.name, name: nameWords(name), target: callableTargetOf(name) })
  for (const [owner, cls] of Object.entries(ir.classes))
    for (const [name, method] of Object.entries(cls.methods)) {
      const key = `${owner}.${name}`
      if (method.abstract || called.has(key)) continue
      uncalled.push({ key, owner, name: words(name), target: callableTargetOf(key) })
    }
  return uncalled.sort(
    (left, right) =>
      (left.owner ?? '').localeCompare(right.owner ?? '') || left.name.localeCompare(right.name),
  )
}

/** The Views page's model of a Domain: the entrypoint's View first, then the Schema's order. */
export function viewsModelOf(bundle: StudioSchemaBundle, anatomy?: DomainAnatomy): ViewsModel {
  const views = viewsOf(bundle, anatomy).map((view) => {
    // what the Schema says of it, where its route says nothing
    const description = view.description ?? bundle.ir?.views[view.slug]?.description
    return screensOf(bundle, description === undefined ? view : { ...view, description })
  })
  const uncalled = uncalledOf(bundle, views)
  return { views, ...(uncalled === undefined ? {} : { uncalled }) }
}
