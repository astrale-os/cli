/**
 * The Project level's sentences: where a Domain stands against its Publications, what changed
 * since the last one and why each change costs its bump, what a dependency version still
 * satisfies, and why a remote fact is not known. Pure: every function reads only the server's
 * answer it is given, so each sentence restates the platform's judgement and never makes one.
 */

import type {
  Bump,
  ChangeReport,
  DependencyCompatibility,
  DomainLocal,
  DomainStanding,
  GitState,
  PublicationChange,
  PublicationRelation,
  Remote,
  RemoteFailure,
} from '@shared/contracts/versions'

import type { DomainFacts, Fact } from './facts'

import { keptUnread, valueOf } from './facts'

// ─── Names ───────────────────────────────────────────────────────────────────

/** `shell` for `shell.astrale.ai`. */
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
export interface KeyWords {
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

/**
 * A Key as plain text: `property directory of Group (shell)`. The origin is said only when it is
 * not `home`, the Domain the sentence is about.
 */
export function keyText(key: string, home?: string): string {
  const words = keyWords(key)
  const elsewhere = words.origin !== undefined && words.origin !== home
  const owner = words.of === undefined ? '' : ` of ${words.of}`
  const where = elsewhere ? ` (${originShort(words.origin!)})` : ''
  return `${words.noun ? `${words.noun} ` : ''}${words.name}${owner}${where}`
}

/** A sentence's first word capitalised. */
export function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// ─── Remote facts ────────────────────────────────────────────────────────────

/** The CLI command that signs this machine in: the Studio reads the registry as the CLI does. */
export const SIGN_IN_COMMAND = 'astrale setup'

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

/** A relation as a card's state reads it, in a word or two: its sentence is read on hover. */
export function relationLabel(relation: PublicationRelation): string {
  switch (relation.kind) {
    case 'never-published':
      return 'unpublished'
    case 'same-revision':
      return 'published'
    case 'ahead':
      return 'ahead'
    case 'version-taken':
      return 'version taken'
    case 'behind':
      return 'behind'
    case 'undetermined':
      return 'can’t tell'
  }
}

/** Whether a relation asks the author to act before publishing. */
export function relationNeedsAction(relation: PublicationRelation): boolean {
  return relation.kind === 'version-taken' || relation.kind === 'behind'
}

/** Where a Domain stands against its Publications, as a sentence. */
export function relationSentence(
  relation: PublicationRelation,
  facts: { origin: string | null; declared: string | null },
): string {
  const declared = facts.declared ?? 'its version'
  const origin = facts.origin ?? 'this Domain'
  switch (relation.kind) {
    case 'never-published':
      return relation.registered
        ? `Never published: the registry lists ${origin}, but no Publication of it.`
        : `Never published: the registry has no Domain ${origin} this session can read. It is absent, or this session may not read it.`
    case 'same-revision':
      return `Same revision as the latest Publication, ${relation.latest}: these sources carry the Schema it published.`
    case 'ahead':
      return `Ahead: ${declared} is above the latest Publication, ${relation.latest}, whose Schema revision differs.`
    case 'version-taken':
      return `Version taken: ${declared} is already published under another Schema revision. Raise the version before publishing.`
    case 'behind':
      return `Behind: ${declared} is below the latest Publication, ${relation.latest}, whose Schema revision differs from these sources.`
    case 'undetermined':
      return `Can’t tell where it stands. ${relation.reason}`
  }
}

/** The git provenance a Publish would record. */
export function gitSentence(git: GitState | null): string {
  if (git === null)
    return 'Not in a git repository with a commit: a Publish records no commit, and needs --allow-dirty.'
  const commit = git.commit.slice(0, 7)
  return git.dirty
    ? `At commit ${commit}, with uncommitted changes: a Publish records the tree as dirty, and needs --allow-dirty.`
    : `At commit ${commit}, with a clean working tree.`
}

/**
 * Whether a change report went unjudged because the Project cannot publish: it declares no
 * Environment, and the platform judges the changes of a Project that declares one. That is the
 * Project's state, said where it publishes: it asks nothing of the author's changes.
 */
export function unjudgedWithoutEnvironment(
  local: DomainLocal | undefined,
  answer: Remote<ChangeReport>,
): boolean {
  return answer.status === 'failed' && local !== undefined && !local.environments.declared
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

/**
 * A sentence about a Key in its three parts: the Key said (`subject`), what became of it (`verb`,
 * which a page marks in its state's tone) and the rest, its full stop included.
 */
export interface KeySentence {
  readonly subject: string
  readonly verb: string
  readonly rest: string
}

export const sentenceOf = (parts: KeySentence): string =>
  `${parts.subject} ${parts.verb}${parts.rest}`

/**
 * One change since the baseline, in parts: what changed, and how; none for a change of the build
 * or of the Schema's revision alone, which no Key carries.
 */
export function changeParts(change: PublicationChange, home?: string): KeySentence | undefined {
  if (change.facet === 'build' || change.facet === 'schema') return undefined
  const subject = capital(keyText(change.subject, home))
  const detail = change.detail ? ` (${change.detail})` : ''
  switch (change.state) {
    case 'added':
      return { subject, verb: 'was added', rest: `${detail}.` }
    case 'missing':
      return { subject, verb: 'was removed', rest: `${detail}.` }
    case 'changed':
      return { subject, verb: 'changed', rest: ` ${facetWords(change.facet)}${detail}.` }
  }
}

/** One change since the baseline, as a sentence: what changed, and how. */
export function changeSentence(change: PublicationChange, home?: string): string {
  if (change.facet === 'build') return 'The build changed under the same Schema revision.'
  if (change.facet === 'schema') return 'The Schema has a new revision of equivalent meaning.'
  return sentenceOf(changeParts(change, home)!)
}

/** The bump the changes require, after the 0.x rule, or undefined when nothing was judged. */
export function requiredBump(report: ChangeReport): Bump | undefined {
  return report.effective ?? report.level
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
export interface CompatibilityTally {
  scope: 'newer' | 'newest'
  /** counted versions judged compatible */
  holds: number
  /** counted versions judged incompatible */
  breaks: number
  /** counted versions whose verdict could not be read */
  unknown: number
  /** every counted version */
  total: number
  /** the counted versions that break, highest first */
  breaking: string[]
  /** the newest Publication a new binding would choose, when one is listed */
  newest?: string
  /** the versions not counted that do not hold, highest first: said on the page, never a warning */
  past: string[]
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
): { scope: CompatibilityTally['scope']; versions: readonly JudgedPublication[]; newest?: string } {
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
        ...(newest === undefined ? {} : { newest }),
      }
    : {
        scope: 'newer',
        versions: publications.slice(0, carrier),
        ...(newest === undefined ? {} : { newest }),
      }
}

export function tally(dependency: DependencyCompatibility): CompatibilityTally | undefined {
  if (dependency.publications?.status !== 'ok') return undefined
  const publications = dependency.publications.value
  const { scope, versions, newest } = consideredOf(dependency, publications)
  const result: CompatibilityTally = {
    scope,
    holds: 0,
    breaks: 0,
    unknown: 0,
    total: versions.length,
    breaking: [],
    ...(newest === undefined ? {} : { newest }),
    past: [],
    listed: publications.length,
  }
  for (const publication of publications) {
    const breaks = publication.verdict.status === 'ok' && !publication.verdict.value.compatible
    if (!versions.includes(publication)) {
      if (breaks) result.past.push(publication.version)
    } else if (publication.verdict.status !== 'ok') result.unknown += 1
    else if (breaks) {
      result.breaks += 1
      result.breaking.push(publication.version)
    } else result.holds += 1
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
export type SessionStatus = Extract<RemoteFailure['status'], 'signed-out' | 'offline'>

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
  /** what the ask says of this Domain in a few words, when more than its state: `needs 0.10.0` */
  detail?: string
  /** the reason it was given, where the Domains of one ask were given different ones */
  reason?: string
}

/**
 * One thing that asks the author to act, as the Project panel lists it: its state in a word or
 * two and the Domains it concerns, one row; opened, its sentence, what ends it, the command that
 * does, and the reason given. One cause shared by several Domains is one ask.
 */
export interface Ask {
  key: string
  /** a word or two: `signed out`, `registry refused`, `behind` */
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
  /** the registry's or the platform's own words, their first line */
  reason?: string
  /** the CLI's error code */
  code?: string
  /** a registry read: reading again is what shows it ended */
  readAgain: boolean
}

/** An ask's state as its closed row reads it: one Domain's own words, else the shared state. */
export function askState(ask: Pick<Ask, 'state' | 'domains'>): string {
  const [only, ...rest] = ask.domains
  return rest.length === 0 && only?.detail ? only.detail : ask.state
}

type AskPart = Omit<Ask, 'key' | 'domains' | 'readAgain'> & {
  /** asks of one kind and one cause are one */
  kind: string
  detail?: string
  readAgain?: boolean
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

/** Why a Domain's changes went unjudged, as its ask says it. */
const UNJUDGED: Record<Exclude<RemoteFailure['status'], SessionStatus>, AskPart> = {
  'not-found': {
    kind: 'unjudged:not-found',
    state: 'not in the registry',
    tone: 'warning',
    sentence:
      'Changes can’t be judged: the registry has nothing readable for this Domain. It is absent, or this session may not read it.',
    readAgain: true,
  },
  refused: {
    kind: 'unjudged:refused',
    state: 'registry refused',
    tone: 'warning',
    sentence: 'Changes can’t be judged: the registry refused the read.',
    readAgain: true,
  },
  failed: {
    kind: 'unjudged:failed',
    state: 'can’t judge',
    tone: 'warning',
    sentence: 'Changes can’t be judged.',
    readAgain: true,
  },
}

/** What asks a Domain to act that is its own: never the session's cause, said once for all. */
function askParts(domain: DomainFacts, local: DomainLocal | undefined): AskPart[] {
  const parts: AskPart[] = []
  const declared = local?.declared ?? 'its version'
  if (domain.standing.status === 'ready') {
    const relation = domain.standing.value.relation
    if (relation.kind === 'behind')
      parts.push({
        kind: 'behind',
        state: 'behind',
        tone: 'warning',
        detail: `behind ${relation.latest}`,
        sentence: `Declares a version below the latest Publication: ${declared} against ${relation.latest}.`,
        remedy: 'Raise the version before publishing.',
      })
    if (relation.kind === 'version-taken')
      parts.push({
        kind: 'version-taken',
        state: 'version taken',
        tone: 'warning',
        detail: `${declared} taken`,
        sentence: `Declares ${declared}, already published under another Schema revision.`,
        remedy: 'Raise the version before publishing.',
      })
  }
  if (domain.changes.status === 'ready') {
    const answer = domain.changes.value
    if (answer.status === 'ok') {
      const next = nextVersion(answer.value)
      if (next)
        parts.push({
          kind: 'next-version',
          state: 'version too low',
          tone: 'warning',
          detail: `needs ${next}`,
          sentence: `Declares ${declared}, below the bump its changes require.`,
          remedy: `Declare ${next}.`,
        })
    } else if (!isSessionStatus(answer.status) && !unjudgedWithoutEnvironment(local, answer)) {
      const reason =
        answer.status === 'not-found' ? undefined : answer.message.split('\n')[0]?.trim()
      parts.push({
        ...UNJUDGED[answer.status],
        ...(reason ? { reason } : {}),
        ...(answer.code ? { code: answer.code } : {}),
      })
    }
  }
  if (domain.compatibility.status === 'ready')
    for (const dependency of domain.compatibility.value.dependencies) {
      const counts = tally(dependency)
      if (!counts || counts.breaks === 0) continue
      const name = domainName(dependency.origin)
      parts.push({
        kind: `breaks:${dependency.origin}`,
        state: `breaks on ${name}`,
        tone: 'warning',
        detail:
          counts.scope === 'newest'
            ? `breaks on the newest ${name}`
            : `breaks on ${counts.breaks} newer ${name}`,
        sentence: `Does not hold against ${counts.scope === 'newest' ? `the newest version of ${name}` : `${counted(counts.breaks, 'newer version')} of ${name}`}.`,
      })
    }
  if (local && local.revision === null)
    parts.push({
      kind: 'not-admitted',
      state: 'Schema not admitted',
      tone: 'warning',
      sentence: 'The installed SDK does not admit its Schema.',
      ...(local.revisionError ? { reason: local.revisionError.split('\n')[0]!.trim() } : {}),
    })
  return parts
}

/**
 * What asks the author to act, one ask per cause. A session cause first, said once for every
 * Domain it leaves unjudged. Then, per cause, the Domains it concerns: a version below or already
 * taken, a version that does not reach its changes' bump, a change report that cannot be judged
 * for a reason of its own (a Project that declares no Environment is not one: it has nothing to
 * publish) — one ask per error code, else per reason — a dependency version above the one built
 * against that breaks (`CompatibilityTally`), a Schema its SDK does not admit. Domains with
 * nothing to say are left out, and so is what a Domain its dependencies keep unread would say of
 * itself: the Project's install line asks for that.
 */
export function asksOf(domains: readonly DomainFacts[]): Ask[] {
  const sessions = new Map<SessionStatus, AskedDomain[]>()
  const asks = new Map<string, Ask>()
  for (const domain of domains) {
    const local = domain.local.status === 'ready' ? domain.local.value : undefined
    const id = domain.summary.id
    const origin = local?.origin ?? domain.summary.origin
    const name = domainName(origin)
    for (const status of sessionStatuses(domain))
      sessions.set(status, [...(sessions.get(status) ?? []), { domainId: id, origin, name }])
    // what follows from an unread Schema is not asked: the Project's install line asks for it
    if (keptUnread(domain)) continue
    for (const { kind, detail, readAgain = false, ...part } of askParts(domain, local)) {
      const key = `${kind}:${part.code ?? part.reason ?? ''}`
      const asked: AskedDomain = {
        domainId: id,
        origin,
        name,
        ...(detail ? { detail } : {}),
        ...(part.reason ? { reason: part.reason } : {}),
      }
      const ask = asks.get(key)
      if (ask) ask.domains.push(asked)
      else asks.set(key, { key, ...part, domains: [asked], readAgain })
    }
  }
  // a reason every Domain of an ask was given is the ask's; else each keeps its own
  for (const ask of asks.values()) {
    if (new Set(ask.domains.map((domain) => domain.reason)).size === 1)
      for (const domain of ask.domains) delete domain.reason
    else delete ask.reason
  }
  const session = (['signed-out', 'offline'] as const).flatMap((status): Ask[] => {
    const asked = sessions.get(status)
    return asked ? [{ key: `session:${status}`, ...SESSION_ASKS[status], domains: asked }] : []
  })
  return [...session, ...asks.values()]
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
