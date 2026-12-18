import type { InstalledRelease } from '@astrale-os/sdk/client/schema'
import type { ClientSession } from '@astrale-os/sdk/client/session'
import type { DomainRelease } from '@astrale-os/sdk/release'

import { ResponseError } from '@astrale-os/sdk/client'
import { capabilityKeys } from '@astrale-os/sdk/release'
import {
  bundle,
  K,
  Key,
  renderCron,
  schema,
  type DomainSchema,
  type Revision,
} from '@astrale-os/sdk/schema'
import { acceptVersion, compatibleDependentVersion } from '@astrale-os/sdk/versioning'

import type { AdminRegistryApi } from '../../admin/registry'

import { registryFailure } from '../../admin/registry/failure'
import { reasonCode } from '../../connection/reasons'
import { mapBounded } from '../../lib/concurrency'

/**
 * The install pre-check (Résolution [.78239], Installation [.69634]): before the install is sent,
 * the CLI judges the Domains it reaches on the state it would commit, as the Kernel does at install
 * ([.96185]) in `assertCompatible` (`runtime/schema/compatibility/index.ts` in astrale-os/kernel),
 * with the same SDK calls:
 * - a release the install brings must lack nothing on the closure it was built against, or the
 *   Kernel refuses it SCHEMA_ARTIFACT_INVALID;
 * - each Domain that reaches a brought release through its closure is judged on every Domain the
 *   Host would then serve: what its Schema needs there (`schema.compatibility.schemaIssues`),
 *   whether each capability it declares keeps its kind (`capabilityIssues`) and is still defined
 *   (`defines`). A Domain the install does not bring is excused an issue it already has on its own
 *   pin and on the Host today. What is left refuses a requested Domain SCHEMA_DEPENDENCY_INCOMPATIBLE
 *   and any other SCHEMA_DEPENDENTS_INCOMPATIBLE, each under the dependency the Kernel reports it
 *   against (`runtime/schema/compatibility/refusal.ts`).
 * The Kernel also judges the facts an installation writes (authored Core, uniqueness between
 * Domains, Role bindings), which needs its Registry and is not in the SDK, and it sees every Domain,
 * where the CLI sees those the caller can read and the installed listing names. The pre-check is
 * advisory: the install is sent either way and the Kernel judges everything again.
 */

/** One thing a Domain needs of the Host that serves it and does not find there. */
interface PrecheckIssue {
  readonly question: string
  readonly code: string
  /** A place in the Domain's own release. */
  readonly at: string
  /** The definition the Domain needs there, or the one of its own that needs it. */
  readonly key: string
  readonly message: string
}

/** What became of one Key a Domain needs since it was built, as a Kernel refusal lists it in `changes`. */
interface PrecheckChange {
  readonly key: string
  readonly kind: 'missing' | 'changed' | 'added'
}

/** A release the install brings that lacks something on the closure it was built against. */
interface InvalidRelease {
  readonly origin: string
  readonly issues: readonly PrecheckIssue[]
}

/**
 * A requested Domain that lacks something on the Host the install would commit, under one dependency:
 * the details of the Kernel's SCHEMA_DEPENDENCY_INCOMPATIBLE, with the issues.
 */
interface BrokenDependency {
  readonly origin: string
  readonly dependency: string
  /** The revision of `dependency` the Domain was built against. */
  readonly expected: string
  /** The revision of `dependency` the install leaves served. */
  readonly actual: string
  readonly changes: readonly PrecheckChange[]
  readonly issues: readonly PrecheckIssue[]
}

/**
 * An installed Domain the install does not name and leaves lacking something, under one dependency:
 * one entry of the Kernel's SCHEMA_DEPENDENTS_INCOMPATIBLE, with the issues.
 */
interface BrokenDependent {
  readonly domain: { readonly origin: string; readonly revision: string }
  readonly dependency: string
  /** The revision of `dependency` the installed Domain was built against. */
  readonly expected: string
  /** The revision of `dependency` the install leaves served. */
  readonly actual: string
  readonly changes: readonly PrecheckChange[]
  readonly issues: readonly PrecheckIssue[]
}

/**
 * What the registry offers for one broken dependent ([.69634]): the highest stable non-yanked
 * Publication built against every upgraded revision it breaks on (`compatibleDependentVersion`),
 * none, no answer the registry can give for it, or no answer from the registry.
 */
export type DependentProposal =
  | {
      readonly origin: string
      readonly kind: 'version'
      readonly version: string
      /**
       * Present when that version is served by another deployment than the installed one, whose
       * URL is its issuer ([.60662]): installing it changes the dependent's issuer, which needs
       * the operator's consent. The proposed command does not give that consent.
       */
      readonly issuer?: { readonly from: string; readonly to: string }
    }
  | { readonly origin: string; readonly kind: 'none' }
  | {
      readonly origin: string
      /**
       * It breaks on an upgraded dependency it reaches only through another Domain. A Publication
       * lists its direct dependencies only, so the registry cannot tell which version holds.
       */
      readonly kind: 'indirect'
      readonly dependencies: readonly string[]
    }
  | { readonly origin: string; readonly kind: 'unread'; readonly code: string }

/** Why one root of the install was not judged. */
type SkippedReason =
  /** The CLI could not read what the reference's deployment serves. */
  | 'release-unread'
  /** The release's Schema Bundle could not be read, or is not the one the release names. */
  | 'bundle-unread'
  /** The pre-check itself failed; the install is still sent and the Kernel decides. */
  | 'failed'

/** `--json` of the pre-check: the `precheck` member of an install report or refusal. */
export interface InstallPrecheck {
  /** Domains judged: each release the install brings, and each Domain that reaches one. */
  readonly compared: number
  /** Releases the Kernel refuses SCHEMA_ARTIFACT_INVALID; nothing else is judged beside them. */
  readonly invalid: readonly InvalidRelease[]
  readonly dependencies: readonly BrokenDependency[]
  readonly dependents: readonly BrokenDependent[]
  /** One per broken dependent, in the order the dependents are listed. */
  readonly proposals: readonly DependentProposal[]
  /**
   * The grouped install that adds a compatible version of every broken dependent, present only
   * when the registry offers one for each of them.
   */
  readonly command?: string
  /** Roots the pre-check did not judge, by the reference as written. */
  readonly skipped: readonly { readonly reference: string; readonly reason: SkippedReason }[]
  /**
   * Domains the pre-check could not judge: the Kernel did not show this caller their installed
   * Schema or dependencies, or those of a Domain they import, or the SDK could not judge them. The
   * Kernel still judges them.
   */
  readonly unevaluated: readonly string[]
  /**
   * For each root that declares a schedule before or after the install, what its triggers
   * become (ADR-10). Absent from a pre-check that could not run.
   */
  readonly schedules?: readonly ScheduleListing[]
}

/** The pre-check's verdict before the registry is read for proposals. */
export type PrecheckVerdict = Omit<InstallPrecheck, 'proposals' | 'command' | 'schedules'> & {
  /**
   * For each broken dependent, the upgraded dependencies it breaks on but reaches only through
   * another Domain (outside its direct dependencies). Not part of `--json`.
   */
  readonly indirect: ReadonlyMap<string, readonly string[]>
}

/** One root of the install as the pre-check sees it. */
export type PrecheckRoot =
  | {
      readonly kind: 'release'
      readonly reference: string
      readonly origin: string
      readonly release: DomainRelease
      readonly bundle: bundle.Bundle
    }
  | {
      readonly kind: 'skipped'
      readonly reference: string
      /** Known when the reference names it (a version) or its deployment declared it. */
      readonly origin?: string
      /** The revision the root installs, when the CLI read it. */
      readonly revision?: string
      readonly reason: SkippedReason
    }

/** The Kernel reads the pre-check makes, all under the caller's own authority. */
export type PrecheckKernel = Pick<ClientSession['schema'], 'bundle' | 'dependencies' | 'inspect'>

type Issue = schema.compatibility.Issue
type Generation = schema.compatibility.Generation
type Selection = ReadonlyMap<string, Generation>

/** The Domain each origin is served by, on one side of the install. */
type Served = (origin: string) => Promise<Generation | undefined>

/**
 * At most this many installed Domains are introspected at once to find those an upgrade reaches,
 * the bound Admin keeps when it reads a fleet: Host execution admission is wait-bounded, so an
 * unbounded burst on a busy Host would be refused and leave Domains unevaluated.
 */
const INTROSPECTION_READS_AT_ONCE = 6

/**
 * Judge the install as the Kernel would, from what the caller can read: the installed listing taken
 * before the install, the Kernel's introspection of the installed Domains, and each root's own
 * release bundle. Never throws for a Domain it cannot read: the Domain is reported unevaluated and
 * is not judged.
 */
export async function precheckInstall(
  roots: readonly PrecheckRoot[],
  installed: readonly InstalledRelease[],
  kernel: PrecheckKernel,
): Promise<PrecheckVerdict> {
  const reads = kernelReads(kernel)
  const unevaluated = new Set<string>()
  const listed = new Map(installed.map((entry) => [entry.origin, entry] as const))
  const releases = new Map(
    roots.flatMap((root) => (root.kind === 'release' ? [[root.origin, root] as const] : [])),
  )
  const requested = new Set(
    roots.flatMap((root) => (root.origin === undefined ? [] : [root.origin])),
  )
  const skipped = roots.flatMap((root) =>
    root.kind === 'skipped' ? [{ reference: root.reference, reason: root.reason }] : [],
  )
  const verdict = (
    compared: number,
    found: Pick<PrecheckVerdict, 'invalid' | 'dependencies' | 'dependents' | 'indirect'>,
  ): PrecheckVerdict => ({
    compared,
    ...found,
    skipped,
    unevaluated: [...unevaluated].sort(compareText),
  })

  /** What the Host serves today. */
  const today: Served = async (origin) => {
    const read = await reads.bundle(origin)
    return read === undefined ? undefined : generation(read.bundle.root)
  }
  /** What the Host would serve once the install commits; a skipped root is not known. */
  const after: Served = async (origin) => {
    const root = releases.get(origin)
    if (root !== undefined) return generation(root.bundle.root)
    return requested.has(origin) ? undefined : today(origin)
  }
  /** The capabilities a Domain declares: those of its release, else those it was installed with. */
  const declared = async (origin: string): Promise<readonly Key[] | undefined> => {
    const root = releases.get(origin)
    if (root !== undefined) return capabilityKeys(root.release.requirements.capabilities)
    const read = await reads.bundle(origin)
    return read === undefined ? undefined : capabilityKeys(read.domain.capabilities.requested)
  }

  // A release moves unless the Host already serves that very release (Kernel `assertCompatible`).
  const moved = new Set<string>()
  let upgrade = false
  for (const root of [...releases.values()].sort(byOrigin)) {
    const current = await installedRelease(root.origin, listed, reads)
    if (current === root.release.digest) continue
    moved.add(root.origin)
    if (current !== undefined) upgrade = true
  }
  if (moved.size === 0) {
    return verdict(0, { invalid: [], dependencies: [], dependents: [], indirect: new Map() })
  }
  // The Kernel a release was built for when its closure names none: the one serving it today.
  const kernelDomain = await today(K.origin)

  // Each brought release, alone on the closure it was built against (Kernel `ownIssues`).
  const invalid: InvalidRelease[] = []
  for (const origin of [...moved].sort(compareText)) {
    const domain = (await after(origin))!
    try {
      const pin = built(domain, kernelDomain)
      const issues = [
        ...schema.compatibility.schemaIssues(domain, pin),
        ...gone((await declared(origin))!, pin),
      ]
      if (issues.length > 0) invalid.push({ origin, issues: issues.map(plain) })
    } catch {
      unevaluated.add(origin)
    }
  }
  if (invalid.length > 0) {
    return verdict(moved.size, { invalid, dependencies: [], dependents: [], indirect: new Map() })
  }

  // The Domains served after the install, by the origins of their closure. Only an upgrade can
  // reach an installed Domain: no installed Domain imports one the Host does not serve yet.
  const closures = new Map<string, readonly string[]>(
    [...releases.values()].map((root) => [root.origin, root.bundle.closure.map(originOf)] as const),
  )
  if (upgrade) {
    const others = installed
      .filter((entry) => !requested.has(entry.origin))
      .map(({ origin }) => origin)
      .sort(compareText)
    const bound = await mapBounded(
      others,
      INTROSPECTION_READS_AT_ONCE,
      async (origin) => [origin, await reads.dependencies(origin)] as const,
    )
    for (const [origin, read] of bound) {
      if (read === undefined) unevaluated.add(origin)
      else closures.set(origin, read.dependencies.map(originOf))
    }
  }

  // Each Domain that reaches a moved release, judged on the Host the install would commit
  // (Kernel `lost`).
  let compared = 0
  const dependencies: BrokenDependency[] = []
  const dependents: BrokenDependent[] = []
  const indirect = new Map<string, string[]>()
  for (const origin of reaching(closures, moved)) {
    const judged = await judge(origin)
    if (judged === undefined) {
      unevaluated.add(origin)
      continue
    }
    compared += 1
    const { domain, failures } = judged
    for (const { provider, issues, changes } of failures) {
      const entry = { ...provider, changes, issues: issues.map(plain) }
      if (requested.has(origin)) {
        dependencies.push({ origin, ...entry })
        continue
      }
      dependents.push({ domain: { origin, revision: domain.revision }, ...entry })
      const direct = Object.values(domain.source.dependencies).some(
        (dependency) => dependency.origin === provider.dependency,
      )
      if (!direct) indirect.set(origin, [...(indirect.get(origin) ?? []), provider.dependency])
    }
  }
  return verdict(compared, { invalid, dependencies, dependents, indirect })

  /** What `origin` lacks after the install, by dependency; undefined when it cannot be judged. */
  async function judge(origin: string) {
    const domain = await after(origin)
    const keys = await declared(origin)
    if (domain === undefined || keys === undefined) return undefined
    try {
      const pin = built(domain, kernelDomain)
      const needed = [...pin.keys(), ...keys.map((key) => Key.origin(key))]
      const served = await selection(needed, after)
      if (served === undefined) return undefined
      const found = [
        ...schema.compatibility.schemaIssues(domain, served),
        ...schema.compatibility.capabilityIssues(keys, pin, served),
        ...gone(keys, served),
      ]
      if (found.length === 0) return { domain, failures: [] }
      // A brought release has none on its own pin, so it is excused none.
      const onPin = moved.has(origin) ? [] : schema.compatibility.schemaIssues(domain, pin)
      let left: readonly Issue[] = found
      if (onPin.length > 0) {
        const before = await selection(needed, today)
        if (before === undefined) return undefined
        left = unexcused(found, onPin, schema.compatibility.schemaIssues(domain, before))
      }
      return { domain, failures: byProvider(origin, pin, served, left, moved) }
    } catch {
      return undefined
    }
  }
}

/**
 * The issues the Kernel holds against a Domain once an install commits: those `found` on the Host it
 * would commit, less each one the Domain already has `onPin`, the closure it was built against, and
 * `today`, on the Host before the install. An older builder admitted such a release, and the install
 * takes nothing from it. Two issues are the same when they name the same question, code, place and
 * Key; only a Schema issue is ever excused, because only Schema issues are compared.
 */
export function unexcused(
  found: readonly Issue[],
  onPin: readonly Issue[],
  today: readonly Issue[],
): readonly Issue[] {
  const excused = today.filter((issue) => onPin.some((one) => sameIssue(one, issue)))
  return found.filter((issue) => !excused.some((one) => sameIssue(one, issue)))
}

function sameIssue(left: Issue, right: Issue): boolean {
  return (
    left.question === right.question &&
    left.code === right.code &&
    left.at === right.at &&
    left.key === right.key
  )
}

/**
 * The declared capabilities `selection` no longer defines. The Kernel finds such a capability in the
 * facts the installation writes, where its authority Edge has no target: SCOPE_TARGET_NOT_FOUND
 * (AUTHORITY_TARGET_UNPROJECTED before the Kernel stated causes) on the same Key, at that Edge,
 * which the CLI does not build; here `at` names the Key.
 */
function gone(keys: readonly Key[], selection: Selection): readonly Issue[] {
  return keys.flatMap((key) =>
    schema.compatibility.defines(selection.get(Key.origin(key)), key)
      ? []
      : [
          {
            question: 'data',
            code: 'SCOPE_TARGET_NOT_FOUND',
            at: key,
            key,
            message: `${key} is declared as a capability and is not defined.`,
          } satisfies Issue,
        ],
  )
}

/**
 * The Domains the release of `domain` was built against, with itself, the Kernel first (Kernel
 * `built`, `runtime/schema/compatibility/host.ts`). One that imports nothing was built for a Kernel
 * no record names: `kernel`, the one serving it today, is the closest there is.
 */
function built(domain: Generation, kernel: Generation | undefined): Selection {
  const closure = bundle.create(domain.source).closure.map(generation)
  return new Map(
    [...(kernel === undefined ? [] : [kernel]), ...closure, domain].map(
      (entry) => [entry.origin, entry] as const,
    ),
  )
}

/** The Domains served at `origins`, or undefined when one cannot be read. */
async function selection(
  origins: readonly string[],
  served: Served,
): Promise<Selection | undefined> {
  const entries = await Promise.all(
    [...new Set([K.origin, ...origins])].map(
      async (origin) => [origin, await served(origin)] as const,
    ),
  )
  const found = new Map<string, Generation>()
  for (const [origin, domain] of entries) {
    if (domain !== undefined) found.set(origin, domain)
    // The Kernel's own Domain completes a selection; every other origin is needed.
    else if (origin !== K.origin) return undefined
  }
  return found
}

/** What fails one dependency of a Domain: the issues, and the changes the Kernel's refusal states. */
interface Failure {
  readonly provider: Pick<BrokenDependency, 'dependency' | 'expected' | 'actual'>
  readonly issues: readonly Issue[]
  readonly changes: readonly PrecheckChange[]
}

/**
 * The issues of `origin` under the dependency each is reported against, in the order of the closure
 * it was built against, the Kernel first (Kernel `byProvider`). A data issue counts only when the
 * Schema has none.
 */
function byProvider(
  origin: string,
  pin: Selection,
  served: Selection,
  found: readonly Issue[],
  moved: ReadonlySet<string>,
): readonly Failure[] {
  const schemaFound = found.filter(({ question }) => question !== 'data')
  const providers = new Map<string, { provider: Failure['provider']; issues: Issue[] }>()
  for (const issue of schemaFound.length > 0 ? schemaFound : found) {
    const provider = providerOf(origin, pin, served, issue.key, moved)
    const entry = providers.get(provider.dependency) ?? { provider, issues: [] }
    entry.issues.push(issue)
    providers.set(provider.dependency, entry)
  }
  const order = [...pin.keys()]
  return [...providers.values()]
    .sort(
      (left, right) =>
        rank(order, left.provider.dependency) - rank(order, right.provider.dependency),
    )
    .map(({ provider, issues }) => ({ provider, issues, changes: changesOf(pin, served, issues) }))
}

/**
 * The dependency an issue is reported against (Kernel `providerOf`): one served at another revision
 * than the Domain was built against, and moved by the install; there, the owner of what the Domain
 * needs, else the Kernel, else the first.
 */
function providerOf(
  origin: string,
  pin: Selection,
  served: Selection,
  key: Key,
  moved: ReadonlySet<string>,
): Failure['provider'] {
  const revision = (dependency: Generation) =>
    served.get(dependency.origin)?.revision ?? dependency.revision
  const imports = [...pin.values()].filter((entry) => entry.origin !== origin)
  const drifted = imports.filter((entry) => revision(entry) !== entry.revision)
  const recent = drifted.filter((entry) => moved.has(entry.origin))
  const candidates = [recent, drifted].find(({ length }) => length > 0) ?? imports
  const named = (name: string) => candidates.find((entry) => entry.origin === name)
  const dependency = named(Key.origin(key)) ?? named(K.origin) ?? candidates[0]
  if (dependency === undefined) {
    // A Domain that imports nothing, judged without a readable Kernel: what it needs names its owner.
    const owner = Key.origin(key)
    const actual = served.get(owner)?.revision ?? ''
    return { dependency: owner, expected: actual, actual }
  }
  return {
    dependency: dependency.origin,
    expected: dependency.revision,
    actual: revision(dependency),
  }
}

/** One change for each Key a Domain needs: what became of it since the Domain was built. */
function changesOf(
  pin: Selection,
  served: Selection,
  found: readonly Issue[],
): readonly PrecheckChange[] {
  return [...new Set(found.map(({ key }) => key))].map((key) => {
    const owner = served.get(Key.origin(key))
    if (!schema.compatibility.defines(owner, key)) return { key, kind: 'missing' }
    const known = schema.compatibility.defines(pin.get(Key.origin(key)) ?? owner, key)
    return { key, kind: known ? 'changed' : 'added' }
  })
}

/**
 * Every Domain that can tell the state the install commits from the one without the moved releases:
 * each moved one, and each whose closure names a reached one (Kernel `reaching`).
 */
function reaching(
  closures: ReadonlyMap<string, readonly string[]>,
  moved: ReadonlySet<string>,
): readonly string[] {
  const reached = new Set(moved)
  for (let size = -1; size !== reached.size;) {
    size = reached.size
    for (const [origin, closure] of closures)
      if (closure.some((dependency) => reached.has(dependency))) reached.add(origin)
  }
  return [...reached].sort(compareText)
}

/**
 * The release digest the Host serves at `origin` today, `local` for a Domain installed from an
 * artifact, or undefined when the caller reads none there. The listing omits builtin and local
 * installations, which introspection still shows.
 */
async function installedRelease(
  origin: string,
  listed: ReadonlyMap<string, InstalledRelease>,
  reads: KernelReads,
): Promise<string | undefined> {
  const entry = listed.get(origin)
  if (entry !== undefined) return entry.pin.kind === 'release' ? entry.pin.release : 'local'
  const info = await reads.inspect(origin)
  return info === undefined ? undefined : (info.release?.digest ?? 'local')
}

/** Resolved Domains, one per Schema document, as the SDK resolves each once. */
const generations = new WeakMap<DomainSchema, Generation>()

function generation(source: DomainSchema): Generation {
  let resolved = generations.get(source)
  if (resolved === undefined) {
    resolved = schema.resolve(source)
    generations.set(source, resolved)
  }
  return resolved
}

/** An issue as `--json` prints it. */
function plain({ question, code, at, key, message }: Issue): PrecheckIssue {
  return { question, code, at, key, message }
}

/**
 * The Kernel's introspection of the installed Domains, one read per origin and kind. A refused or
 * failed read answers undefined; the caller decides what it leaves unevaluated.
 */
function kernelReads(kernel: PrecheckKernel) {
  const once = <Value>(load: (origin: Key.Origin) => Promise<Value>) => {
    const reads = new Map<string, Promise<Value | undefined>>()
    return (origin: string): Promise<Value | undefined> => {
      let read = reads.get(origin)
      if (read === undefined) {
        read = load(origin as Key.Origin).catch(() => undefined)
        reads.set(origin, read)
      }
      return read
    }
  }
  return {
    bundle: once((origin) => kernel.bundle(origin)),
    inspect: once((origin) => kernel.inspect(origin)),
    dependencies: once((origin) => kernel.dependencies(origin)),
  }
}

type KernelReads = ReturnType<typeof kernelReads>

function originOf({ origin }: { readonly origin: string }): string {
  return origin
}

function rank(order: readonly string[], origin: string): number {
  const index = order.indexOf(origin)
  return index === -1 ? order.length : index
}

/**
 * For each broken dependent, read its Publications in the registry and pick the highest stable
 * non-yanked version built against every upgraded revision it breaks on ([.69634]). The selection
 * stays in `@astrale-os/sdk/versioning`, and an index entry whose version the SDK does not accept
 * is never a compatible dependent. A Domain the caller cannot read in the registry has no published
 * version for it; any other registry failure leaves that dependent without a proposal. Every
 * dependent given here reaches what it breaks on directly: a Publication lists its direct
 * dependencies only, so the caller answers the others as `indirect`.
 */
export async function proposeDependentVersions(
  dependents: readonly BrokenDependent[],
  installed: readonly InstalledRelease[],
  registry: Pick<AdminRegistryApi, 'index'>,
): Promise<readonly DependentProposal[]> {
  const targets = new Map<string, { origin: string; revision: Revision }[]>()
  for (const dependent of dependents) {
    const list = targets.get(dependent.domain.origin) ?? []
    if (!list.some(({ origin }) => origin === dependent.dependency)) {
      list.push({ origin: dependent.dependency, revision: dependent.actual as Revision })
    }
    targets.set(dependent.domain.origin, list)
  }
  return Promise.all(
    [...targets].map(async ([origin, upgraded]): Promise<DependentProposal> => {
      let publications
      try {
        publications = (await registry.index(origin)).publications
      } catch (error) {
        const { code } = registryFailure(error, 'read')
        return code === 'REGISTRY_DOMAIN_NOT_FOUND'
          ? { origin, kind: 'none' }
          : { origin, kind: 'unread', code }
      }
      const candidates = publications.flatMap((entry) => {
        try {
          // The registry names revisions as text; the selection compares them exactly.
          const dependencies = entry.dependencies as readonly {
            readonly origin: string
            readonly revision: Revision
          }[]
          return [{ ...entry, version: acceptVersion(entry.version), dependencies }]
        } catch {
          return []
        }
      })
      const [first, ...rest] = upgraded
      const holding = candidates.filter((candidate) =>
        rest.every((target) =>
          candidate.dependencies.some(
            (dependency) =>
              dependency.origin === target.origin && dependency.revision === target.revision,
          ),
        ),
      )
      // Every dependent listed here has at least one upgraded dependency.
      const version = compatibleDependentVersion(holding, first!)
      if (version === undefined) return { origin, kind: 'none' }
      const issuer = issuerChange(
        installed.find((entry) => entry.origin === origin),
        holding.find((candidate) => candidate.version === version)?.url,
      )
      return { origin, kind: 'version', version, ...(issuer === undefined ? {} : { issuer }) }
    }),
  )
}

/**
 * The issuer change installing a Publication served at `url` makes: each deployment is its own
 * issuer, its URL ([.60662]), so another deployment than the installed issuer's changes it.
 */
function issuerChange(
  current: InstalledRelease | undefined,
  url: string | undefined,
): { readonly from: string; readonly to: string } | undefined {
  if (current === undefined || url === undefined) return undefined
  const to = urlOrigin(url)
  if (to === undefined || to === urlOrigin(current.issuer)) return undefined
  return { from: current.issuer, to }
}

function urlOrigin(input: string): string | undefined {
  try {
    return new URL(input).origin
  } catch {
    return undefined
  }
}

/**
 * What one declared schedule makes the Kernel do, as the pre-check shows it: the calendar as one
 * cron text, the zone it is read in, and the options a tick follows. `overlap` and `input` are
 * spelled out with the defaults an accepted Schema omits (`skip`, `{}`).
 */
export interface ScheduleDeclaration {
  readonly cron: string
  readonly timezone: string
  readonly overlap: 'skip' | 'allow'
  /** Seconds a tick may still start late; absent means no limit. */
  readonly maxDelay?: number
  readonly input: unknown
}

/** One schedule of a root, and what the install does to it. */
export interface ScheduleEntry {
  /** The callable it starts: a Function's name, or `Class.method` for a static Method. */
  readonly callable: string
  /** Its stable name within the callable (`default` when the declaration names none). */
  readonly name: string
  /**
   * `added` when the active Bundle declares no schedule of that callable and name, or could not
   * be read (the listing says so); `removed` when only the active Bundle declares it.
   */
  readonly change: 'added' | 'changed' | 'removed' | 'unchanged'
  /** What the install leaves declared; absent for a removed schedule. */
  readonly declared?: ScheduleDeclaration
  /** What the active Bundle declares; present for a changed or removed schedule. */
  readonly previous?: ScheduleDeclaration
  /** What a changed schedule changes, in declaration order. */
  readonly changed?: readonly (keyof ScheduleDeclaration)[]
}

/** The schedules one root declares before and after the install, each acting as that root. */
export interface ScheduleListing {
  readonly origin: string
  /**
   * `read`: compared with the active Bundle; `absent`: a first install, so every schedule is new;
   * `unread`: the caller could not read the active Bundle, so every schedule is listed as added.
   */
  readonly active: 'read' | 'absent' | 'unread'
  readonly schedules: readonly ScheduleEntry[]
}

/**
 * The schedules each root of the install declares, compared with its active Bundle: what is new,
 * changed or removed. A trigger enters the Domain revision, so a root installed again at its
 * active revision changes none and its active Bundle is not read. The Kernel neither asks for nor
 * records a consent to schedules (ADR-10, decision 5): this only informs the operator. A root
 * whose own Bundle could not be read is not listed: its schedules are unknown.
 */
export async function precheckSchedules(
  roots: readonly PrecheckRoot[],
  installed: readonly InstalledRelease[],
  kernel: Pick<PrecheckKernel, 'bundle'>,
): Promise<readonly ScheduleListing[]> {
  const listings = await Promise.all(
    roots.map(async (root): Promise<ScheduleListing | undefined> => {
      if (root.kind !== 'release') return undefined
      const candidate = declaredSchedules(root.bundle.root)
      const listed = installed.find((entry) => entry.origin === root.origin)
      if (listed?.revision === root.release.schema.revision) {
        return scheduleListing(root.origin, 'read', candidate, candidate)
      }
      let active: readonly DeclaredSchedule[]
      try {
        active = declaredSchedules((await kernel.bundle(root.origin as Key.Origin)).bundle.root)
      } catch (error) {
        // The listing omits builtin and local installations: only the Kernel says none is there.
        const absent = listed === undefined && isAbsentDomain(error)
        return scheduleListing(root.origin, absent ? 'absent' : 'unread', candidate, [])
      }
      return scheduleListing(root.origin, 'read', candidate, active)
    }),
  )
  return listings.filter(
    (listing): listing is ScheduleListing => listing !== undefined && listing.schedules.length > 0,
  )
}

/**
 * Whether reading an origin found no installed Domain: the Kernel answers an origin that is not
 * installed with 1003 and reason SCHEMA_NOT_FOUND. An exact 3002 says the same.
 */
export function isAbsentDomain(error: unknown): boolean {
  if (!(error instanceof ResponseError)) return false
  return (
    error.code === 3002 || (error.code === 1003 && reasonCode(error.reason) === 'SCHEMA_NOT_FOUND')
  )
}

/** One declared schedule, keyed by its callable and name. */
interface DeclaredSchedule {
  readonly callable: string
  readonly name: string
  readonly declaration: ScheduleDeclaration
}

/**
 * Every schedule a Schema declares: each trigger of a Function and of a static Method of one of
 * its Classes. The accepted Schema keeps them in Unicode order of their names, each with a
 * canonical calendar (never cron text) that `renderCron` spells as the Kernel's `Schedule.status`
 * does, an explicit name and zone, `overlap` only as `allow`, and `input` and `maxDelay` only
 * when declared.
 */
function declaredSchedules(root: schema.DomainSchema): readonly DeclaredSchedule[] {
  const callables = [
    ...Object.entries(root.functions).map(([name, definition]) => [name, definition] as const),
    ...Object.entries(root.classes).flatMap(([owner, definition]) =>
      Object.entries('methods' in definition ? definition.methods : {})
        .filter(([, method]) => method.static)
        .map(([name, method]) => [`${owner}.${name}`, method] as const),
    ),
  ].sort(([left], [right]) => compareText(left, right))
  return callables.flatMap(([callable, definition]) =>
    (definition.trigger ?? []).map((trigger) => ({
      callable,
      name: trigger.name,
      declaration: {
        cron: renderCron(trigger.calendar),
        timezone: trigger.timezone,
        overlap: trigger.overlap ?? 'skip',
        ...(trigger.maxDelay === undefined ? {} : { maxDelay: trigger.maxDelay }),
        input: trigger.input ?? {},
      },
    })),
  )
}

function scheduleListing(
  origin: string,
  active: ScheduleListing['active'],
  candidate: readonly DeclaredSchedule[],
  current: readonly DeclaredSchedule[],
): ScheduleListing {
  const key = ({ callable, name }: DeclaredSchedule) => `${callable}\u0000${name}`
  const before = new Map(current.map((schedule) => [key(schedule), schedule] as const))
  const after = new Set(candidate.map(key))
  const schedules: ScheduleEntry[] = candidate.map((schedule): ScheduleEntry => {
    const previous = before.get(key(schedule))
    const base = {
      callable: schedule.callable,
      name: schedule.name,
      declared: schedule.declaration,
    }
    if (previous === undefined) return { ...base, change: 'added' }
    const changed = changedMembers(previous.declaration, schedule.declaration)
    return changed.length === 0
      ? { ...base, change: 'unchanged' }
      : { ...base, change: 'changed', previous: previous.declaration, changed }
  })
  for (const schedule of current) {
    if (after.has(key(schedule))) continue
    schedules.push({
      callable: schedule.callable,
      name: schedule.name,
      change: 'removed',
      previous: schedule.declaration,
    })
  }
  schedules.sort(
    (left, right) =>
      compareText(left.callable, right.callable) || compareText(left.name, right.name),
  )
  return { origin, active, schedules }
}

function changedMembers(
  before: ScheduleDeclaration,
  after: ScheduleDeclaration,
): readonly (keyof ScheduleDeclaration)[] {
  return (['cron', 'timezone', 'overlap', 'maxDelay', 'input'] as const).filter(
    (member) => !sameValue(before[member], after[member]),
  )
}

/** Structural equality of two portable values, whatever the order of their object members. */
function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return false
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => sameValue(item, right[index]))
    )
  }
  const leftKeys = Object.keys(left)
  const rightRecord = right as Record<string, unknown>
  return (
    leftKeys.length === Object.keys(right).length &&
    leftKeys.every(
      (member) =>
        Object.hasOwn(rightRecord, member) &&
        sameValue((left as Record<string, unknown>)[member], rightRecord[member]),
    )
  )
}

function byOrigin(left: { readonly origin?: string }, right: { readonly origin?: string }): number {
  return compareText(left.origin ?? '', right.origin ?? '')
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
