import type { GraphApi, RequestOptions } from '@astrale-os/sdk/client'
import type { ClientSession } from '@astrale-os/sdk/client/session'

import { isMaintenance, retryAfterOf } from '@astrale-os/sdk/client'

/** Time as a read that waits out a maintenance session reads and waits it. */
export interface RefusalClock {
  readonly now: () => number
  /** Resolve after `ms`, or as soon as `signal` aborts. */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
}

const SYSTEM_CLOCK: RefusalClock = Object.freeze({
  now: () => Date.now(),
  sleep: (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      signal?.addEventListener('abort', done, { once: true })
    }),
})

/** A refusal that prescribes no delay is still not read again sooner, so that it never spins. */
const LEAST_PAUSE_MS = 100

/** A Kernel operation: the index of its options argument, and whether it only reads. */
interface Operation<Index extends number = number> {
  readonly options: Index
  readonly reads?: true
}

/** A member of an API that sends nothing to the Kernel. */
const LOCAL = 'local'

/** The index of the parameter of `F` that takes a refusal budget. */
type BudgetIndex<F> = F extends (...args: infer Parameters) => unknown
  ? {
      [I in keyof Parameters]: 'refusalBudgetMs' extends keyof NonNullable<Parameters[I]>
        ? I extends `${infer Index extends number}`
          ? Index
          : never
        : never
    }[number] &
      number
  : never

/** Every operation of `Api`, by member, typed so that an operation the SDK adds is not missed. */
type Operations<Api> = {
  readonly [
    Member in keyof Api as Api[Member] extends string ? never : Member
  ]-?: Api[Member] extends (...args: never) => unknown
    ? [BudgetIndex<Api[Member]>] extends [never]
      ? typeof LOCAL
      : Operation<BudgetIndex<Api[Member]>>
    : Operations<Api[Member]>
}

/** An operation that may write: a maintenance refusal surfaces at once. */
const send = <Index extends number>(options: Index): Operation<Index> => ({ options })
/** An operation that only reads: it may wait out a maintenance session. */
const read = <Index extends number>(options: Index): Operation<Index> => ({ options, reads: true })

/** The `K.Execution` Methods every kind of Execution answers. */
const LIFECYCLE = {
  status: read(1),
  result: read(2),
  cancel: send(2),
  resume: send(1),
  delete: send(1),
} as const

const GRAPH = {
  query: read(1),
  get: read(1),
  getOrThrow: read(1),
  neighbors: read(2),
  mutate: send(1),
} as const satisfies Operations<GraphApi>

const SESSION = {
  bind: LOCAL,
  close: LOCAL,
  exchange: send(1),
  release: read(0),
  snapshot: read(0),
  view: read(1),
  viewsFor: read(1),
  dispatch: send(1),
  call: send(1),
  invoke: send(2),
  stream: send(1),
  binary: send(1),
  schema: {
    install: send(1),
    uninstall: send(1),
    inspect: read(1),
    bundle: read(1),
    dependencies: read(1),
    installed: read(0),
    installation: { ...LIFECYCLE, watch: read(2), apply: send(2), abort: send(2) },
    uninstallation: LIFECYCLE,
  },
  execution: { ...LIFECYCLE, signal: send(2) },
  graph: GRAPH,
  auth: {
    admit: read(1),
    register: send(1),
    whoami: read(0),
    whois: read(1),
    can: read(1),
    impersonate: send(1),
    mint: send(1),
    delegate: send(2),
  },
  content: { upload: send(1), download: read(1) },
} as const satisfies Operations<ClientSession>

/**
 * The Session a command reaches the Kernel through, every operation bounded by `timeoutMs`, its
 * `--timeout`.
 *
 * Each operation carries `timeoutMs` as its refusal budget unless its caller gave one, so that the
 * Kernel Client alone sends again a request its Host declares it refused before dispatching any of
 * it. A read the Instance refuses for maintenance is read again as {@link readThroughMaintenance}
 * allows. Nothing else is sent again: not a write refused for maintenance, which may be relayed
 * after an Action ran, nor MAINTENANCE_SESSION_STALE.
 */
export function withinTimeout(
  session: ClientSession,
  timeoutMs: number,
  clock: RefusalClock = SYSTEM_CLOCK,
): ClientSession {
  const members = new Map<PropertyKey, unknown>()
  // A Proxy, because ClientSession is a class whose methods read its private state.
  return new Proxy(session, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target)
      if (typeof member !== 'function' && (typeof member !== 'object' || member === null)) {
        return member
      }
      if (!members.has(key)) {
        const entry = typeof key === 'string' && Object.hasOwn(TABLE, key) ? TABLE[key]! : LOCAL
        members.set(key, bounded(member, target, entry, timeoutMs, clock))
      }
      return members.get(key)
    },
  })
}

/** The Graph a command reads and writes through, its reads bounded like {@link withinTimeout}'s. */
export function graphWithinTimeout(
  graph: GraphApi,
  timeoutMs: number,
  clock: RefusalClock = SYSTEM_CLOCK,
): GraphApi {
  return bounded(graph, graph, GRAPH, timeoutMs, clock) as GraphApi
}

type Entry = Operation | typeof LOCAL | { readonly [member: string]: Entry }

const TABLE: { readonly [member: string]: Entry } = SESSION

function bounded(
  member: unknown,
  owner: object,
  entry: Entry,
  timeoutMs: number,
  clock: RefusalClock,
): unknown {
  if (typeof member === 'function') {
    if (entry === LOCAL || !isOperation(entry)) return member.bind(owner)
    return (...args: unknown[]) => {
      const attempt = (options: RequestOptions): unknown =>
        Reflect.apply(member, owner, Object.assign([...args], { [entry.options]: options }))
      const given = args[entry.options] as RequestOptions | undefined
      const options = { refusalBudgetMs: timeoutMs, ...given }
      return entry.reads === true
        ? readThroughMaintenance(attempt, timeoutMs, options, clock)
        : attempt(options)
    }
  }
  if (typeof member !== 'object' || member === null || entry === LOCAL || isOperation(entry)) {
    return member
  }
  const api = member
  return Object.freeze(
    Object.fromEntries(
      Object.entries(api).map(([key, inner]) => [
        key,
        Object.hasOwn(entry, key) ? bounded(inner, api, entry[key]!, timeoutMs, clock) : inner,
      ]),
    ),
  )
}

function isOperation(entry: Exclude<Entry, typeof LOCAL>): entry is Operation {
  return typeof entry.options === 'number'
}

/**
 * Read with `read`, and read again while the Instance refuses it because a maintenance session admits
 * only Root: after the delay each refusal prescribes, until the next attempt could not end before
 * the read's deadline, `options.timeoutMs` or else `timeoutMs`, judging by the attempt just
 * refused, or the read is cancelled. That last refusal then surfaces unchanged, and so does every
 * other failure. Only a read may be sent this way: the Instance may relay that refusal after an
 * Action ran.
 */
export function readThroughMaintenance<Answer>(
  read: (options: RequestOptions) => Answer,
  timeoutMs: number,
  options: RequestOptions = {},
  clock: RefusalClock = SYSTEM_CLOCK,
): Answer {
  const cancelled = () => options.signal?.aborted === true
  let sent = clock.now()
  const deadline = sent + (options.timeoutMs ?? timeoutMs)
  const first = read(options)
  // A read that answers other than a Promise, such as the download of several locations, is read once.
  if (!(first instanceof Promise)) return first
  const again = async (refusal: unknown): Promise<unknown> => {
    const delay = isMaintenance(refusal) ? retryAfterOf(refusal) : undefined
    if (delay === undefined || cancelled()) throw refusal
    const pause = Math.max(delay, LEAST_PAUSE_MS)
    const refused = clock.now()
    if (refused + pause + (refused - sent) >= deadline) throw refusal
    await clock.sleep(pause, options.signal)
    sent = clock.now()
    if (cancelled() || sent >= deadline) throw refusal
    return (read({ ...options, timeoutMs: deadline - sent }) as Promise<unknown>).catch(again)
  }
  return first.catch(again) as Answer
}
