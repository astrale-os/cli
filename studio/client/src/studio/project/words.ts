/**
 * The Project level's sentences: where a Domain stands against its Publications, what changed
 * since the last one and why each change costs its bump, what a dependency version still
 * satisfies, and why a remote fact is not known. Pure: every function reads only the server's
 * answer it is given, so each sentence restates the platform's judgement and never makes one.
 */

import type {
  ChangeReport,
  DependencyCompatibility,
  DomainLocal,
  DomainStanding,
  GitState,
  PublicationRelation,
  RemoteFailure,
} from '@shared/contracts/versions'

import type { DomainFacts, Fact } from './facts'

import { valueOf } from './facts'

// ─── Names ───────────────────────────────────────────────────────────────────

/** `shell` for `shell.astrale.ai`, `kernel` for the Kernel's `kernel.astrale.ai`. */
export function originShort(origin: string): string {
  return origin.split('.')[0] || origin
}

/** Words a Domain's name spells in capitals: `ai-gateway` reads `AI Gateway`. */
const ACRONYMS = new Set([
  'ai',
  'api',
  'cli',
  'crm',
  'erp',
  'grc',
  'hr',
  'id',
  'kpi',
  'llm',
  'mcp',
  'os',
  'qa',
  'sdk',
  'sso',
  'ui',
  'url',
  'ux',
])

/**
 * A Domain's name as every surface reads it: `Issues` for `issues.astrale.ai`, `AI Gateway` for
 * `ai-gateway.astrale.ai`. The origin's first label, its words apart and capitalised.
 */
export function domainName(origin: string): string {
  return originShort(origin)
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => acronym(word) ?? word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/** A word a name spells in capitals, in them: `AI` for `ai`; none for any other word. */
export function acronym(word: string): string | undefined {
  return ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : undefined
}

/**
 * A Domain's version as every level names it (its Project card and Index row, its page, its area
 * on the Domain canvas): the local version its package declares, and beside it, only where the
 * two differ, the latest published one. `0.10.1 · published 0.9.1`; `0.9.1` once published.
 */
export function versionWords(
  local: Fact<DomainLocal>,
  standing: Fact<DomainStanding>,
): string | undefined {
  const declared = valueOf(local)?.declared ?? undefined
  const published = valueOf(standing)?.latest?.version
  if (published === undefined || published === declared) return declared
  return declared === undefined ? `published ${published}` : `${declared} · published ${published}`
}

/** `sha256:ce5f0919…` → `ce5f0919`: enough to tell revisions apart in a sentence. */
export function shortRevision(revision: string): string {
  const hex = revision.startsWith('sha256:') ? revision.slice('sha256:'.length) : revision
  return hex.slice(0, 8)
}

/** `a, b and c`, or `a, b or c`. */
export function joined(items: readonly string[], last: 'and' | 'or' = 'and'): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} ${last} ${items[items.length - 1]}`
}

/** `1 change`, `3 changes`. */
export function counted(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
}

/** What a Schema Key names, as a sentence says it. */
interface KeyWords {
  /** `property`, `method`, `Class`, `function`, `Policy`, `View`, `core Node`, or empty */
  noun: string
  name: string
  /** the Class a property or method belongs to */
  of?: string
  /** the Key's origin, when it has one */
  origin?: string
}

/**
 * A Key (`shell.astrale.ai:class.Group.property.directory`) in words. A subject that is no Key —
 * a Domain's origin, for a change of its whole build or Schema — is named as it is.
 */
export function keyWords(key: string): KeyWords {
  const colon = key.indexOf(':')
  if (colon < 0) return { noun: '', name: key }
  const origin = key.slice(0, colon)
  const path = key.slice(colon + 1)
  const member = /^class\.([^.]+)\.(property|method)\.(.+)$/.exec(path)
  if (member) return { noun: member[2]!, name: member[3]!, of: member[1]!, origin }
  const top = /^(class|function|policy|view|core|integration)\.(.+)$/.exec(path)
  if (top) {
    const noun =
      top[1] === 'class'
        ? 'Class'
        : top[1] === 'policy'
          ? 'Policy'
          : top[1] === 'view'
            ? 'View'
            : top[1] === 'core'
              ? 'core Node'
              : top[1] === 'integration'
                ? 'Integration'
                : 'function'
    return { noun, name: top[2]!, origin }
  }
  return { noun: '', name: path, origin }
}

/** A sentence's first word capitalised. */
export function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// ─── Remote facts ────────────────────────────────────────────────────────────

/** The CLI command that signs this machine in: the Studio reads the registry as the CLI does. */
const SIGN_IN_COMMAND = 'astrale setup'

/** What ends a refusal whose cause lies outside every Domain, in the words of the button that reads again. */
const SESSION_REMEDY = {
  'signed-out': `Sign in from a terminal with ${SIGN_IN_COMMAND}, then read again.`,
  offline: 'Check the connection, then read again.',
} as const

export interface FailureWords {
  /** what happened, as a sentence */
  headline: string
  /** what to do about it */
  remedy: string
  /** the command that does it, when one does: shown apart, to be copied */
  command?: string
}

/**
 * Why a remote fact is not known. `what` names the fact, as in "the Publications of
 * shell.astrale.ai"; the CLI's own message is shown beside these words, never replaced by them.
 */
export function failureWords(failure: Pick<RemoteFailure, 'status'>, what: string): FailureWords {
  switch (failure.status) {
    case 'signed-out':
      return {
        headline: `Not signed in: the astrale CLI on this machine has no session, so the Studio cannot read ${what}.`,
        remedy: SESSION_REMEDY['signed-out'],
        command: SIGN_IN_COMMAND,
      }
    case 'offline':
      return {
        headline: `The registry could not be reached for ${what}.`,
        remedy: SESSION_REMEDY.offline,
      }
    case 'not-found':
      return {
        headline: `The registry has nothing readable for ${what}.`,
        remedy: 'It is absent, or this session may not read it.',
      }
    case 'refused':
      return {
        headline: `The registry refused to answer ${what}.`,
        remedy: 'Its reason is below.',
      }
    case 'failed':
      return {
        headline: `No usable answer for ${what}.`,
        remedy: 'The reason is below; read again once it is fixed.',
      }
  }
}

// ─── Standing ────────────────────────────────────────────────────────────────

/** A Domain whose declared version is below its latest Publication, as a sentence. */
export function behindSentence(
  relation: Extract<PublicationRelation, { kind: 'behind' }>,
  facts: { declared: string | null },
): string {
  return `Behind: ${facts.declared ?? 'its version'} is below the latest Publication, ${relation.latest}, whose Schema revision differs from these sources.`
}

/**
 * Why a Publish needs --allow-dirty, and what it records: no commit, or a dirty tree. Said only of
 * a tree that is not a clean commit.
 */
export function gitSentence(git: GitState | null): string {
  if (git === null)
    return 'Not in a git repository with a commit: a Publish records no commit, and needs --allow-dirty.'
  return `At commit ${git.commit.slice(0, 7)}, with uncommitted changes: a Publish records the tree as dirty, and needs --allow-dirty.`
}

// ─── Changes since the last Publication ──────────────────────────────────────

/** What a compatibility facet is about, as the object of "changed". */
const FACET_WORDS: Record<string, string> = {
  'class.reference': 'what it is as a reference',
  'class.inherit': 'what it inherits',
  'class.composition': 'its composition',
  'class.properties': 'its properties',
  'class.endpoints': 'its relationship ends',
  'class.inheritance': 'whether it may be extended',
  property: 'its definition',
  'property.required': 'whether it is required',
  'method.existence': 'its existence',
  'method.object': 'the object it acts on',
  'method.inheritance': 'how it is inherited',
  'method.signature': 'its signature',
  'function.existence': 'its existence',
  'function.signature': 'its signature',
  policy: 'its expression',
  view: 'its definition',
  core: 'its content',
}

export function facetWords(facet: string): string {
  return FACET_WORDS[facet] ?? facet
}

/** The version the author should declare next, when the declared one is refused. */
export function nextVersion(report: ChangeReport): string | undefined {
  if (report.accepted) return undefined
  return report.suggestion ?? report.next ?? report.minimum
}

// ─── Dependencies and compatibility ──────────────────────────────────────────

/**
 * How a dependency's Publications judge, counted over the versions a verdict matters on: those
 * above the one the Domain is built against. A Domain is past every version below it, and a
 * break there asks nothing of it.
 *
 * - `newer`: a Publication carries the built-against revision, and every version above the
 *   highest that does is counted.
 * - `newest`: none does, so nothing places the Domain among the versions. The newest one, which a
 *   new binding would choose, is counted alone.
 */
interface CompatibilityTally {
  scope: 'newer' | 'newest'
  /** counted versions judged compatible */
  holds: number
  /** counted versions judged incompatible */
  breaks: number
  /** counted versions whose verdict could not be read */
  unknown: number
  /** every counted version */
  total: number
  /** every Publication listed */
  listed: number
}

type JudgedPublication = Extract<
  NonNullable<DependencyCompatibility['publications']>,
  { status: 'ok' }
>['value'][number]

/** The Publications a verdict matters on, and how they were chosen (`CompatibilityTally`). */
function consideredOf(
  dependency: DependencyCompatibility,
  publications: readonly JudgedPublication[],
): { scope: CompatibilityTally['scope']; versions: readonly JudgedPublication[] } {
  // highest first, yanked ones chosen only when all are: what a line reference binds to
  const newest = (publications.find((publication) => !publication.yanked) ?? publications[0])
    ?.version
  const carrier = publications.findIndex(
    (publication) => publication.revision === dependency.builtAgainst,
  )
  return carrier === -1
    ? {
        scope: 'newest',
        versions: publications.filter((publication) => publication.version === newest),
      }
    : { scope: 'newer', versions: publications.slice(0, carrier) }
}

export function tally(dependency: DependencyCompatibility): CompatibilityTally | undefined {
  if (dependency.publications?.status !== 'ok') return undefined
  const publications = dependency.publications.value
  const { scope, versions } = consideredOf(dependency, publications)
  const result: CompatibilityTally = {
    scope,
    holds: 0,
    breaks: 0,
    unknown: 0,
    total: versions.length,
    listed: publications.length,
  }
  for (const publication of versions) {
    if (publication.verdict.status !== 'ok') result.unknown += 1
    else if (publication.verdict.value.compatible) result.holds += 1
    else result.breaks += 1
  }
  return result
}

/** A dependency's compatibility in a few words: how the versions that matter judge. */
export function tallyLabel(counts: CompatibilityTally): string {
  if (counts.listed === 0) return 'no Publications'
  if (counts.scope === 'newest') {
    if (counts.unknown > 0) return 'can’t tell on the newest'
    return counts.breaks > 0 ? 'breaks on the newest' : 'holds on the newest'
  }
  if (counts.total === 0) return 'the newest'
  if (counts.breaks === 0 && counts.unknown === 0)
    return counts.total === 1 ? 'holds on the newer one' : `holds on all ${counts.total} newer`
  if (counts.breaks > 0) return `breaks on ${counts.breaks} of ${counts.total} newer`
  return `holds on ${counts.holds} of ${counts.total} newer; ${counts.unknown} can’t tell`
}

// ─── What asks for action ────────────────────────────────────────────────────

/**
 * A cause outside every Domain that keeps the registry unread: the session is signed out, or the
 * registry is out of reach. It is one ask for every Domain it leaves unjudged.
 */
type SessionStatus = Extract<RemoteFailure['status'], 'signed-out' | 'offline'>

const isSessionStatus = (status: string): status is SessionStatus =>
  status === 'signed-out' || status === 'offline'

/** The session causes that kept any of a Domain's registry reads unanswered. */
function sessionStatuses(domain: DomainFacts): Set<SessionStatus> {
  const statuses: string[] = []
  if (domain.standing.status === 'ready') statuses.push(domain.standing.value.index.status)
  if (domain.changes.status === 'ready') statuses.push(domain.changes.value.status)
  if (domain.dependencies.status === 'ready')
    for (const dependency of domain.dependencies.value.dependencies)
      if (dependency.index) statuses.push(dependency.index.status)
  if (domain.compatibility.status === 'ready')
    for (const dependency of domain.compatibility.value.dependencies)
      if (dependency.publications) statuses.push(dependency.publications.status)
  return new Set(statuses.filter(isSessionStatus))
}

/** One Domain an ask concerns. */
export interface AskedDomain {
  domainId: string
  origin: string
  name: string
}

/**
 * One cause that asks the author to act, as the Project panel lists it: its state in a word or two
 * and the Domains it concerns, one row; opened, its sentence, what ends it and the command that
 * does. One cause shared by several Domains is one ask.
 */
export interface Ask {
  key: string
  /** a word or two: `signed out`, `registry unreachable` */
  state: string
  /** the session's causes are quiet: nothing in a Domain is wrong */
  tone: 'warning' | 'muted'
  /** in the Project's order */
  domains: AskedDomain[]
  sentence: string
  /** what ends it */
  remedy?: string
  /** the command that does, shown apart to be copied */
  command?: string
  /** a registry read: reading again is what shows it ended */
  readAgain: boolean
}

const SESSION_ASKS: Record<SessionStatus, Omit<Ask, 'key' | 'domains'>> = {
  'signed-out': {
    state: 'signed out',
    tone: 'muted',
    sentence:
      'Not signed in: the astrale CLI on this machine has no session to read the registry with.',
    remedy: 'Sign in from a terminal, then read again.',
    command: SIGN_IN_COMMAND,
    readAgain: true,
  },
  offline: {
    state: 'registry unreachable',
    tone: 'muted',
    sentence: 'The registry could not be reached.',
    remedy: SESSION_REMEDY.offline,
    readAgain: true,
  },
}

/**
 * What asks the author to act on the Project page: a session cause, said once for every Domain it
 * leaves unjudged, signed out before offline. A Domain's own state is its card's and its line's,
 * never an ask.
 */
export function asksOf(domains: readonly DomainFacts[]): Ask[] {
  const sessions = new Map<SessionStatus, AskedDomain[]>()
  for (const domain of domains) {
    const local = domain.local.status === 'ready' ? domain.local.value : undefined
    const id = domain.summary.id
    const origin = local?.origin ?? domain.summary.origin
    const name = domainName(origin)
    for (const status of sessionStatuses(domain))
      sessions.set(status, [...(sessions.get(status) ?? []), { domainId: id, origin, name }])
  }
  return (['signed-out', 'offline'] as const).flatMap((status): Ask[] => {
    const asked = sessions.get(status)
    return asked ? [{ key: `session:${status}`, ...SESSION_ASKS[status], domains: asked }] : []
  })
}

const STATUS_WORDS: Record<RemoteFailure['status'], string> = {
  'signed-out': 'signed out',
  offline: 'offline',
  'not-found': 'not found',
  refused: 'refused',
  failed: 'can’t tell',
}

/** A remote failure in two words, as a badge or a link label reads it. */
export function statusWords(failure: Pick<RemoteFailure, 'status'>): string {
  return STATUS_WORDS[failure.status]
}
