/**
 * The Project level's sentences: where a Domain stands against its Publications, what changed
 * since the last one and why each change costs its bump, what a dependency version still
 * satisfies, and why a remote fact is not known. Pure: every function reads only the server's
 * answer it is given, so each sentence restates the platform's judgement and never makes one.
 */

import type {
  Bump,
  ChangeReason,
  ChangeReport,
  CompatibilityVerdict,
  DeclaredEnvironments,
  DependencyCompatibility,
  DependencyStanding,
  DomainLocal,
  DomainStanding,
  GitState,
  ObservedValue,
  PublicationChange,
  PublicationRelation,
  Remote,
  RemoteFailure,
  UnsatisfiedAssessment,
} from '@shared/contracts/versions'

import type { DomainFacts, Fact } from './facts'

import { withArticle } from '../inspector/words'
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
    .map((word) =>
      ACRONYMS.has(word.toLowerCase())
        ? word.toUpperCase()
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(' ')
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
      return "can't tell"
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
      return `Can't tell where it stands. ${relation.reason}`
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

/** What the Changes section says of such a report. */
export const UNJUDGED_WITHOUT_ENVIRONMENT =
  'Not judged: the Project declares no Environment, and the platform judges the changes of a Project that can publish. Declare one in astrale.config.ts to have them judged.'

/** The Environments a Domain can publish to. */
export function environmentsSentence(environments: DeclaredEnvironments): string {
  if (!environments.declared)
    return 'The Project declares no Environments: it cannot publish until astrale.config.ts declares one.'
  const names = environments.environments.map((entry) => entry.name)
  const listed =
    names.length === 0
      ? 'no Environment it can read statically'
      : names.length === 1
        ? names[0]!
        : joined(names, 'or')
  const more = environments.complete
    ? ''
    : ' Some entries are not statically readable, so it may declare more.'
  return `Publishes to ${listed}.${more}`
}

// ─── Changes since the last Publication ──────────────────────────────────────

const BUMP_RANK: Record<Bump, number> = { patch: 0, minor: 1, major: 2 }

export function bumpRank(bump: Bump): number {
  return BUMP_RANK[bump]
}

/** `a major bump`, `a minor bump`, `a patch`. */
export function bumpWords(bump: Bump): string {
  return withArticle(bump === 'patch' ? 'patch' : `${bump} bump`)
}

/** The platform's rule for a change's level (`requiredBump`), as the server names its reason. */
export function reasonSentence(reason: ChangeReason): string {
  switch (reason) {
    case 'unsatisfied-requirement':
      return 'A requirement the last Publication satisfied is no longer satisfied: that requires a major bump.'
    case 'addition':
      return 'An addition requires a minor bump.'
    case 'other-change':
      return 'Any other change requires a patch.'
    case 'equivalent-schema':
      return 'A new Schema revision of equivalent meaning requires a patch.'
    case 'code-only':
      return 'New code under the same Schema revision requires a patch.'
  }
}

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

/** The changes, highest bump first, in the order the platform listed them within a bump. */
export function changesByBump(changes: readonly PublicationChange[]): Array<{
  bump: Bump
  changes: PublicationChange[]
}> {
  const groups: Array<{ bump: Bump; changes: PublicationChange[] }> = []
  for (const bump of ['major', 'minor', 'patch'] as const) {
    const members = changes.filter((change) => change.bump === bump)
    if (members.length > 0) groups.push({ bump, changes: members })
  }
  return groups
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

/**
 * A sentence of a change report's verdict: words, or the bump the changes require (and, under the
 * 0.x rule, the one that applies), which a page marks with its chip.
 */
export type ReportSentence = string | { readonly requires: Bump; readonly effective?: Bump }

/** The bump the changes require, in words. */
export function requiresSentence(sentence: Exclude<ReportSentence, string>): string {
  const effective =
    sentence.effective === undefined
      ? ''
      : `; under the 0.x rule that is ${bumpWords(sentence.effective)}`
  return `They require ${bumpWords(sentence.requires)}${effective}.`
}

/** The report's verdict, in the order a reader asks: what is compared, what it requires, and whether the version reaches it. */
export function reportSentences(report: ChangeReport): string[] {
  return reportVerdict(report).map((sentence) =>
    typeof sentence === 'string' ? sentence : requiresSentence(sentence),
  )
}

/** `reportSentences`, the requirement kept as its bumps. */
export function reportVerdict(report: ChangeReport): ReportSentence[] {
  const sentences: ReportSentence[] = []
  if (report.registry === 'unregistered') {
    sentences.push(
      `No Domain ${report.origin} is readable in the registry, so nothing is compared: any version is accepted.`,
    )
    return sentences
  }
  if (report.published) {
    sentences.push(
      `${report.declared} already names a Publication: this report is informational, and publishing it again tags no new version.`,
    )
  }
  if (report.baseline === undefined) {
    sentences.push(
      `No stable version up to ${report.declared} is published, so nothing is compared: ${report.declared} is accepted.`,
    )
    return sentences
  }
  const count = report.changes.length
  if (count === 0) {
    sentences.push(`Nothing changed since ${report.baseline}.`)
  } else {
    sentences.push(`${capital(counted(count, 'change'))} since ${report.baseline}.`)
  }
  if (report.level !== undefined)
    sentences.push({
      requires: report.level,
      ...(report.effective !== undefined && report.effective !== report.level
        ? { effective: report.effective }
        : {}),
    })
  if (report.accepted) {
    if (!report.published) sentences.push(`${report.declared} reaches it.`)
  } else {
    const next = nextVersion(report)
    const minimum =
      report.minimum && report.minimum !== next
        ? ` The smallest version the changes admit is ${report.minimum}.`
        : ''
    sentences.push(
      next
        ? `${report.declared} does not reach it: declare ${next} in package.json.${minimum}`
        : `${report.declared} does not reach it: raise the version in package.json.`,
    )
  }
  return sentences
}

// ─── Dependencies and compatibility ──────────────────────────────────────────

/** Why the Kernel has no versions to read or judge against (`isRegistryOrigin`). */
export const KERNEL_UNPUBLISHED =
  'The Kernel has no Publications: its Schema ships with the SDK a Domain is built with.'

/** Which versions of a dependency carry the revision this Domain is built against. */
export function builtAgainstSentence(dependency: DependencyStanding): string {
  const origin = dependency.origin
  const revision = shortRevision(dependency.builtAgainst)
  const copy = dependency.local
  const local =
    copy === null
      ? ''
      : copy.atBuiltAgainst === true
        ? ' The Project copy is at that revision.'
        : copy.atBuiltAgainst === false
          ? ' The Project copy has moved past it.'
          : ' The Project copy has no known revision.'
  if (dependency.index?.status !== 'ok')
    return `Built against ${origin} revision ${revision}.${local}`
  const carriers = dependency.carriedBy
  if (carriers.length === 0)
    return `Built against ${origin} revision ${revision}, which no Publication carries.${local}`
  return `Built against ${origin} ${carriers.length === 1 ? carriers[0] : joined(carriers)} (revision ${revision}).${local}`
}

/** A verdict in a few words. */
export function verdictLabel(verdict: CompatibilityVerdict): string {
  if (verdict.compatible && verdict.equivalent) return 'equivalent'
  if (verdict.compatible) return 'compatible'
  return `breaks ${counted(verdict.unsatisfied.length, 'requirement')}`
}

/** A verdict as a sentence, about the dependent and one version of its dependency. */
export function verdictSentence(
  verdict: CompatibilityVerdict,
  name: string,
  /** the versions sharing this verdict, when one verdict stands for several of one revision */
  versions?: readonly string[],
): string {
  const several = versions !== undefined && versions.length > 1
  const target = several
    ? joined(versions)
    : verdict.target.kind === 'publication'
      ? verdict.target.version
      : 'the Project copy'
  if (verdict.compatible && verdict.equivalent)
    return `${target} ${several ? 'mean' : 'means'} exactly what ${name} was built against.`
  if (verdict.compatible)
    return `${name} still holds against ${target}: every requirement is satisfied.`
  return `${name} does not hold against ${target}: ${counted(verdict.unsatisfied.length, 'requirement')} ${verdict.unsatisfied.length === 1 ? 'is' : 'are'} unsatisfied.`
}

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

/**
 * The versions the Domain is past: those below the highest Publication that carries the revision
 * it is built against. None when no Publication carries it.
 */
export function pastVersions(dependency: DependencyCompatibility): ReadonlySet<string> {
  if (dependency.publications?.status !== 'ok') return new Set()
  const publications = dependency.publications.value
  const carrier = publications.findIndex(
    (publication) => publication.revision === dependency.builtAgainst,
  )
  return new Set(
    carrier === -1
      ? []
      : publications
          .slice(carrier + 1)
          .filter((publication) => publication.revision !== dependency.builtAgainst)
          .map((publication) => publication.version),
  )
}

/** A dependency's compatibility in a few words: how the versions that matter judge. */
export function tallyLabel(counts: CompatibilityTally): string {
  if (counts.listed === 0) return 'no Publications'
  if (counts.scope === 'newest') {
    if (counts.unknown > 0) return "can't tell on the newest"
    return counts.breaks > 0 ? 'breaks on the newest' : 'holds on the newest'
  }
  if (counts.total === 0) return 'the newest'
  if (counts.breaks === 0 && counts.unknown === 0)
    return counts.total === 1 ? 'holds on the newer one' : `holds on all ${counts.total} newer`
  if (counts.breaks > 0) return `breaks on ${counts.breaks} of ${counts.total} newer`
  return `holds on ${counts.holds} of ${counts.total} newer; ${counts.unknown} can't tell`
}

/** A dependency's compatibility as sentences. */
export function tallySentence(counts: CompatibilityTally, name: string, origin: string): string {
  if (counts.listed === 0) return `The registry lists no Publication of ${origin}.`
  const parts: string[] = []
  const several = counts.past.length !== 1
  if (counts.scope === 'newest') {
    parts.push(
      `No Publication of ${origin} carries the revision ${name} is built against, so only the newest, ${counts.newest}, is judged for it.`,
    )
    parts.push(
      counts.unknown > 0
        ? 'Its verdict could not be read.'
        : counts.breaks > 0
          ? `${name} does not hold against it.`
          : `${name} holds against it.`,
    )
    if (counts.past.length > 0)
      parts.push(
        `Of the other versions, ${joined(counts.past)} ${several ? 'do' : 'does'} not hold.`,
      )
    return parts.join(' ')
  }
  const newer = `${origin} newer than the one it is built against`
  if (counts.total === 0)
    parts.push(`${name} is built against the newest Publication of ${origin}.`)
  else if (counts.breaks === 0 && counts.unknown === 0)
    parts.push(
      counts.total === 1
        ? `${name} holds against the one Publication of ${newer}.`
        : `${name} holds against all ${counts.total} Publications of ${newer}.`,
    )
  else {
    parts.push(
      `${name} holds against ${counts.holds} of the ${counts.total} Publications of ${newer}.`,
    )
    if (counts.breaks > 0)
      parts.push(`${joined(counts.breaking)} ${counts.breaks === 1 ? 'breaks' : 'break'} it.`)
    if (counts.unknown > 0) parts.push(`${counted(counts.unknown, 'verdict')} could not be read.`)
  }
  if (counts.past.length > 0)
    parts.push(
      `${name} is past ${joined(counts.past)}, which no longer ${several ? 'hold' : 'holds'}.`,
    )
  return parts.join(' ')
}

/** How a member uses a requirement, after "Required by X". */
const RELATION_WORDS: Record<string, string> = {
  extends: 'as a parent it extends',
  core: 'in its core Nodes',
  endpoint: 'as a relationship end',
  value: 'as a value type',
  policy: 'in a Policy',
  pattern: 'in a rule pattern',
  abstract: 'as an abstract member it implements',
  selection: 'in a selection',
  capability: 'as a declared capability',
}

/** Why the dependent requires a subject, one usage at a time. */
export function usageSentence(
  usage: UnsatisfiedAssessment['usages'][number],
  home: string,
): string {
  const who =
    usage.key === undefined ? `${originShort(usage.origin)} itself` : keyText(usage.key, home)
  if (usage.relation === 'member') return `as a member of ${who}`
  return `by ${who} ${RELATION_WORDS[usage.relation] ?? `(${usage.relation})`}`
}

/** An unsatisfied requirement in words: the subject and what the compared version does to it. */
export function unsatisfiedParts(
  assessment: UnsatisfiedAssessment,
  target: string,
  home: string,
): KeySentence {
  const subject = capital(keyText(assessment.subject.key, home))
  switch (assessment.state) {
    case 'missing':
      return { subject, verb: 'is missing', rest: ` from ${target}.` }
    case 'added':
      return { subject, verb: 'is new', rest: ` in ${target}.` }
    case 'changed':
      return { subject, verb: 'differs', rest: ` in ${target}: ${facetWords(assessment.facet)}.` }
    case 'equal':
      return {
        subject,
        verb: 'is the same',
        rest: ` in ${target}, yet ${facetWords(assessment.facet)} is unsatisfied.`,
      }
  }
}

/** An unsatisfied requirement as one sentence. */
export function unsatisfiedSentence(
  assessment: UnsatisfiedAssessment,
  target: string,
  home: string,
): string {
  return sentenceOf(unsatisfiedParts(assessment, target, home))
}

/** Every usage of an unsatisfied requirement, folded past `limit`. */
export function usagesSentence(
  usages: UnsatisfiedAssessment['usages'],
  home: string,
  limit = 2,
): string {
  if (usages.length === 0) return ''
  const shown = usages.slice(0, limit).map((usage) => usageSentence(usage, home))
  const more = usages.length - shown.length
  const list = more > 0 ? `${shown.join('; ')}; and ${more} more` : joined(shown)
  return `Required ${list}.`
}

function observed(value: ObservedValue | undefined): string | undefined {
  if (value === undefined) return undefined
  if ('elided' in value) return `a value of ${value.bytes} bytes`
  const text = JSON.stringify(value.value)
  if (text === undefined) return String(value.value)
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

/** A JSON Pointer's last token, unescaped: `/properties/kernel.astrale.ai:class.Named.property.name` → the Key. */
function lastToken(path: string): string {
  const token = path.split('/').pop() ?? path
  return token.replace(/~1/g, '/').replace(/~0/g, '~')
}

/** One difference of an unsatisfied requirement, as a sentence: what is required and what is provided. */
export function differenceSentence(
  difference: UnsatisfiedAssessment['differences'][number],
  home: string,
): string {
  const token = lastToken(difference.path)
  const thing = token.includes(':') ? keyText(token, home) : difference.path || 'the value'
  const required = observed(difference.required)
  const provided = observed(difference.provided)
  if (required !== undefined && provided === undefined)
    return required === 'true'
      ? `${capital(thing)} is required, and absent.`
      : `${capital(thing)} is required as ${required}, and absent.`
  if (required === undefined && provided !== undefined)
    return `${capital(thing)} is provided as ${provided}, which nothing requires.`
  return `${capital(thing)}: requires ${required ?? 'nothing'}, provides ${provided ?? 'nothing'}.`
}

const NOUN_PLURALS: Record<string, string> = {
  Class: 'Classes',
  property: 'properties',
  method: 'methods',
  function: 'functions',
  Policy: 'Policies',
  View: 'Views',
  'core Node': 'core Nodes',
  Integration: 'Integrations',
}

/** What the unsatisfied requirements are about, counted by kind: `3 Classes, 12 properties and 1 Policy`. */
export function unsatisfiedSummary(unsatisfied: readonly UnsatisfiedAssessment[]): string {
  const counts = new Map<string, number>()
  for (const assessment of unsatisfied) {
    const noun = keyWords(assessment.subject.key).noun || assessment.subject.kind
    counts.set(noun, (counts.get(noun) ?? 0) + 1)
  }
  return joined(
    [...counts].map(([noun, count]) => counted(count, noun, NOUN_PLURALS[noun] ?? `${noun}s`)),
  )
}

/** Published versions that share one verdict, because they carry one Schema revision. */
export interface VerdictGroup {
  /** highest first, as the index lists them */
  versions: string[]
  yanked: string[]
  verdict: DependencyCompatibilityVerdict
}

type DependencyCompatibilityVerdict = Extract<
  NonNullable<DependencyCompatibility['publications']>,
  { status: 'ok' }
>['value'][number]['verdict']

/**
 * Each readable version of a dependency with its verdict, versions of one Schema revision
 * (`sameRevisionAs`) shown once. Undefined when the index itself could not be read.
 */
export function verdictGroups(dependency: DependencyCompatibility): VerdictGroup[] | undefined {
  if (dependency.publications?.status !== 'ok') return undefined
  const groups: VerdictGroup[] = []
  const placed = new Map<string, VerdictGroup>()
  for (const publication of dependency.publications.value) {
    const existing = placed.get(publication.version)
    if (existing) {
      existing.versions.push(publication.version)
      if (publication.yanked) existing.yanked.push(publication.version)
      continue
    }
    const group: VerdictGroup = {
      versions: [publication.version],
      yanked: publication.yanked ? [publication.version] : [],
      verdict: publication.verdict,
    }
    groups.push(group)
    if (publication.verdict.status === 'ok')
      for (const same of publication.verdict.value.sameRevisionAs) placed.set(same, group)
  }
  return groups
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
      "Changes can't be judged: the registry has nothing readable for this Domain. It is absent, or this session may not read it.",
    readAgain: true,
  },
  refused: {
    kind: 'unjudged:refused',
    state: 'registry refused',
    tone: 'warning',
    sentence: "Changes can't be judged: the registry refused the read.",
    readAgain: true,
  },
  failed: {
    kind: 'unjudged:failed',
    state: "can't judge",
    tone: 'warning',
    sentence: "Changes can't be judged.",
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
  failed: "can't tell",
}

/** A remote failure in two words, as a badge or a link label reads it. */
export function statusWords(failure: Pick<RemoteFailure, 'status'>): string {
  return STATUS_WORDS[failure.status]
}
