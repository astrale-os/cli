/**
 * The Draft of each Domain against its latest published version, as Build says it: one state per
 * Domain, the list of what changed behind it, and what Publish would take.
 *
 * - Nothing is said of a Domain equal to its published version.
 * - A change is one thing of the Schema: what changed inside a Class added or removed is the
 *   Class's, and several differences of one member are one.
 * - Publish takes Domains, never changes. A Domain built against another's Draft cannot be
 *   published without it: the two are chosen together (`requiredBy`).
 */

import type { PublicationChange } from '@shared/contracts/versions'

import { NEEDS_INSTALL_WORDS, needsInstall } from '@shared/contracts/dependencies'

import type { SceneBadge, SceneTone } from '../scene/types'
import type { DomainFacts } from '../workspace/facts'

import { domainOfOrigin, keptUnread, originOf, valueOf } from '../workspace/facts'
import {
  counted,
  facetWords,
  failureWords,
  keyWords,
  nextVersion,
  statusWords,
} from '../workspace/words'

/** One thing that changed since the published version. */
export interface ChangeRow {
  /** its Key, which gives it its mark */
  subject: string
  sign: '+' | '~' | '−'
  /** `Invoice`, `Invoice.total`, `refund` */
  name: string
  /** Class, property, method, function, Policy, View…; none for the code alone */
  noun: string
  /** read on hover: what exactly differs */
  detail?: string
}

export type Draft =
  | { kind: 'reading' }
  /** equal to what is published */
  | { kind: 'same'; published: string }
  | { kind: 'changed'; published: string; rows: ChangeRow[]; next: string }
  /** never published */
  | { kind: 'new'; next: string | undefined }
  /** its dependencies or its Schema keep it from being read */
  | { kind: 'blocked'; badge: SceneBadge }
  /** the registry, or the comparison, gave no answer */
  | { kind: 'unknown'; badge: SceneBadge; published?: string }

const SIGNS = { added: '+', changed: '~', missing: '−' } as const

/** A sign's tone: the Schema's verb that would do it. */
export const SIGN_TONES: Record<ChangeRow['sign'], SceneTone> = {
  '+': 'create',
  '~': 'update',
  '−': 'delete',
}

const unknown = (label: string, title: string, published?: string): Draft => ({
  kind: 'unknown',
  badge: { label, tone: 'muted', title, dot: true },
  ...(published === undefined ? {} : { published }),
})

/** Where a Domain's Draft stands against its latest published version. */
export function draftOf(domain: DomainFacts): Draft {
  const blocked = dependencyBadge(domain)
  if (blocked) return { kind: 'blocked', badge: blocked }
  const local = valueOf(domain.local)
  if (domain.local.status === 'error')
    return {
      kind: 'blocked',
      badge: { label: 'unreadable', tone: 'warning', title: domain.local.message, dot: true },
    }
  if (local && local.revision === null) {
    // no revision is a refusal only when the SDK refused it: a read that failed or timed out (a
    // busy machine, dependencies still installing) leaves none either, and says why on hover
    const reason = local.revisionError ?? 'The Schema could not be read.'
    if (!/does not admit/i.test(reason)) return unknown('unavailable', reason)
    return {
      kind: 'blocked',
      badge: { label: 'invalid Schema', tone: 'warning', title: reason, dot: true },
    }
  }

  // the comparison answers everything; what the registry says alone is known sooner
  const { changes, standing } = domain
  if (changes.status === 'ready' && changes.value.status === 'ok') {
    const report = changes.value.value
    if (report.baseline === undefined) return { kind: 'new', next: local?.declared ?? undefined }
    const rows = changeRows(report.changes, originOf(domain))
    return rows.length === 0
      ? { kind: 'same', published: report.baseline }
      : {
          kind: 'changed',
          published: report.baseline,
          rows,
          next: nextVersion(report) ?? report.declared,
        }
  }
  const published = valueOf(standing)?.latest?.version
  const index = valueOf(standing)?.index
  if (valueOf(standing)?.relation.kind === 'never-published')
    return { kind: 'new', next: local?.declared ?? undefined }
  if (index && index.status !== 'ok') {
    const words = failureWords(index, originOf(domain))
    return unknown(statusWords(index), `${words.headline} ${words.remedy ?? ''}`.trim())
  }
  if (standing.status === 'error') return unknown("can't tell", standing.message)
  if (changes.status === 'error') return unknown("can't compare", changes.message, published)
  if (changes.status === 'ready' && changes.value.status !== 'ok')
    return unknown("can't compare", changes.value.message, published)
  return { kind: 'reading' }
}

/** What a card, an Index row and a page say of a Draft: a dot and a word, or nothing. */
export function draftBadge(draft: Draft): SceneBadge | undefined {
  switch (draft.kind) {
    case 'same':
      return undefined
    case 'reading':
      return { label: 'reading…', tone: 'muted', title: 'Comparing it with what is published' }
    case 'changed':
      return {
        label: counted(draft.rows.length, 'change'),
        tone: 'node',
        title: `Differs from ${draft.published}, the latest published version`,
        dot: true,
      }
    case 'new':
      return { label: 'new', tone: 'node', title: 'Never published', dot: true }
    default:
      return draft.badge
  }
}

/** The published version a Draft is compared with, and none for a Domain that never was. */
export function publishedOf(draft: Draft): string | undefined {
  return 'published' in draft ? draft.published : undefined
}

// ─── What changed ────────────────────────────────────────────────────────────

const NOUN_ORDER = ['Class', 'property', 'method', 'function', 'Policy', 'View', 'Integration']
const SIGN_ORDER = { '+': 0, '~': 1, '−': 2 }

/** The facets a Class itself comes or goes by, not something inside it. */
const WHOLE_CLASS = new Set(['class.reference', 'class.inherit', 'class.composition'])

/** The changes as a short list, one row per thing of the Schema. */
export function changeRows(changes: readonly PublicationChange[], home: string): ChangeRow[] {
  const bySubject = new Map<string, PublicationChange[]>()
  for (const change of changes)
    bySubject.set(change.subject, [...(bySubject.get(change.subject) ?? []), change])

  // what is inside a Class that comes or goes says nothing more
  const whole = new Set(
    changes
      .filter((change) => change.state !== 'changed' && WHOLE_CLASS.has(change.facet))
      .map((change) => keyWords(change.subject).name),
  )

  const rows: ChangeRow[] = []
  for (const [subject, members] of bySubject) {
    if (members.every((change) => change.facet === 'build' || change.facet === 'schema')) {
      rows.push({ subject, sign: '~', name: 'Code', noun: '', detail: 'The Schema is the same' })
      continue
    }
    const words = keyWords(subject)
    if (words.of !== undefined && whole.has(words.of)) continue
    const states = new Set(members.map((change) => change.state))
    const state = states.size === 1 ? members[0]!.state : 'changed'
    const what = members.map((change) => change.detail ?? facetWords(change.facet))
    rows.push({
      subject,
      sign: SIGNS[state],
      name: words.of === undefined ? words.name : `${words.of}.${words.name}`,
      noun: words.noun,
      ...(state === 'changed' ? { detail: `Changed: ${[...new Set(what)].join(', ')}` } : {}),
      ...(words.origin !== undefined && words.origin !== home ? { detail: words.origin } : {}),
    })
  }
  const rank = (row: ChangeRow) => {
    const at = NOUN_ORDER.indexOf(row.noun)
    return at < 0 ? NOUN_ORDER.length : at
  }
  return rows.sort(
    (left, right) =>
      SIGN_ORDER[left.sign] - SIGN_ORDER[right.sign] ||
      rank(left) - rank(right) ||
      left.name.localeCompare(right.name),
  )
}

// ─── What Publish takes ──────────────────────────────────────────────────────

/** A Domain Publish would take. */
export interface Candidate {
  id: string
  origin: string
  draft: Extract<Draft, { kind: 'new' | 'changed' }>
  /** the version it would get */
  next: string
  /** the other candidates it cannot go without, by id */
  requires: readonly string[]
}

/** Every Domain whose Draft differs from what is published, in the Project's order. */
export function candidatesOf(domains: readonly DomainFacts[]): Candidate[] {
  const drafts = new Map(domains.map((domain) => [domain.summary.id, draftOf(domain)]))
  const differs = (id: string) => {
    const kind = drafts.get(id)?.kind
    return kind === 'new' || kind === 'changed'
  }
  return domains.flatMap((domain): Candidate[] => {
    const draft = drafts.get(domain.summary.id)!
    if (draft.kind !== 'new' && draft.kind !== 'changed') return []
    const local = valueOf(domain.local)
    const standings = valueOf(domain.dependencies)?.dependencies ?? []
    const requires = (local?.dependencies ?? []).flatMap((dependency): string[] => {
      const home = domainOfOrigin(domains, dependency.origin)
      if (!home || home.summary.id === domain.summary.id || !differs(home.summary.id)) return []
      const standing = standings.find((candidate) => candidate.alias === dependency.alias)
      // a version that carries what it is built against is enough: it needs nothing new
      return standing && standing.carriedBy.length > 0 ? [] : [home.summary.id]
    })
    return [
      {
        id: domain.summary.id,
        origin: originOf(domain),
        draft,
        next: draft.next ?? '0.1.0',
        requires,
      },
    ]
  })
}

/** `ids` with everything they cannot go without. */
export function withRequired(
  candidates: readonly Candidate[],
  ids: Iterable<string>,
): ReadonlySet<string> {
  const chosen = new Set<string>()
  const add = (id: string) => {
    if (chosen.has(id)) return
    chosen.add(id)
    for (const required of candidates.find((one) => one.id === id)?.requires ?? []) add(required)
  }
  for (const id of ids) add(id)
  return chosen
}

/** `chosen` without `id`, nor anything that cannot go without it. */
export function without(
  candidates: readonly Candidate[],
  chosen: ReadonlySet<string>,
  id: string,
): ReadonlySet<string> {
  return new Set(
    [...chosen].filter((one) => one !== id && !withRequired(candidates, [one]).has(id)),
  )
}

/** The chosen Domains that cannot go without `id`. */
export function requiredBy(
  candidates: readonly Candidate[],
  chosen: ReadonlySet<string>,
  id: string,
): Candidate[] {
  return candidates.filter((one) => chosen.has(one.id) && one.requires.includes(id))
}

/**
 * What a Domain's dependencies say while they keep it from being read, a state whose sentence is
 * its title: its standing, in place of everything that follows from an unread Schema (no
 * revision, no judgement, no relation).
 */
export function dependencyBadge(domain: DomainFacts): SceneBadge | undefined {
  const state = domain.summary.dependencies
  if (!state || !keptUnread(domain)) return undefined
  const unread = 'its Schema is read once they are installed.'
  if (state.status === 'install-failed')
    return {
      label: 'install failed',
      tone: 'warning',
      title: `Its dependencies failed to install: ${unread}`,
      dot: true,
    }
  if (needsInstall(state))
    return {
      label: 'install needed',
      tone: 'warning',
      title: `Its dependencies are ${NEEDS_INSTALL_WORDS[state.status]}: ${unread}`,
      dot: true,
    }
  // nothing installed yet, as in a new Domain: its Install writes the lockfile
  return {
    label: 'install needed',
    tone: 'muted',
    title: `Its dependencies are not installed: ${unread}`,
    dot: true,
  }
}
