/**
 * A View's pages, as the server reads them from its frontend's router: how each is named, how far
 * each is from the page the View opens on, and what its own code reaches; and the selection
 * targets of a page, a section of pages and a link between them. The Views lens (`../views`) and
 * the Inspector read them.
 *
 * Read from what the Domain's sources say of each View's code (`ViewReachRead.pages`), never run.
 */

import type { ViewPage, ViewPages } from '@shared/contracts/schema'

import { counted } from '../project/words'
import { classOfRead, type Reachable, type ViewFacts } from './views'

/** The selection target of a page: `page.<view>:<its id among the View's pages>`. */
export const pageId = (slug: string, page: string) => `page.${slug}:${page}`

/** The View and the page a selection target names. */
export function parsePageId(id: string): { slug: string; page: string } | undefined {
  if (!id.startsWith('page.')) return undefined
  const rest = id.slice('page.'.length)
  const at = rest.indexOf(':')
  return at < 0 ? undefined : { slug: rest.slice(0, at), page: rest.slice(at + 1) }
}

/** The selection target of a section of a View: `section.<view>:<its id among the View's sections>`. */
export const sectionId = (slug: string, section: string) => `section.${slug}:${section}`

/** The View and the section a selection target names. */
export function parseSectionId(id: string): { slug: string; section: string } | undefined {
  if (!id.startsWith('section.')) return undefined
  const rest = id.slice('section.'.length)
  const at = rest.indexOf(':')
  return at < 0 ? undefined : { slug: rest.slice(0, at), section: rest.slice(at + 1) }
}

/**
 * The selection target of a link a screen's code writes: `goes.<from>→<to>`, each end a selection
 * id. Its target may be a screen of the same View or, once the reading tells it, of another.
 */
export const goesId = (from: string, to: string) => `goes.${from}→${to}`

/** Where links lead that the reading cannot follow, from one screen: `away.<its page>`. */
export const awayId = (from: string) => `away.${from}`

/** The ends a link's selection target names; a screen's unknown links, from the screen. */
export function parseGoesId(id: string): { from: string; to: string } | undefined {
  if (id.startsWith('away.')) {
    const from = id.slice('away.'.length)
    return parsePageId(from) === undefined ? undefined : { from, to: id }
  }
  if (!id.startsWith('goes.')) return undefined
  const rest = id.slice('goes.'.length)
  const at = rest.indexOf('→')
  return at < 0 ? undefined : { from: rest.slice(0, at), to: rest.slice(at + 1) }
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
    return framed >= pages ? 'on every page' : `on ${counted(framed, 'page')}`
  }
  return page.name === undefined ? undefined : page.path
}

/** A View's pages, when its code is read. */
export function pagesOf(view: Pick<ViewFacts, 'reach'>): ViewPages | undefined {
  return view.reach?.status === 'read' ? view.reach.pages : undefined
}

/** A Class as a card names it: its own name, whichever Domain declares it. */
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
