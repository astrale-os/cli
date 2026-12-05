/**
 * An instance's graph, read live as its root. The Finder and the identity finder read through the
 * Shell's own sources (`@astrale-os/shell`): every read is one Query under one session, here the
 * root identity's, opened through the CLI as `astrale -i <instance> --as <root>` would open it.
 *
 * A session is kept while it is used and closed after a while without a read, so a column of the
 * Finder does not pay a credential exchange. Only a proven root opens one: Live is offered on
 * nothing else, and the server, not the browser, picks the identity.
 */

import {
  createGraphFinderSource,
  createGraphIdentitySource,
  type DisposableGraphIdentitySource,
  type GraphFinderSource,
  type KernelClient,
} from '@astrale-os/shell'

import type { LiveAnswer, LiveCall, LiveQueryResult } from '../../shared/contracts/live'
import type { RootAccess } from '../../shared/contracts/project'
import type { ReleaseRecord } from '../source/release'

import { withClientSession } from '../../../src/connection'
import { lookupManagedInstance } from '../../../src/connection/session'
import { resolveConnectionTarget } from '../../../src/connection/target'
import { readInstalledExtensions } from '../../../src/lib/behavior'
import { readConfig } from '../../../src/lib/config'
import { LIVE_METHODS } from '../../shared/contracts/live'
import { type ExtensionReads, servedFacts, type ServedFacts } from '../introspect/behavior/read'
import { createFactCache } from '../reads/fact-cache'
import { mapLimit } from '../reads/limits'
import { aroundOf, countOf, type GraphClient, readOnlyGraph, runLiveQuery } from './live-query'
import { currentRootOf } from './root'

/** A session left unread this long is closed. */
const IDLE_MS = 3 * 60_000
/** Where an instance stands, kept this long: its address and issuer change only when recreated. */
const TARGET_MS = 60_000
/** Reads of one batch in flight at once on the instance's session. */
const LIVE_READS = 16
/** The most a count reads to, and the most Classes or relationships one counts. */
const COUNT_UP_TO = 10_000
const COUNT_KEYS = 64

interface Lease {
  readonly finder: GraphFinderSource
  readonly identities: DisposableGraphIdentitySource
  /** the graph's own counts, one Query count each */
  readonly graph: {
    count(input: Record<string, unknown>): Promise<unknown>
    around(input: Record<string, unknown>): Promise<unknown>
  }
  /** the session's graph, for a Domain's Query to read through */
  readonly client: GraphClient
  /** the instance's Schema service: what is installed, and one installed Domain's Schema */
  readonly schema: InstanceSchemas
  touch(): void
  close(): void
}

const leases = new Map<string, Promise<Lease>>()

/** The instance's address and issuer, as the CLI resolves them: its bookmarks and cached directory. */
const targets = createFactCache<{ url: string; issuer: string }>(
  { freshMs: TARGET_MS, keeps: () => true, bound: 64 },
  async (instance) => {
    const target = await resolveConnectionTarget({ instance }, await readConfig(), {
      managed: (slug) => lookupManagedInstance(slug, { instance }),
    })
    return { url: target.url, issuer: target.kernelIssuer }
  },
)

/** Whether the user holds `instance`'s root, proven against its published keys within a minute. */
async function rootOf(instance: string): Promise<RootAccess> {
  return currentRootOf(await targets.read(instance))
}

/** Names of Classes or relationships, as a count asks them: strings only, a bounded few. */
const keysOf = (value: unknown): string[] | undefined =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').slice(0, COUNT_KEYS)
    : undefined

/** How far a count reads: a whole number from 1 to `COUNT_UP_TO`. */
const upToOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(COUNT_UP_TO, Math.max(1, Math.floor(value)))
    : COUNT_UP_TO

/** Open a session as `identity`, held until it is closed or left idle; `ended` settles then. */
function open(instance: string, identity: string): { lease: Promise<Lease>; ended: Promise<void> } {
  let opened!: (lease: Lease) => void
  const lease = new Promise<Lease>((resolve) => {
    opened = resolve
  })
  const ended = withClientSession({ instance, as: identity }, (context) => {
    return new Promise<void>((done) => {
      // the narrow client the Shell's sources read through, and all Live holds of the session:
      // reading Queries, and a Domain's schema bundle; no mutation, call or credential
      const client = readOnlyGraph(context.graph as unknown as GraphClient)
      const kernel = {
        url: context.target.url,
        session: { schema: { bundle: (origin: string) => context.session.schema.bundle(origin) } },
        graph: client,
      } as unknown as KernelClient
      const schema: InstanceSchemas = {
        installed: async () =>
          (await context.session.schema.installed()).map(({ origin, revision, url, pin }) => ({
            origin,
            revision,
            pin: pin.kind === 'release' ? pin.release : pin.artifact,
            ...(pin.kind === 'release' && url !== undefined
              ? { release: { url, digest: pin.release } }
              : {}),
          })),
        bundle: async (origin) => {
          const { domain, bundle } = await context.session.schema.bundle(origin)
          return {
            revision: domain.revision,
            document: { root: bundle.root, closure: [...bundle.closure] },
            recorded: { bindings: domain.bindings, capabilities: domain.capabilities.requested },
          }
        },
        facts: (origin, revision, through) =>
          servedFacts(async () => {
            const read = await readInstalledExtensions(context.session.schema, origin, through)
            // a set of the revision the instance runs now, not of the one read before
            return read.status === 'served' && read.set.subject.revision === revision
              ? read.set
              : undefined
          }),
      }
      const identities = createGraphIdentitySource(kernel)
      let timer: ReturnType<typeof setTimeout> | undefined
      const close = () => {
        clearTimeout(timer)
        identities.dispose()
        done()
      }
      const touch = () => {
        clearTimeout(timer)
        timer = setTimeout(close, IDLE_MS)
      }
      touch()
      opened({
        finder: createGraphFinderSource(kernel),
        identities,
        graph: {
          count: ({ nodes, edges, upTo, signal }) =>
            countOf(
              client,
              {
                ...(keysOf(nodes) ? { nodes: keysOf(nodes)! } : {}),
                ...(keysOf(edges) ? { edges: keysOf(edges)! } : {}),
              },
              upToOf(upTo),
              signal as AbortSignal,
            ),
          around: ({ id, origin, steps, signal }) =>
            aroundOf(
              client,
              {
                id: String(id),
                origin: String(origin ?? ''),
                steps: (Array.isArray(steps) ? steps : []).flatMap((step) => {
                  const { via, direction } = (step ?? {}) as Record<string, unknown>
                  return typeof via === 'string' &&
                    (direction === 'outgoing' || direction === 'incoming')
                    ? [{ via, direction }]
                    : []
                }),
              },
              signal as AbortSignal,
            ),
        },
        client,
        schema,
        touch,
        close,
      })
    })
  })
  // a session that never opened refuses the lease with its reason
  return { lease: Promise.race([lease, ended.then(() => lease)]), ended }
}

function leaseOf(instance: string, identity: string): Promise<Lease> {
  const key = `${instance}\n${identity}`
  const kept = leases.get(key)
  if (kept) return kept
  const { lease, ended } = open(instance, identity)
  leases.set(key, lease)
  const forget = () => {
    if (leases.get(key) === lease) leases.delete(key)
  }
  ended.then(forget, forget)
  return lease
}

/** Close every session held on `instance`. */
function closeLeases(instance: string) {
  for (const [key, lease] of leases)
    if (key.startsWith(`${instance}\n`)) {
      leases.delete(key)
      lease.then(
        (held) => held.close(),
        () => undefined,
      )
    }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The instance's root lease, or why there is none. */
async function rootLease(instance: string): Promise<Lease | { refused: string }> {
  let root: RootAccess
  try {
    root = await rootOf(instance)
  } catch (error) {
    return { refused: message(error) }
  }
  if (root.status !== 'proven') {
    // a root no longer proven holds no session either
    closeLeases(instance)
    return {
      refused: root.status === 'none' ? 'You hold no root identity on this instance.' : root.reason,
    }
  }
  try {
    const lease = await leaseOf(instance, root.identity)
    lease.touch()
    return lease
  } catch (error) {
    return { refused: message(error) }
  }
}

/** Run each read as the instance's root; each answers apart, so one refusal leaves the others. */
export async function liveRead(
  instance: string,
  calls: readonly LiveCall[],
  signal: AbortSignal,
): Promise<LiveAnswer[]> {
  const lease = await rootLease(instance)
  if ('refused' in lease) return calls.map((): LiveAnswer => ({ ok: false, error: lease.refused }))
  return mapLimit(calls, LIVE_READS, async (call): Promise<LiveAnswer> => {
    const allowed: readonly string[] = LIVE_METHODS[call.source]
    if (!allowed.includes(call.method)) return { ok: false, error: `No read ${call.method}.` }
    const source = lease[call.source] as unknown as Record<
      string,
      (input: Record<string, unknown>) => Promise<unknown>
    >
    try {
      return { ok: true, value: await source[call.method]!({ ...call.input, signal }) }
    } catch (error) {
      return { ok: false, error: message(error) }
    }
  })
}

/** What an instance's Schema service answers, and all Live reads of it. */
interface InstanceSchemas {
  /** every Domain installed, with the Schema revision it runs */
  installed(): Promise<InstalledRevision[]>
  /** the Schema an installed Domain runs, as a DSL Bundle's root and closure */
  bundle(origin: string): Promise<InstalledSchemaDocument>
  /**
   * the behavior facts the deployment an installation pins serves for its Schema `revision`, read
   * `through` Studio's deployment reads; none when the Domain has no deployment or it serves none
   */
  facts(origin: string, revision: string, through: ExtensionReads): Promise<ServedFacts>
}

export interface InstalledRevision {
  origin: string
  revision: string
  /** what the installation pins: its release digest, or the digest of the artifact it was built from */
  pin: string
  /** the deployment serving the pinned release; none for a Domain installed from a local build */
  release?: { url: string; digest: string }
}

/** One installed Domain's Schema, and what the instance recorded of its release. */
export interface InstalledSchemaDocument {
  revision: string
  document: { root: unknown; closure: unknown[] }
  /** the release's bindings and the capabilities it asked, as the instance recorded them */
  recorded: ReleaseRecord
}

/** What an instance answered a Live read, or why it did not: no proven root, or no answer. */
export type InstanceAnswer<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'refused' | 'unreachable'; message: string }

/** Failures of the network, not of the instance's judgement. */
const UNREACHABLE =
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|Unable to connect|timed? ?out|network/i

/** A read of the instance's Schema service as its root, each failure said as what it stands for. */
async function schemaRead<T>(
  instance: string,
  read: (schema: InstanceSchemas) => Promise<T>,
): Promise<InstanceAnswer<T>> {
  const lease = await rootLease(instance)
  if ('refused' in lease)
    return {
      ok: false,
      reason: UNREACHABLE.test(lease.refused) ? 'unreachable' : 'refused',
      message: lease.refused,
    }
  try {
    const value = await read(lease.schema)
    lease.touch()
    return { ok: true, value }
  } catch (error) {
    const said = message(error)
    return { ok: false, reason: UNREACHABLE.test(said) ? 'unreachable' : 'refused', message: said }
  }
}

/** The Domains installed on `instance`, read as its root, each with the Schema revision it runs. */
export function installedOn(instance: string): Promise<InstanceAnswer<InstalledRevision[]>> {
  return schemaRead(instance, (schema) => schema.installed())
}

/** The Schema `instance` runs for its installed Domain `origin`, read as its root. */
export function installedSchemaOf(
  instance: string,
  origin: string,
): Promise<InstanceAnswer<InstalledSchemaDocument>> {
  return schemaRead(instance, (schema) => schema.bundle(origin))
}

/** The behavior facts `instance`'s installed Domain `origin` is served with at `revision`. */
export function installedFactsOf(
  instance: string,
  origin: string,
  revision: string,
  through: ExtensionReads,
): Promise<InstanceAnswer<ServedFacts>> {
  return schemaRead(instance, (schema) => schema.facts(origin, revision, through))
}

/** A Domain's Query, from the Domain's own module, run on `instance` as its root. */
export async function liveQuery(input: {
  readonly instance: string
  readonly root: string
  readonly schema: string
  readonly origin: string
  readonly file: string
  readonly exported: string
  readonly value: unknown
  readonly signal: AbortSignal
}): Promise<LiveQueryResult> {
  const lease = await rootLease(input.instance)
  if ('refused' in lease) return { ok: false, kind: 'refused', error: lease.refused }
  const result = await runLiveQuery({ ...input, graph: lease.client })
  lease.touch()
  return result
}
