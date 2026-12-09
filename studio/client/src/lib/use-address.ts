/**
 * The address (`address.ts`) bound to the Studio's stores and the browser's history.
 *
 * - Arrival: on the first paint, and on Back or Forward, the URL's place is put into the stores
 *   in place of the Project's own UI state. A bare `/` leaves that state as it is.
 * - Checks: a Schema selection the place names is checked once the Domain's bundle answers. What
 *   is gone lands on the nearest thing that is, and is said once, in a notice, when the level it
 *   concerns is on screen (`notices.ts`). The Data level is Live's: in Build its address lands on
 *   the Domain's Schema.
 * - Writing: every change of place pushes a history entry; a change within a place (a
 *   selection) replaces the current one. Hover, pan, zoom and drags are in no store the address
 *   reads, so they never reach it.
 */

import type { DomainSummary } from '@shared/contracts/project'

import { publicationOf } from '@shared/contracts/versions'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { create } from 'zustand'

import { useMapView } from '@/studio/project/selection'
import { useProjectView } from '@/studio/project/store'

import {
  type Address,
  addressOf,
  domainNamed,
  formatAddress,
  isNewPlace,
  type ParsedAddress,
  parseAddress,
} from './address'
import { bundleQueryOptions } from './domain-queries'
import { useDomainSource } from './hooks'
import { type Place, sayOnScreen } from './notices'
import { shownDomainId, useUI } from './store'

/** What an arrival named inside a Domain, until the Domain's reads can say whether it is there. */
interface Checks {
  schema?: { domainId: string; ref: string }
}

const useChecks = create<Checks>(() => ({}))

/**
 * Says once what an address named that is not there, when `place` — where the reader lands for
 * it — is on screen: the same words are one notice.
 */
export function reportMissing(message: string, place?: Place): void {
  sayOnScreen(message, place)
}

/** The place an address lands on. */
const placeOf = (address: Address): Place =>
  address.level === 'project'
    ? { level: 'project' }
    : { level: address.level, domainId: address.domainId }

/**
 * A Domain's name in a notice. The origin a read carries comes first: until a Domain's bundle
 * lands, the Project lists it under its folder name, and a notice raised by that very read would
 * otherwise name the folder.
 */
const nameOf = (domains: readonly DomainSummary[], domainId: string, origin?: string) => {
  const publication = publicationOf(domainId)
  if (publication) return `${publication.origin} ${publication.version}`
  return origin || (domains.find((domain) => domain.id === domainId)?.origin ?? domainId)
}

/**
 * Puts a place into the stores, and keeps what of it the Domain's reads must still confirm. A
 * Domain named by its origin or its folder is put as its id, which the entry is then written with.
 */
function arrive(parsed: ParsedAddress, domains: readonly DomainSummary[]): void {
  const named = parsed.address
  // the Domains an address may name: the Project's, and any Publication
  const domainId =
    named && named.level !== 'project' ? domainNamed(domains, named.domainId) : undefined
  const address =
    named && named.level !== 'project' && domainId !== undefined ? { ...named, domainId } : named
  // said where the reader lands: the place named, or, with none, wherever the Studio opens
  const landing =
    address && (address.level === 'project' || domainId !== undefined)
      ? placeOf(address)
      : address
        ? ({ level: 'project' } as const)
        : undefined
  if (parsed.unknown)
    reportMissing(`The address names ${parsed.unknown}, which the Studio does not know.`, landing)
  useChecks.setState({ schema: undefined }, true)
  if (!address) return
  const ui = useUI.getState()
  if (address.level === 'project') {
    ui.openProject()
    useMapView.getState().arrive(address.map)
    return
  }
  if (domainId === undefined) {
    reportMissing(
      `This Project holds no Domain ${address.domainId}: the Project is open instead.`,
      { level: 'project' },
    )
    ui.openProject()
    useMapView.getState().arrive(undefined)
    return
  }
  ui.openDomain(domainId)
  if (address.level === 'domain') {
    if (address.lens) ui.setLens(address.lens)
    if (address.select) {
      useUI.getState().selectClass(address.select, domainId)
      useChecks.setState({ schema: { domainId, ref: address.select } })
    } else useUI.getState().clearSelection()
    return
  }
  // the Data level reads the instance: in Build, its address lands on the Schema
  if (address.tab) ui.setDataTab(address.tab)
  if (useProjectView.getState().mode === 'live') useUI.getState().openDataLevel()
}

// ─── The history entry ────────────────────────────────────────────────────────

/** The writer's own state: one Studio per page, so one entry it keeps up to date. */
const history = {
  domains: [] as readonly DomainSummary[],
  /** the address the current entry was last written with */
  last: undefined as Address | undefined,
  /** whether store changes reach the URL: not before arrival, nor while one is being put */
  writing: false,
}

/** The address of what the stores show now. */
function addressNow(): Address | undefined {
  const ui = useUI.getState()
  const domainId = shownDomainId(ui, history.domains)
  return addressOf({
    level: ui.level,
    ...(domainId ? { domainId } : {}),
    lens: ui.lens,
    dataTab: ui.dataTab,
    ...(ui.selectedClass ? { selected: ui.selectedClass } : {}),
    ...(ui.selectionDomainId ? { selectionDomainId: ui.selectionDomainId } : {}),
    ...(useMapView.getState().selected ? { map: useMapView.getState().selected } : {}),
  })
}

/** Writes the current entry: a new one for a new place, unless `replace` says it is the same. */
function write(replace = false): void {
  if (!history.writing) return
  const next = addressNow()
  if (!next) return
  const url = formatAddress(next)
  const push = !replace && history.last !== undefined && isNewPlace(history.last, next)
  history.last = next
  if (url === `${location.pathname}${location.search}`) return
  if (push) window.history.pushState(null, '', url)
  else window.history.replaceState(null, '', url)
}

/**
 * Store changes that put the reader where they already are — an arrival, a correction of what
 * it named — replace the entry, once they are all made.
 */
function inPlace(change: () => void): void {
  const was = history.writing
  history.writing = false
  try {
    change()
  } finally {
    history.writing = was
  }
  write(true)
}

/**
 * Arrives at the URL's place once the Project's UI state is read, then keeps the URL on what
 * the Studio shows. Answers whether the arrival is made: nothing should draw before it.
 */
export function useAddress({
  ready,
  domains,
}: {
  ready: boolean
  domains: readonly DomainSummary[] | undefined
}): boolean {
  const [arrived, setArrived] = useState(false)

  // A Domain that leaves the Project moves what is shown, in place: no entry to go back to.
  useEffect(() => {
    if (domains) history.domains = domains
    if (arrived) write(true)
  }, [arrived, domains])

  // The arrival is made once per page: Strict Mode runs this effect twice.
  useEffect(() => {
    if (!ready || !domains || arrived || history.writing) return
    arrive(parseAddress(location.pathname, location.search), domains)
    history.writing = true
    history.last = undefined
    write(true)
    setArrived(true)
  }, [arrived, domains, ready])

  useEffect(() => {
    if (!arrived) return
    const onChange = () => write()
    const stops = [useUI.subscribe(onChange), useMapView.subscribe(onChange)]
    const onPop = () =>
      inPlace(() => arrive(parseAddress(location.pathname, location.search), history.domains))
    window.addEventListener('popstate', onPop)
    return () => {
      for (const stop of stops) stop()
      window.removeEventListener('popstate', onPop)
    }
  }, [arrived])

  useSchemaCheck(domains ?? [])
  return arrived
}

/** A Schema selection the address named, once the Domain's bundle is read. */
function useSchemaCheck(domains: readonly DomainSummary[]): void {
  const check = useChecks((state) => state.schema)
  const source = useDomainSource()
  const bundle = useQuery({
    ...bundleQueryOptions(check?.domainId ?? '', source),
    enabled: !!check,
  })
  useEffect(() => {
    if (!check) return
    // a Domain that cannot be read says so itself; there is nothing to check its selection on
    if (bundle.isError) return useChecks.setState({ schema: undefined })
    const read = bundle.data
    if (!read) return
    let live = true
    void import('./address-targets').then(({ resolveSchemaRef }) => {
      if (!live || useChecks.getState().schema !== check) return
      const answer = resolveSchemaRef(read, check.ref)
      inPlace(() => {
        useChecks.setState({ schema: undefined })
        const ui = useUI.getState()
        // the reader has moved on: what they chose stands
        const still = ui.selectedClass === check.ref && ui.selectionDomainId === check.domainId
        if (answer.found) {
          // named as a link names it: selected as the Studio names it
          if (answer.as !== undefined && still) ui.selectClass(answer.as, check.domainId)
          return
        }
        if (still) {
          if (answer.nearest) ui.selectClass(answer.nearest, check.domainId)
          else ui.clearSelection()
        }
        reportMissing(
          `${nameOf(domains, check.domainId, read.ir?.domain)} has no ${check.ref}: ${answer.nearest ? `${answer.nearest} is selected instead` : 'nothing is selected'}.`,
          { level: 'domain', domainId: check.domainId },
        )
      })
    })
    return () => {
      live = false
    }
  }, [bundle.data, bundle.isError, check, domains])
}
