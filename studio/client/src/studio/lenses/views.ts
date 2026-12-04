/**
 * What the Studio knows of a Domain's Views, shared by the Views lens (`pages.ts`) and the
 * Inspector: each View the Schema declares, how it is built and mounted, where the Schema
 * declares it, and which Views' code reaches a given Class, function or definition.
 *
 * Read from the Schema (each View, its entrypoint, where it is declared) and from what the
 * Domain's sources say of its code (`DomainAnatomy.views`). A bundle without code (`noCodeOf`)
 * says its Views as its Schema declares them, and nothing of their code; where its release was
 * read, which of them it serves, and where.
 */

import type { InstanceInfo } from '@shared/contracts/project'
import type { DomainAnatomy, StudioSchemaBundle, ViewReach } from '@shared/contracts/schema'

import { type NoCode, noCodeOf } from '@shared/contracts/source'
import { type IrClassRef, parseClassRefKey } from '@shared/schema/identity'

import { buildViewsModel, type ViewModel, viewAnchor } from '../../lib/views'
import { moduleOfMember } from '../schema/modules'

const SCHEMA_DIR = 'schema'

/** How a View is built, in words; nothing for a View whose code the reading did not find. */
export const VIEW_KIND: Record<ViewModel['kind'], string | undefined> = {
  spa: 'single-page app',
  'inline-html': 'inline HTML',
  unknown: undefined,
}

/** What a View the Schema declares and no code serves reaches: nothing. */
const NO_CODE_REACH: ViewReach = {
  status: 'none',
  reason: 'No code found for this View.',
}

/** One View as the lens and the Inspector read it. */
export interface ViewFacts extends ViewModel {
  /** the selection target and comment anchor: `view.<slug>` */
  id: string
  /** the Domain opens it by default */
  entrypoint: boolean
  /** where the Schema declares it */
  declared?: { file: string; line: number }
  /** the module its declaration lives in; `root` outside any */
  module: string
  /** why the bundle holds none of the View's code, if it holds none */
  noCode?: NoCode
  /**
   * where its Domain's release serves it, or false where it serves it not; absent where no
   * release was read (`StudioSchemaBundle.release`)
   */
  served?: string | false
}

/** The View the Schema names as its entrypoint, when it names one of its own. */
export function entrypointOf(bundle: StudioSchemaBundle): string | undefined {
  const root = bundle.schemaRoot
  if (typeof root !== 'object' || root === null || !('entrypoint' in root)) return undefined
  const entry = root.entrypoint
  if (typeof entry !== 'object' || entry === null) return undefined
  const { origin, kind, name } = entry as Record<string, unknown>
  return kind === 'view' && origin === bundle.ir?.domain && typeof name === 'string'
    ? name
    : undefined
}

/**
 * Every View the Domain declares, the entrypoint first, then in the Schema's order, then any its
 * sources serve that the Schema does not declare. A View the Schema declares and the sources do
 * not list is still one: its code is not found.
 */
export function viewsOf(bundle: StudioSchemaBundle, anatomy?: DomainAnatomy): ViewFacts[] {
  const noCode = noCodeOf(bundle)
  const entrypoint = entrypointOf(bundle)
  const released = bundle.release
    ? new Map(bundle.release.views.map((view) => [view.name, view.href]))
    : undefined
  const read = buildViewsModel(anatomy, bundle).all
  const declared = Object.keys(bundle.ir?.views ?? {})
  const bySlug = new Map(read.map((view) => [view.slug, view]))
  const models: ViewModel[] = [
    ...declared.map(
      (slug): ViewModel =>
        bySlug.get(slug) ?? {
          slug,
          kind: 'unknown',
          ...(bundle.ir?.views[slug]?.description === undefined
            ? {}
            : { description: bundle.ir.views[slug]!.description }),
          drift: 'ok',
          reach: NO_CODE_REACH,
        },
    ),
    ...read.filter((view) => !declared.includes(view.slug)),
  ]
  const views = models.map((view): ViewFacts => {
    const span = bundle.overlay.sourceSpans[viewAnchor(view.slug)]
    return {
      ...view,
      id: viewAnchor(view.slug),
      entrypoint: view.slug === entrypoint,
      ...(span ? { declared: { file: span.file, line: span.startLine } } : {}),
      module: moduleOfMember(bundle, 'view', view.slug, SCHEMA_DIR),
      ...(noCode ? { noCode } : {}),
      ...(released ? { served: released.get(view.slug) ?? false } : {}),
    }
  })
  return [...views.filter((view) => view.entrypoint), ...views.filter((view) => !view.entrypoint)]
}

/** Where a View is reached once open: its mount, else the host it is served from. */
export function viewPlace(view: Pick<ViewModel, 'mount' | 'url'>): string | undefined {
  if (view.mount !== undefined) return view.mount
  if (view.url === undefined) return undefined
  try {
    return new URL(view.url).host
  } catch {
    return view.url
  }
}

/**
 * An address as a page heads it: its host, whose long first label (a deployment's hash) is cut to
 * its start. The whole address is the caller's to give on hover.
 */
export function addressHost(href: string): string {
  let host: string
  try {
    host = new URL(href).host
  } catch {
    return href
  }
  if (host === '') return href
  const [first, ...rest] = host.split('.')
  if (first === undefined || first.length <= 12 || rest.length === 0) return host
  return [`${first.slice(0, 6)}…`, ...rest].join('.')
}

/**
 * Why a View cannot be opened, in one sentence, said on hover over its disabled Open; nothing when
 * it can. A View opens on the active instance, which its user must own; a Publication is not
 * installed there to open. A View the instance gives its Schema alone for opens all the same: the
 * instance serves it. `ownerWarning` is the Studio's sentence for an active instance its user does
 * not own.
 */
export function openBlocker(
  view: Pick<ViewFacts, 'noCode'>,
  instances: readonly InstanceInfo[] | undefined,
  ownerWarning: string | null,
): string | undefined {
  if (view.noCode === 'published') return 'A Publication’s Views can’t open here.'
  if (instances === undefined) return 'Loading instances…'
  if (!instances.some((instance) => instance.active))
    return 'Choose an instance you own to open it.'
  return ownerWarning ?? undefined
}

/** What a View's code can reach: a Class it reads, a function it calls, a definition it uses. */
export type Reachable =
  | { kind: 'class'; origin: string; name: string }
  | { kind: 'function'; key: string }
  | { kind: 'definition'; definition: 'query' | 'mutation'; id: string }

/** How one View reaches a thing, as read from its code. */
export interface ViewReaching {
  view: ViewFacts
  how: 'calls' | 'reads' | 'uses'
  /** the facts are the frontend's it shares with other Views, not decidably its own */
  shared: boolean
}

/**
 * The Views whose code reaches `what`, and those whose code could not be read in full, so a
 * View missing from `reaching` is known not to reach it only when `untold` is empty.
 */
export function viewsReaching(
  views: readonly ViewFacts[],
  what: Reachable,
  domain: string,
): { reaching: ViewReaching[]; untold: ViewFacts[] } {
  const reaching: ViewReaching[] = []
  const untold: ViewFacts[] = []
  for (const view of views) {
    const reach = view.reach
    if (view.noCode || reach?.status === 'none') continue
    if (reach === undefined || reach.status === 'unread') {
      untold.push(view)
      continue
    }
    const how =
      what.kind === 'function'
        ? reach.calls.some((call) => call.key === what.key) && 'calls'
        : what.kind === 'class'
          ? reach.reads.some((read) => {
              const ref = classOfRead(read.class, domain)
              return ref.origin === what.origin && ref.name === what.name
            }) && 'reads'
          : reach.definitions.some((use) => use.kind === what.definition && use.id === what.id) &&
            'uses'
    if (how) reaching.push({ view, how, shared: reach.scope === 'frontend' })
    else if (reach.gaps.length > 0) untold.push(view)
  }
  return { reaching, untold }
}

/** The Class a reading names, by the IR's key: a local name, or an imported Class's exact key. */
export function classOfRead(key: string, domain: string): IrClassRef {
  return parseClassRefKey(key) ?? { kind: 'class', origin: domain, name: key }
}
