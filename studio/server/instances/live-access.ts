/**
 * What one reader may read, reach and do on an instance, as the Kernel answers it to that reader:
 * Live's Access reads each through the reader's own session (`./live-session`), the root's or an
 * identity it views the instance as, and compares the answers.
 *
 * - `seenOf`: which of some Nodes the reader reads, and the values withheld from it: one Query.
 * - `reachOf`: how many Nodes it reaches from one along each relationship: one Query of counts.
 * - `canOf`: whether it satisfies Policy checks (`Identity.can`), which executes nothing.
 * - `pathsOf`: the Node each core path names: one Query each, by path.
 *
 * Each is bounded: a few Nodes, a few relationships, counts that stop early, one batch of checks.
 */

import type { GraphClient } from './live-query'
import type { LiveCan } from './live-session'

import {
  CHECKS_LIMIT,
  isLiveRef,
  type LivePolicyCheck,
  type LiveReach,
  type LiveRef,
  type LiveSeen,
  type LivePaths,
  type LiveStep,
  PATHS_LIMIT,
  SEEN_LIMIT,
} from '../../shared/contracts/live'
import { errorMessage } from '../../shared/error-message'

const QUERY = 'astrale.query/7'
/** How far a reach counts along one relationship. */
export const REACH_UP_TO = 1_000
/** The most relationships one reach follows. */
export const REACH_STEPS = 32

interface SeenAnswer {
  readonly list?: {
    readonly items?: readonly { readonly fact?: unknown; readonly class?: unknown }[]
    readonly complete?: unknown
  }
  readonly facts?: readonly {
    readonly fact?: unknown
    readonly values?: Record<string, unknown>
    readonly withheld?: readonly unknown[]
  }[]
}

/** The ids asked, each once, strings only. */
const idsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id !== ''))]
    : []

/** Which of the Nodes `ids` names the reader reads, and what of each is withheld from it. */
export async function seenOf(
  graph: GraphClient,
  input: { readonly ids: unknown; readonly values?: unknown },
  signal: AbortSignal,
): Promise<LiveSeen> {
  const named = idsOf(input.ids)
  if (named.length === 0) return { nodes: {}, complete: true }
  // a bounded few: those past it are not asked, so the answer is not whole
  const ids = named.slice(0, SEEN_LIMIT)
  const document = {
    query: QUERY,
    list: { nodes: ids.map((id) => ({ id })), select: 'value' },
  }
  const answer = (await graph.query(document, {
    paging: { sizes: [{ at: [], size: ids.length }] },
    signal,
  })) as SeenAnswer
  const facts = new Map((answer.facts ?? []).map((fact) => [fact.fact, fact]))
  const nodes: Record<string, LiveSeen['nodes'][string]> = {}
  for (const item of answer.list?.items ?? []) {
    if (typeof item.fact !== 'string' || typeof item.class !== 'string') continue
    const fact = facts.get(item.fact)
    nodes[item.fact] = {
      withheld: (fact?.withheld ?? []).filter((key): key is string => typeof key === 'string'),
      ...(input.values === true ? { values: fact?.values ?? {} } : {}),
    }
  }
  return { nodes, complete: answer.list?.complete !== false && named.length === ids.length }
}

/**
 * The Node each core path names, as the reader reads it: one Query each, by path. A path that names
 * no Node, that the reader does not read, or that the instance refuses, is left out: not known.
 */
export async function pathsOf(
  graph: GraphClient,
  input: { readonly paths: unknown },
  signal: AbortSignal,
): Promise<LivePaths> {
  const paths = idsOf(input.paths)
    .filter((path) => path.startsWith('/'))
    .slice(0, PATHS_LIMIT)
  const found = await Promise.all(
    paths.map(async (path): Promise<[string, string][]> => {
      try {
        const answer = (await graph.query(
          { query: QUERY, list: { nodes: [{ path }], select: 'value' } },
          { paging: { sizes: [{ at: [], size: 1 }] }, signal },
        )) as SeenAnswer
        const fact = answer.list?.items?.[0]?.fact
        return typeof fact === 'string' ? [[path, fact]] : []
      } catch (error) {
        if (signal.aborted) throw error
        return []
      }
    }),
  )
  return Object.fromEntries(found.flat())
}

/** The steps asked, well formed, a bounded few. */
export const stepsOf = (value: unknown): LiveStep[] =>
  (Array.isArray(value) ? value : [])
    .flatMap((step): LiveStep[] => {
      const { via, direction } = (step ?? {}) as Record<string, unknown>
      return typeof via === 'string' && (direction === 'outgoing' || direction === 'incoming')
        ? [{ via, direction }]
        : []
    })
    .slice(0, REACH_STEPS)

interface ReachAnswer {
  readonly list?: {
    readonly items?: readonly {
      readonly branches?: Readonly<Record<string, { readonly count?: unknown; more?: unknown }>>
    }[]
  }
}

/**
 * How many Nodes the reader reaches from the Node `id` along each step, counted up to
 * `REACH_UP_TO`; null when it cannot read the Node. A relationship the instance does not declare is
 * left out and answers null.
 */
export async function reachOf(
  graph: GraphClient,
  input: { readonly id: string; readonly steps: readonly LiveStep[] },
  signal: AbortSignal,
): Promise<LiveReach> {
  // the index of each step still asked
  let asked = input.steps.map((_, index) => index)
  // each retry leaves one step out: at most one ask per step, and one without any
  for (let tries = 0; tries <= input.steps.length; tries += 1) {
    const withs = asked.map((index) => ({
      name: `s${index}`,
      via: [input.steps[index]!.via],
      direction: input.steps[index]!.direction,
      mode: 'count',
      upTo: REACH_UP_TO,
    }))
    const document = {
      query: QUERY,
      list: {
        nodes: [{ id: input.id }],
        select: 'reference',
        ...(withs.length > 0 ? { with: withs } : {}),
      },
    }
    let answer: ReachAnswer
    try {
      answer = (await graph.query(document, {
        paging: { sizes: [{ at: [], size: 1 }] },
        signal,
      })) as ReachAnswer
    } catch (error) {
      // a relationship the instance does not declare: count without it
      const step = /\/with\/(\d+)\/.*QUERY_CLASS/.exec(errorMessage(error))
      const at = step ? Number(step[1]) : -1
      if (at < 0 || at >= asked.length || signal.aborted) throw error
      asked = asked.filter((_, index) => index !== at)
      continue
    }
    const item = answer.list?.items?.[0]
    if (item === undefined) return null
    return input.steps.map((_, index) => {
      const branch = item.branches?.[`s${index}`]
      return typeof branch?.count === 'number'
        ? { value: branch.count, more: branch.more === true }
        : null
    })
  }
  throw new Error('The instance refused every relationship asked of it.')
}

/** A Definition as the Kernel client takes it: its coordinate, and nothing else. */
const refOf = ({ origin, kind, name }: LiveRef): LiveRef => ({ origin, kind, name })

const targetOf = (value: unknown): string | LiveRef | undefined =>
  typeof value === 'string' && value !== '' ? value : isLiveRef(value) ? refOf(value) : undefined

/** One Policy check, well formed: a Policy, and a Node or Definition to check it on, or named ones. */
function policyCheckOf(value: unknown): LivePolicyCheck | undefined {
  const check = value as Record<string, unknown> | null
  if (typeof check !== 'object' || check === null || !isLiveRef(check.policy)) return undefined
  if (check.policy.kind !== 'policy') return undefined
  const policy = refOf(check.policy)
  if ('object' in check) {
    const object = targetOf(check.object)
    return object === undefined ? undefined : { policy, object }
  }
  if (typeof check.input !== 'object' || check.input === null) return undefined
  const input: Record<string, string | LiveRef> = {}
  for (const [name, each] of Object.entries(check.input)) {
    const target = targetOf(each)
    if (target === undefined) return undefined
    input[name] = target
  }
  return { policy, input }
}

/**
 * Whether the reader satisfies each check, as the Kernel decides it: one batch, at most
 * `CHECKS_LIMIT`; a check that is not one is refused before anything is asked.
 */
export async function canOf(
  can: LiveCan,
  input: { readonly checks: unknown },
  signal: AbortSignal,
): Promise<readonly boolean[]> {
  const asked = Array.isArray(input.checks) ? input.checks : []
  if (asked.length > CHECKS_LIMIT)
    throw new RangeError(`At most ${CHECKS_LIMIT} Policy checks are decided at once.`)
  const checks = asked.map(policyCheckOf)
  if (checks.some((check) => check === undefined))
    throw new TypeError('A Policy check names a Policy, and a Node or Definition to check it on.')
  return can(checks as LivePolicyCheck[], signal)
}
