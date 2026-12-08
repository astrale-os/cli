/**
 * The access facts Live reads of an instance, behind one interface: what someone reaches and why
 * (`reach`: the way in, its witness, the condition left), who reaches something (`whoReaches`), and
 * whom a Policy admits (`whoMatches`). The page asks nothing else.
 *
 * Today it is answered with what an instance offers: the Kernel's own `Identity.can`, as whoever
 * the instance can be viewed as; the engine (`./engine`) on what its root reads of each identity's
 * composition; and the installed Schema. Where an answer needs a primitive the Kernel does not
 * offer yet, it says so (`Missing`), and never guesses. Each such primitive is a seam
 * (`KernelPrimitives`): given one, the instance answers in the engine's place.
 * `docs/access-primitives.md` proposes each.
 */

import type { ClassRef } from '@astrale-os/kernel-dsl/v1/addressing'
import type { LivePolicyCheck, LiveRef } from '@shared/contracts/live'

import { CHECKS_LIMIT, rootReader } from '@shared/contracts/live'
import { errorMessage } from '@shared/error-message'

import { isNoAccess, isViewRefused, liveSourcesOf, releaseReader } from '../sources'
import { signsInOf } from '../view-as'
import { COMPOSITION, type Facts, refPathsOf, residualOf, witnessOf } from './engine/residual'
import { type AccessModel, type Check, policyGateId, type Thing } from './model'
import {
  type Leaf,
  leafOfResidual,
  MISSING,
  type Missing,
  ROOT_VERDICT,
  type Verdict,
  verdictOf,
} from './verdicts'

/** The instance's root, as Access names it. */
export const ROOT = 'root'

export type WhoKind = 'root' | 'person' | 'group' | 'role' | 'identity'

/** Someone Access asks about: an Identity of the instance, or its root. */
export interface Who {
  readonly id: string
  readonly name: string
  readonly kind: WhoKind
  readonly classKey?: string
  readonly detail?: string
  /** the instance can be viewed as them; undefined when the root could not read it */
  readonly signsIn?: boolean
}

/** How an identity's composition joins it to another: the Kernel's three relationships. */
export type Joined = 'extends' | 'constrained' | 'excluded'

/** An identity someone acts through, and how: each step of their composition, as read. */
export interface Member {
  readonly id: string
  readonly name: string
  readonly kind: WhoKind
  readonly classKey: string
  /** whom it is reached from: the identity asked, or another member */
  readonly from: string
  readonly joined: Joined
}

/** What someone reaches, and why. */
export interface Reach {
  readonly who: Who
  /** the identities they act through, as the root read their composition */
  readonly through: readonly Member[]
  /** their composition was read only in part: a member's own was cut, or too deep */
  readonly partly?: true
  /** each check, decided for them, by check id */
  readonly leaves: ReadonlyMap<string, Leaf>
  /** each site, by `<thing id>#<op>` */
  readonly verdicts: ReadonlyMap<string, Verdict>
  /** why the instance refused to be viewed as them, when it did */
  readonly refused?: string
}

/** Those asked, each with what they reach; `partial` when more may, unasked. */
export interface WhoAnswer {
  readonly reaches: readonly Reach[]
  readonly partial?: Missing
}

/** The access facts the page reads: an instance's today; a Kernel's own, once it has them. */
export interface AccessFacts {
  /** the identities worth asking about: the root, and the relevant few of each kind */
  who(signal: AbortSignal): Promise<readonly Who[]>
  /** what `who` reaches, and why */
  reach(who: Who, signal: AbortSignal): Promise<Reach>
  /** who of `among` reaches a thing, at each of its sites */
  whoReaches(thing: string, among: readonly Who[], signal: AbortSignal): Promise<WhoAnswer>
  /** who of `among` a Policy admits, wherever it is checked */
  whoMatches(policy: string, among: readonly Who[], signal: AbortSignal): Promise<WhoAnswer>
  /** lets go of whatever was held to answer: each identity the instance was viewed as */
  dispose(): void
}

/**
 * The Kernel primitives Access waits for (`docs/access-primitives.md`). None exists yet; each, once
 * given, answers in the engine's place, and its `Missing` is no longer said.
 */
export interface KernelPrimitives {
  /** `Identity.can` for any identity, not only the one the instance is viewed as */
  readonly canFor?: (
    who: string,
    checks: readonly LivePolicyCheck[],
    signal: AbortSignal,
  ) => Promise<readonly boolean[]>
  /** why a check holds for someone: the identity of their composition that holds it */
  readonly explain?: (
    who: string,
    check: LivePolicyCheck,
    signal: AbortSignal,
  ) => Promise<{ readonly witness?: string } | undefined>
  /** every identity a site admits */
  readonly whoCan?: (
    site: { readonly thing: string; readonly op: string },
    signal: AbortSignal,
  ) => Promise<readonly string[]>
  /** every identity a Policy admits, as a Query filters by it (#865) */
  readonly policyFilter?: (policy: LiveRef, signal: AbortSignal) => Promise<readonly string[]>
}

/** The Shell's people and groups. */
const PEOPLE = 'shell.astrale.ai:class.User'
const GROUPS = 'shell.astrale.ai:class.Group'
/** How many of each kind are asked about, before anyone is searched for. */
const FEW = 6
/** How deep, and how many identities, a composition is read. */
const DEPTH = 4
const MEMBERS = 32
/** How far a Class's Nodes are counted for a share. */
const UP_TO = 1_000
/** How long a Reach read is lent to whoever asks again: long enough to share, short enough to refresh. */
const FRESH_MS = 10_000

const JOINED: Readonly<Record<string, Joined>> = {
  [COMPOSITION[0]!]: 'extends',
  [COMPOSITION[1]!]: 'constrained',
  [COMPOSITION[2]!]: 'excluded',
}

/** A rule's part names something the root's reads did not settle. */
const UNSETTLED: Missing = {
  why: 'Part of this rule names something Live can’t read as the instance’s root yet.',
}

/** A Class key, as a ref: `<origin>:class.<name>`. */
function refOfKey(key: string): ClassRef | undefined {
  const at = key.indexOf(':class.')
  return at <= 0
    ? undefined
    : { origin: key.slice(0, at), kind: 'class', name: key.slice(at + ':class.'.length) }
}

export function kindOf(classKey: string | undefined, origin: string): WhoKind {
  if (classKey === PEOPLE) return 'person'
  if (classKey === GROUPS) return 'group'
  if (classKey?.endsWith(':class.Role') || classKey?.startsWith(`${origin}:`)) return 'role'
  return 'identity'
}

export const siteKey = (thing: string, op: string) => `${thing}#${op}`

/** The instance's root, as someone Access asks about: its own identity, when proven. */
export const rootWho = (root?: string): Who => ({
  id: ROOT,
  name: 'Root',
  kind: 'root',
  ...(root ? { detail: root } : {}),
  signsIn: true,
})

/** Whether the instance can be viewed as them: one who signs in, or a person not known not to. */
export const viewable = (who: Who): boolean =>
  who.kind !== 'root' &&
  (who.signsIn === true || (who.signsIn === undefined && who.kind === 'person'))

/** The checks of every site, once each. */
const checksOf = (model: AccessModel): Check[] =>
  model.things.flatMap((thing) => thing.sites.flatMap((site) => site.checks))

/** Access facts of an instance, for the Domain `model` reads. */
export function instanceAccess({
  instance,
  model,
  root,
  keep,
  primitives = {},
}: {
  instance: string
  model: AccessModel
  /** the root's own identity, when proven */
  root?: string
  /** whom View as views the instance as: its session is View as's to let go */
  keep?: string
  primitives?: KernelPrimitives
}): AccessFacts {
  const asRoot = liveSourcesOf(rootReader(instance))
  const checks = checksOf(model)
  /** each Reach read, kept while in flight and a short while after (`FRESH_MS`) */
  const reaches = new Map<string, { promise: Promise<Reach>; settled?: number }>()
  /** each identity the instance was viewed as, to ask it */
  const viewed = new Set<string>()
  /** counts each `dispose`: a read begun before it lets go what it opened once it ends */
  let generation = 0

  /** The instance, read as `who`: kept in `viewed`, to be let go. */
  function viewAs(who: Who) {
    viewed.add(who.id)
    return liveSourcesOf({ instance, as: who.id })
  }
  let resolved: Promise<ReadonlyMap<string, readonly string[]>> | undefined

  /**
   * The Node each fixed reference of the rules names, as the root resolves it: once for all.
   * One it cannot resolve stays unread, never a Node.
   */
  function paths(): Promise<ReadonlyMap<string, readonly string[]>> {
    resolved ??= (async () => {
      const named = refPathsOf(checks.flatMap((check) => (check.rule ? [check.rule] : [])))
      if (named.length === 0) return new Map()
      try {
        const found = await asRoot.graph.paths({
          paths: named,
          signal: new AbortController().signal,
        })
        return new Map(Object.entries(found).map(([path, id]) => [path, [id]] as const))
      } catch {
        resolved = undefined
        return new Map()
      }
    })()
    return resolved
  }

  async function who(signal: AbortSignal): Promise<readonly Who[]> {
    const rooted = rootWho(root)
    let kinds
    try {
      kinds = await asRoot.identities.kinds({ signal })
    } catch (error) {
      if (signal.aborted) throw error
      return [rooted]
    }
    const featured = kinds.filter(
      (kind) =>
        kind.key === PEOPLE || kind.key === GROUPS || kind.key.startsWith(`${model.origin}:`),
    )
    const pages = await Promise.all(
      featured.map((kind) =>
        asRoot.identities
          .identities({ kinds: [kind.key], text: '', size: FEW, signal })
          .then((page) => page.identities)
          .catch(() => []),
      ),
    )
    const found = pages.flat().filter((each) => each.name !== undefined)
    const people = found.filter((each) => each.class === PEOPLE).map((each) => each.id)
    let signing: Readonly<Record<string, boolean | undefined>> = {}
    if (people.length > 0)
      try {
        const { nodes } = await asRoot.graph.seen({ ids: people, values: true, signal })
        signing = Object.fromEntries(people.map((id) => [id, signsInOf(nodes[id])]))
      } catch (error) {
        if (signal.aborted) throw error
      }
    return [
      rooted,
      ...found.map((each): Who => {
        const signs = each.class === PEOPLE ? signing[each.id] : false
        return {
          id: each.id,
          name: each.name!,
          kind: kindOf(each.class, model.origin),
          classKey: each.class,
          ...(each.detail ? { detail: each.detail } : {}),
          ...(signs === undefined ? {} : { signsIn: signs }),
        }
      }),
    ]
  }

  /** Their composition, read as the root, breadth first: the facts the engine decides on. */
  async function composition(who: Who, signal: AbortSignal) {
    const nodes = new Map<string, ClassRef>()
    const out = new Map<string, ReadonlyMap<string, readonly string[]>>()
    const through: Member[] = []
    const own = who.classKey ? refOfKey(who.classKey) : undefined
    if (own) nodes.set(who.id, own)
    let partly = false
    let wave = [who.id]
    for (let depth = 0; depth < DEPTH && wave.length > 0; depth++) {
      const read = await Promise.all(
        wave.map((id) =>
          asRoot.graph
            .around({
              id,
              // the Kernel's own: every Class by its key
              origin: '',
              steps: COMPOSITION.map((via) => ({ via, direction: 'outgoing' as const })),
              signal,
            })
            .then((graph) => ({ id, graph }))
            .catch((error: unknown) => {
              if (signal.aborted) throw error
              return { id, graph: undefined }
            }),
        ),
      )
      const next: string[] = []
      for (const { id, graph } of read) {
        if (graph === undefined || graph.cut) {
          partly = true
          continue
        }
        for (const node of graph.nodes) {
          const ref = refOfKey(node.className)
          if (ref && !nodes.has(node.path)) nodes.set(node.path, ref)
        }
        const edges = new Map<string, string[]>(COMPOSITION.map((key) => [key, []]))
        for (const edge of graph.edges) {
          if (edge.from !== id || !edges.has(edge.edgeName)) continue
          edges.get(edge.edgeName)!.push(edge.to)
          if (edge.to === who.id || through.some((each) => each.id === edge.to)) continue
          if (through.length >= MEMBERS) {
            partly = true
            continue
          }
          const node = graph.nodes.find((each) => each.path === edge.to)
          const classKey = node?.className ?? ''
          through.push({
            id: edge.to,
            name: nameOf(node?.data) ?? edge.to,
            kind: kindOf(classKey, model.origin),
            classKey,
            from: id,
            joined: JOINED[edge.edgeName]!,
          })
          next.push(edge.to)
        }
        out.set(id, edges)
      }
      wave = next
    }
    if (wave.length > 0) partly = true
    const facts: Facts = { nodes, out, paths: await abortable(paths(), signal) }
    return { facts, through, partly }
  }

  /** The instance's own answer to each check it can be asked, as `who`; none when it can't. */
  async function asked(who: Who, signal: AbortSignal) {
    const askable = checks.filter((check) => check.ask !== undefined)
    if (askable.length === 0) return { answers: new Map<string, boolean>() }
    const decide = async (batch: readonly LivePolicyCheck[]) => {
      if (viewable(who)) return viewAs(who).graph.can({ checks: batch, signal })
      if (primitives.canFor) return primitives.canFor(who.id, batch, signal)
      return undefined
    }
    const answers = new Map<string, boolean>()
    try {
      for (let at = 0; at < askable.length; at += CHECKS_LIMIT) {
        const batch = askable.slice(at, at + CHECKS_LIMIT)
        const decided = await decide(batch.map((check) => check.ask!))
        if (decided === undefined) break
        batch.forEach((check, index) => {
          const value = decided[index]
          if (typeof value === 'boolean') answers.set(check.id, value)
        })
      }
    } catch (error) {
      if (signal.aborted) throw error
      if (isViewRefused(error)) return { answers, refused: errorMessage(error) }
    }
    return { answers }
  }

  /** Of a Class's Nodes, how many `who` reads, of how many the root does. */
  async function shareOf(who: Who, classKey: string, signal: AbortSignal) {
    const count = (sources: ReturnType<typeof liveSourcesOf>) =>
      sources.graph.count({ nodes: [classKey], upTo: UP_TO, signal }).catch((error: unknown) => {
        if (isNoAccess(error)) return { value: 0, more: false }
        throw error
      })
    try {
      const [seen, of] = await Promise.all([count(viewAs(who)), count(asRoot)])
      // a Class with no Node yet, or more than are counted, says no share: its condition is said
      return of.value > 0 && !of.more && !seen.more ? { seen: seen.value, of: of.value } : undefined
    } catch (error) {
      if (signal.aborted) throw error
      return undefined
    }
  }

  async function compute(who: Who, signal: AbortSignal): Promise<Reach> {
    if (who.kind === 'root') {
      const verdicts = new Map(
        model.things.flatMap((thing) =>
          thing.sites.map((site) => [siteKey(thing.id, site.op), ROOT_VERDICT] as const),
        ),
      )
      return { who, through: [], leaves: new Map(), verdicts }
    }
    const [{ facts, through, partly }, { answers, refused }] = await Promise.all([
      composition(who, signal),
      asked(who, signal),
    ])
    const members = grantsOf(who, through)
    const leaves = new Map<string, Leaf>()
    for (const check of checks) {
      // the instance's own answer first, even to a rule Live can't read
      const answer = answers.get(check.id)
      if (answer !== undefined) {
        const witness = answer && check.rule ? witnessOf(check.rule, members, facts) : undefined
        leaves.set(check.id, {
          state: answer ? 'allowed' : 'refused',
          basis: 'instance',
          ...(witness ? { witness } : {}),
        })
        continue
      }
      if (check.rule === undefined) {
        leaves.set(check.id, {
          state: 'unknown',
          missing: { why: check.unread ?? 'Live can’t read this rule.' },
        })
        continue
      }
      const residual = residualOf(check.rule, who.id, facts)
      const witness =
        'decided' in residual && residual.decided
          ? witnessOf(check.rule, members, facts)
          : undefined
      const asks = check.ask !== undefined && !viewable(who) ? MISSING.canFor : UNSETTLED
      leaves.set(check.id, leafOfResidual(residual, witness, refused ? MISSING.canFor : asks))
    }
    const verdicts = new Map<string, Verdict>()
    const shares: Promise<void>[] = []
    for (const thing of model.things)
      for (const site of thing.sites) {
        const key = siteKey(thing.id, site.op)
        const verdict = verdictOf(site, leaves)
        verdicts.set(key, verdict)
        // a condition on the Nodes read: how many the instance lets them read, of how many
        if (
          site.op === 'read' &&
          verdict.state === 'if' &&
          thing.classKey &&
          viewable(who) &&
          refused === undefined
        )
          shares.push(
            shareOf(who, thing.classKey, signal).then((share) => {
              if (share) verdicts.set(key, { ...verdict, share })
            }),
          )
      }
    await Promise.all(shares)
    return {
      who,
      through,
      ...(partly ? { partly: true as const } : {}),
      leaves,
      verdicts,
      ...(refused === undefined ? {} : { refused }),
    }
  }

  function reach(who: Who, signal: AbortSignal): Promise<Reach> {
    const key = `${who.id}\u0000${who.signsIn ?? ''}`
    const known = reaches.get(key)
    if (known && (known.settled === undefined || Date.now() - known.settled < FRESH_MS))
      return abortable(known.promise, signal)
    // read once for every caller: one leaving does not stop it for the others
    const started = generation
    const entry: { promise: Promise<Reach>; settled?: number } = {
      promise: compute(who, new AbortController().signal),
    }
    reaches.set(key, entry)
    const ended = (failed: boolean) => {
      if (reaches.get(key) === entry) {
        if (failed) reaches.delete(key)
        else entry.settled = Date.now()
      }
      // let go a session opened after the page let go of the rest, unless read again since
      if (generation !== started && !reaches.has(key) && who.id !== keep && viewable(who)) {
        viewed.delete(who.id)
        releaseReader({ instance, as: who.id })
      }
    }
    entry.promise.then(
      () => ended(false),
      () => ended(true),
    )
    return abortable(entry.promise, signal)
  }

  return {
    who,
    reach,
    async whoReaches(_thing, among, signal) {
      const reached = await Promise.all(among.map((each) => reach(each, signal)))
      return { reaches: reached, ...(primitives.whoCan ? {} : { partial: MISSING.whoCan }) }
    },
    async whoMatches(_policy, among, signal) {
      const reached = await Promise.all(among.map((each) => reach(each, signal)))
      return {
        reaches: reached,
        ...(primitives.policyFilter ? {} : { partial: MISSING.policyFilter }),
      }
    },
    dispose() {
      generation += 1
      for (const id of viewed) if (id !== keep) releaseReader({ instance, as: id })
      viewed.clear()
      reaches.clear()
    },
  }
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', stop)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', stop)
        reject(error)
      },
    )
  })
}

/**
 * Whom a check may be held by for `who`: themselves, then those they act as (`extends`), never one
 * that only limits or excludes them.
 */
function grantsOf(who: Who, through: readonly Member[]): string[] {
  const grants = [who.id]
  for (const member of through)
    if (member.joined === 'extends' && grants.includes(member.from)) grants.push(member.id)
  return grants
}

/** A Node's name, from the values the root read of it. */
function nameOf(data: Readonly<Record<string, unknown>> | undefined): string | undefined {
  if (data === undefined) return undefined
  for (const [key, value] of Object.entries(data))
    if ((key === 'name' || key.endsWith('.name') || key === 'title') && typeof value === 'string')
      return value
  return undefined
}

/**
 * Whether a Policy admits someone, wherever it is checked: Kleene's `any` of its checks, as decided
 * for them. Undefined where it is checked nowhere.
 */
export function policyVerdict(
  reach: Reach,
  model: AccessModel,
  policy: string,
): Verdict | undefined {
  if (reach.who.kind === 'root') return ROOT_VERDICT
  const gate = policyGateId(policy)
  const sites = model.things.flatMap((thing) =>
    thing.sites.flatMap((site) => site.checks.filter((check) => check.gate === gate)),
  )
  if (sites.length === 0) return undefined
  return verdictOf(
    {
      op: 'call',
      plan: { kind: 'any', plans: sites.map((_, index) => ({ kind: 'check', check: index })) },
      checks: sites,
    },
    reach.leaves,
  )
}

/** The things a Policy guards, with each site it sits on. */
export function guardedBy(model: AccessModel, policy: string): { thing: Thing; ops: string[] }[] {
  const gate = policyGateId(policy)
  return model.things.flatMap((thing) => {
    const ops = thing.sites
      .filter((site) => site.checks.some((check) => check.gate === gate))
      .map((site) => site.op)
    return ops.length > 0 ? [{ thing, ops }] : []
  })
}
