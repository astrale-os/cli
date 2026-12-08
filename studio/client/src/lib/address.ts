/**
 * The address of a place in the Studio: the URL's path and query, so a reload, a link pasted in
 * another tab and Back/Forward land where the reader was. A place is a level, a Domain, and a
 * lens of its Schema or a tab of the Data level; within a Schema, the address also names the
 * selection.
 *
 * - `/project`, with the map's selection: `?domain=<id>`, `?origin=<origin>`, or
 *   `?domain=<id>&dependency=<alias>`.
 * - `/domain/<id>?lens=<lens>&select=<ref>`: a workspace Domain's Schema.
 * - `/domain/<id>/data?tab=<tab>`: the Data level, in Live.
 * - `/publication/<origin>/<version>?lens=<lens>&select=<ref>`: one published version, read-only.
 *
 * Bare `/` names no place: the Project's own UI state decides. A link from outside may name a
 * Domain by its origin or its folder (`@shared/contracts/address`); it reads as the Domain's id
 * once it arrives (`domainNamed`). Nothing here reads a store or a query; `use-address.ts` binds
 * it to the Studio.
 */

import { addressSegment, domainAddressPath } from '@shared/contracts/address'
import { publicationOf, publishedDomainId } from '@shared/contracts/versions'

import { type DataTab, isDataTab } from '@/studio/data/tabs'
import { isLensId, type LensId } from '@/studio/lenses/keys'

export type Address =
  | {
      level: 'project'
      /** the map's selection: `domain:<id>`, `origin:<origin>` or `dependency:<id>:<alias>` */
      map?: string
    }
  | {
      level: 'domain'
      /** a workspace Domain's id, or a Publication's (`@registry:<origin>@<version>`) */
      domainId: string
      lens?: LensId
      /** the selection on the canvas, as the Studio names it (`class.X`, `class.X#read`…) */
      select?: string
    }
  | {
      level: 'data'
      domainId: string
      /** the question asked of the instance */
      tab?: DataTab
    }

/** What a URL says: a place, the Project's own state (bare `/`), and what it named that no Studio place is. */
export interface ParsedAddress {
  address?: Address
  /** the part of the URL that names nothing, in words: "the path /x", "the lens “x”", "the tab “x”" */
  unknown?: string
}

const segment = addressSegment

function decodeSegment(value: string): string | undefined {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

/** The path a Domain is read at: a workspace Domain's, or a Publication's. */
function domainPath(domainId: string): string {
  const publication = publicationOf(domainId)
  return publication
    ? `/publication/${segment(publication.origin)}/${segment(publication.version)}`
    : domainAddressPath(domainId)
}

function query(entries: Array<[string, string | undefined]>): string {
  const params = new URLSearchParams()
  for (const [name, value] of entries)
    if (value !== undefined && value !== '') params.set(name, value)
  const text = params.toString()
  return text ? `?${text}` : ''
}

/** The URL path and query of a place. Parameters are written in one order, so equal places format equal. */
export function formatAddress(address: Address): string {
  if (address.level === 'project') {
    const target = mapParams(address.map)
    return `/project${query(target)}`
  }
  const base = domainPath(address.domainId)
  if (address.level === 'data') return `${base}/data${query([['tab', address.tab]])}`
  return `${base}${query([
    ['lens', address.lens],
    ['select', address.select],
  ])}`
}

function mapParams(map: string | undefined): Array<[string, string | undefined]> {
  if (!map) return []
  if (map.startsWith('domain:')) return [['domain', map.slice('domain:'.length)]]
  if (map.startsWith('origin:')) return [['origin', map.slice('origin:'.length)]]
  const link = /^dependency:([^:]+):(.+)$/.exec(map)
  return link
    ? [
        ['domain', link[1]],
        ['dependency', link[2]],
      ]
    : []
}

function mapOf(params: URLSearchParams): string | undefined {
  const domain = params.get('domain')
  const dependency = params.get('dependency')
  const origin = params.get('origin')
  if (domain && dependency) return `dependency:${domain}:${dependency}`
  if (domain) return `domain:${domain}`
  if (origin) return `origin:${origin}`
  return undefined
}

const optional = (params: URLSearchParams, name: string) => params.get(name) || undefined

/** Reads a URL's path and query. A part it cannot read is named in `unknown`; the rest still reads. */
export function parseAddress(pathname: string, search: string): ParsedAddress {
  const params = new URLSearchParams(search)
  const parts = pathname.split('/').filter(Boolean)
  if (parts.length === 0) return {}
  if (parts[0] === 'project' && parts.length === 1) {
    const map = mapOf(params)
    return { address: { level: 'project', ...(map ? { map } : {}) } }
  }

  let domainId: string | undefined
  let rest: string[]
  if (parts[0] === 'domain' && parts.length >= 2) {
    domainId = decodeSegment(parts[1]!)
    rest = parts.slice(2)
  } else if (parts[0] === 'publication' && parts.length >= 3) {
    const origin = decodeSegment(parts[1]!)
    const version = decodeSegment(parts[2]!)
    const id = origin && version ? publishedDomainId(origin, version) : undefined
    domainId = id && publicationOf(id) ? id : undefined
    rest = parts.slice(3)
    if (!domainId) return { unknown: `the Publication ${parts.slice(1, 3).join(' ')}` }
  } else return { unknown: `the path ${pathname}` }
  if (!domainId) return { unknown: `the path ${pathname}` }
  if (rest.length > 1 || (rest[0] !== undefined && rest[0] !== 'data'))
    return { unknown: `the path ${pathname}` }

  let address: Address
  let unknown: string | undefined
  if (rest[0] === 'data') {
    const tab = params.get('tab')
    if (tab !== null && !isDataTab(tab)) unknown = `the tab “${tab}”`
    address = { level: 'data', domainId, ...(isDataTab(tab) ? { tab } : {}) }
  } else {
    const lens = params.get('lens')
    if (lens !== null && !isLensId(lens)) unknown = `the lens “${lens}”`
    const select = optional(params, 'select')
    address = {
      level: 'domain',
      domainId,
      ...(isLensId(lens) ? { lens } : {}),
      ...(select ? { select } : {}),
    }
  }
  return { address, ...(unknown ? { unknown } : {}) }
}

/** What a Domain answers to in a link: its id, its origin, its folder. */
interface NamedDomain {
  readonly id: string
  readonly origin: string
  /** its folder, whose last segment it answers to */
  readonly path: string
}

/**
 * The id of the Domain `named` names: a Publication's id as it is; else the Project's Domain of
 * that id, else the one Domain of that origin, else of that folder name. None when no Domain, or
 * more than one, answers to it.
 */
export function domainNamed(domains: readonly NamedDomain[], named: string): string | undefined {
  if (publicationOf(named) !== undefined) return named
  for (const answers of [
    (domain: NamedDomain) => domain.id === named,
    (domain: NamedDomain) => domain.origin === named,
    (domain: NamedDomain) => domain.path.split(/[\\/]/).filter(Boolean).at(-1) === named,
  ]) {
    const found = domains.filter(answers)
    if (found.length === 1) return found[0]!.id
    if (found.length > 1) return undefined
  }
  return undefined
}

/**
 * The place an address names: its level, Domain, and its lens or its tab — not what is selected
 * in it.
 * Back and Forward walk places; a selection within one replaces its entry.
 */
interface Place {
  level: Address['level']
  domainId?: string
  lens?: LensId
  tab?: DataTab
}

function placeOf(address: Address): Place {
  if (address.level === 'project') return { level: 'project' }
  if (address.level === 'data')
    return {
      level: 'data',
      domainId: address.domainId,
      ...(address.tab ? { tab: address.tab } : {}),
    }
  return {
    level: 'domain',
    domainId: address.domainId,
    ...(address.lens ? { lens: address.lens } : {}),
  }
}

/**
 * Whether `next` is `last` said more fully: every part `last` names, `next` names alike. An
 * address arriving without a lens or a tab and written with the one shown refines a place rather
 * than leaving it.
 */
function refines(last: Place, next: Place): boolean {
  return (Object.keys(last) as Array<keyof Place>).every((key) => last[key] === next[key])
}

/** Whether going from `last` to `next` is a new place, one Back returns from. */
export function isNewPlace(last: Address, next: Address): boolean {
  return !refines(placeOf(last), placeOf(next))
}

/** What the Studio shows, as its stores hold it: what an address is made of. */
interface Shown {
  level: Address['level']
  /** the Domain the levels read; none in a Project that holds no Domain */
  domainId?: string
  lens: LensId
  /** the question the Data level asks of the instance */
  dataTab: DataTab
  /** the Schema selection, and the Domain it belongs to */
  selected?: string
  selectionDomainId?: string
  /** the Project map's selection */
  map?: string
}

/** The address of what is shown; none for a Domain level with no Domain to read. */
export function addressOf(shown: Shown): Address | undefined {
  if (shown.level === 'project')
    return { level: 'project', ...(shown.map ? { map: shown.map } : {}) }
  const { domainId } = shown
  if (!domainId) return undefined
  if (shown.level === 'data') return { level: 'data', domainId, tab: shown.dataTab }
  const select = shown.selectionDomainId === domainId ? shown.selected : undefined
  return { level: 'domain', domainId, lens: shown.lens, ...(select ? { select } : {}) }
}
