/**
 * An instance's graph, read live as one reader (`LiveReader`): the instance's root, or an identity
 * the root views it as. The Finder and the identity finder read through the Shell's own sources
 * (`@astrale-os/shell`): every read is one Query under the reader's session (`./live-session`).
 *
 * `leaseOf` is the one place that decides who reads, and only a proven root opens anything. The
 * root reads through its own session. An identity it views the instance as reads through a
 * session of its own, whose credential the root mints through the Kernel's impersonation; the
 * root is proven again before each credential, so a root no longer proven mints nothing.
 *
 * A session is kept while it is used and closed after a while without a read, so a column of the
 * Finder does not pay a credential exchange; a viewer released closes at once. The server, not the
 * browser, picks the root identity, and the browser holds no credential.
 */

import type { SessionCredential } from '@astrale-os/sdk/client/session'

import { readInstalledExtensions } from '@astrale-os/sdk/extension'
import {
  createGraphFinderSource,
  createGraphIdentitySource,
  type DisposableGraphIdentitySource,
  type GraphFinderSource,
  type KernelClient,
} from '@astrale-os/shell'

import type { LiveAnswer, LiveCall, LiveQueryResult, LiveReader } from '../../shared/contracts/live'
import type { RootAccess } from '../../shared/contracts/project'
import type { ReleaseRecord } from '../source/release'

import { lookupManagedInstance } from '../../../src/connection/session'
import { resolveConnectionTarget } from '../../../src/connection/target'
import { readConfig } from '../../../src/lib/config'
import { LIVE_METHODS } from '../../shared/contracts/live'
import { errorMessage } from '../../shared/error-message'
import {
  type ExtensionReads,
  servedBehaviorData,
  type ServedBehaviorData,
} from '../introspect/behavior/read'
import { createFactCache } from '../reads/fact-cache'
import { mapLimit } from '../reads/limits'
import { canOf, pathsOf, reachOf, seenOf, stepsOf } from './live-access'
import { classRefOf, fileProperties, type SchemaBundle } from './live-files'
import { aroundOf, countOf, deniedOf, type GraphClient, runLiveQuery } from './live-query'
import {
  type FileBytes,
  type FileLocation,
  type HeldSession,
  impersonatedSession,
  type LiveSession,
  rootSession,
} from './live-session'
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
  readonly session: LiveSession
  readonly finder: GraphFinderSource
  readonly identities: DisposableGraphIdentitySource
  /** the graph's own counts, one Query count each */
  readonly graph: {
    count(input: Record<string, unknown>): Promise<unknown>
    around(input: Record<string, unknown>): Promise<unknown>
    /** the file Properties of a Class, its ancestors' included, from the Schema the instance runs */
    files(input: Record<string, unknown>): Promise<unknown>
    /** which of some Nodes the reader reads, and the values withheld from it */
    seen(input: Record<string, unknown>): Promise<unknown>
    /** how many Nodes the reader reaches from one, along each relationship */
    reach(input: Record<string, unknown>): Promise<unknown>
    /** whether the reader satisfies Policy checks, as the Kernel decides: nothing is executed */
    can(input: Record<string, unknown>): Promise<unknown>
    /** the Node each core path names, as the reader reads it */
    paths(input: Record<string, unknown>): Promise<unknown>
  }
  /** the session's graph, for a Domain's Query to read through */
  readonly client: GraphClient
  /** the instance's Schema service: what is installed, and one installed Domain's Schema */
  readonly schema: InstanceSchemas
  touch(): void
  close(): void
}

/** Whom a lease reads as: the instance, the root proven on it, and the identity it views as. */
interface LeaseKey {
  readonly instance: string
  readonly root: string
  readonly as?: string
}

const leases = new Map<string, { readonly key: LeaseKey; readonly lease: Promise<Lease> }>()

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

/**
 * The address and issuer Live reads `instance` at, as the CLI resolves them: what the listing of
 * the instances proves a root against when the CLI listed no issuer for it.
 */
export function instanceTargetOf(instance: string): Promise<{ url: string; issuer: string }> {
  return targets.read(instance)
}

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

/** What Live reads through `session`, held until closed or left idle. */
function leaseFrom(session: LiveSession, held: HeldSession): Lease {
  // the narrow client the Shell's sources read through, and all Live holds of the session:
  // reading Queries, and a Domain's schema bundle; no mutation, call or credential
  const client = session.graph
  const kernel = {
    url: session.target.url,
    session: { schema: { bundle: (origin: string) => session.schema.bundle(origin) } },
    graph: client,
  } as unknown as KernelClient
  const schema: InstanceSchemas = {
    installed: async () =>
      (await session.schema.installed()).map(({ origin, revision, url, pin }) => ({
        origin,
        revision,
        pin: pin.kind === 'release' ? pin.release : pin.artifact,
        ...(pin.kind === 'release' && url !== undefined
          ? { release: { url, digest: pin.release } }
          : {}),
      })),
    bundle: async (origin) => {
      const { domain, bundle } = await session.schema.bundle(origin)
      return {
        revision: domain.revision,
        document: { root: bundle.root, closure: [...bundle.closure] },
        recorded: { bindings: domain.bindings, capabilities: domain.capabilities.requested },
      }
    },
    behaviorData: (origin, revision, through) =>
      servedBehaviorData(async () => {
        const read = await readInstalledExtensions(session.schema, origin, through)
        // a set of the revision the instance runs now, not of the one read before
        return read.status === 'served' && read.set.subject.revision === revision
          ? read.set
          : undefined
      }),
  }
  // one Domain's Schema with its closure, read once for the life of the lease; a failed read is
  // read again
  const bundles = new Map<string, Promise<SchemaBundle>>()
  const bundleOf = (origin: string): Promise<SchemaBundle> => {
    let read = bundles.get(origin)
    if (read === undefined) {
      read = session.schema.bundle(origin).then(({ bundle }) => bundle)
      bundles.set(origin, read)
      read.catch(() => bundles.delete(origin))
    }
    return read
  }
  const identities = createGraphIdentitySource(kernel)
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = () => {
    clearTimeout(timer)
    identities.dispose()
    held.close()
  }
  const touch = () => {
    clearTimeout(timer)
    timer = setTimeout(close, IDLE_MS)
  }
  touch()
  return {
    session,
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
      files: async ({ class: key }) => {
        const ref = typeof key === 'string' ? classRefOf(key) : undefined
        return ref === undefined ? {} : fileProperties(await bundleOf(ref.origin), String(key))
      },
      seen: ({ ids, values, signal }) => seenOf(client, { ids, values }, signal as AbortSignal),
      reach: ({ id, steps, signal }) =>
        reachOf(client, { id: String(id), steps: stepsOf(steps) }, signal as AbortSignal),
      can: ({ checks, signal }) => canOf(session.can, { checks }, signal as AbortSignal),
      paths: ({ paths, signal }) => pathsOf(client, { paths }, signal as AbortSignal),
    },
    client,
    schema,
    touch,
    close,
  }
}

/** The lease `key` names, opened through `open` unless one is held. */
function held(key: LeaseKey, open: () => HeldSession): Promise<Lease> {
  const id = JSON.stringify([key.instance, key.root, key.as ?? null])
  const kept = leases.get(id)
  if (kept) return kept.lease
  const session = open()
  const lease = session.opened.then((opened) => leaseFrom(opened, session))
  leases.set(id, { key, lease })
  const forget = () => {
    if (leases.get(id)?.lease === lease) leases.delete(id)
  }
  session.ended.then(forget, forget)
  return lease
}

/** Close the sessions held on `instance` that `which` names: all of them by default. */
function closeLeases(instance: string, which: (key: LeaseKey) => boolean = () => true) {
  for (const [id, { key, lease }] of leases)
    if (key.instance === instance && which(key)) {
      leases.delete(id)
      lease.then(
        (held) => held.close(),
        () => undefined,
      )
    }
}

/** The instance's proven root, or why there is none: a root no longer proven holds no session. */
async function provenRoot(instance: string): Promise<{ identity: string } | { refused: string }> {
  let root: RootAccess
  try {
    root = await rootOf(instance)
  } catch (error) {
    return { refused: errorMessage(error) }
  }
  if (root.status === 'proven') return { identity: root.identity }
  closeLeases(instance)
  return {
    refused: root.status === 'none' ? 'You hold no root identity on this instance.' : root.reason,
  }
}

const rootLease = (instance: string, root: string) =>
  held({ instance, root }, () => rootSession(instance, root))

/**
 * The lease of the identity `as` the root views `instance` as: its session reaches the Kernel the
 * root's reaches, with credentials the root mints as `as`.
 */
async function viewerLease(instance: string, root: string, as: string): Promise<Lease> {
  const { session } = await rootLease(instance, root)
  return held({ instance, root, as }, () =>
    impersonatedSession(session.target, (signal) => mintAs({ instance, root, as }, signal)),
  )
}

/**
 * The instance refused to view it as an identity, as it refuses one that does not sign in: what
 * that identity may read is not known, never that it may read nothing.
 */
class ViewRefused extends Error {
  override readonly name = 'ViewRefused'
}

/**
 * A credential as `key.as`, minted by `key.root` once it is proven again, and still the instance's
 * root. A refusal is said as one of View as: never as the identity's own lack of access.
 */
async function mintAs(key: LeaseKey, signal: AbortSignal): Promise<SessionCredential> {
  const proven = await provenRoot(key.instance)
  if ('refused' in proven) throw new Error(proven.refused)
  if (proven.identity !== key.root) throw new Error('The instance’s root changed.')
  try {
    const lease = await rootLease(key.instance, key.root)
    lease.touch()
    return await lease.session.impersonate!(key.as!, signal)
  } catch (error) {
    throw new ViewRefused(`The instance refused to view as this identity: ${errorMessage(error)}`)
  }
}

/**
 * The lease `reader` reads through, or why there is none: the one place that decides who reads.
 * Nothing opens without a proven root; the root reads as itself, any other reader as the identity
 * it names, through the Kernel's impersonation.
 */
async function leaseOf(reader: LiveReader): Promise<Lease | { refused: string }> {
  const root = await provenRoot(reader.instance)
  if ('refused' in root) return root
  try {
    const lease = await (reader.as === undefined
      ? rootLease(reader.instance, root.identity)
      : viewerLease(reader.instance, root.identity, reader.as))
    lease.touch()
    return lease
  } catch (error) {
    return { refused: errorMessage(error) }
  }
}

/**
 * Close the session `reader` reads through now, rather than once idle: a viewer's credential is
 * dropped with it.
 */
export function releaseReader(reader: LiveReader): void {
  closeLeases(reader.instance, (key) => key.as === reader.as)
}

/**
 * What a read the instance refused says: `denied` when it refused the reader access, `refused` when
 * it refused to view it as the reader at all.
 */
function failure(error: unknown): Extract<LiveAnswer, { ok: false }> {
  if (error instanceof ViewRefused) return { ok: false, error: errorMessage(error), refused: true }
  return deniedOf(error)
    ? { ok: false, error: errorMessage(error), denied: true }
    : { ok: false, error: errorMessage(error) }
}

/** Run each read as `reader`; each answers apart, so one refusal leaves the others. */
export async function liveRead(
  reader: LiveReader,
  calls: readonly LiveCall[],
  signal: AbortSignal,
): Promise<LiveAnswer[]> {
  const lease = await leaseOf(reader)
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
      return failure(error)
    }
  })
}

/** The bytes of a file a Node holds, read as `reader`, or why they are not. */
type FileAnswer =
  | { ok: true; bytes: FileBytes }
  | { ok: false; error: string; denied?: true; refused?: true }

/**
 * The file `location` names, read as `reader` through the Kernel's content service: the Kernel
 * decides whether the reader may read the Node and its Property, as for any read of it.
 */
export async function liveFile(
  reader: LiveReader,
  location: FileLocation,
  signal: AbortSignal,
): Promise<FileAnswer> {
  const lease = await leaseOf(reader)
  if ('refused' in lease) return { ok: false, error: lease.refused, refused: true }
  try {
    const bytes = await lease.session.content.download(location, signal)
    lease.touch()
    return { ok: true, bytes }
  } catch (error) {
    return failure(error)
  }
}

/** What an instance's Schema service answers, and all Live reads of it. */
interface InstanceSchemas {
  /** every Domain installed, with the Schema revision it runs */
  installed(): Promise<InstalledRevision[]>
  /** the Schema an installed Domain runs, as a DSL Bundle's root and closure */
  bundle(origin: string): Promise<InstalledSchemaDocument>
  /**
   * the behavior data the deployment an installation pins serves for its Schema `revision`, read
   * `through` Studio's deployment reads; none when the Domain has no deployment or it serves none
   */
  behaviorData(
    origin: string,
    revision: string,
    through: ExtensionReads,
  ): Promise<ServedBehaviorData>
}

export interface InstalledRevision {
  origin: string
  revision: string
  /**
   * what the installation pins: its release digest, or the digest of the artifact it was built from
   */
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

/**
 * What an instance answered a Live read, or why it did not: no proven root, no answer, or no access
 * for the identity viewed as.
 */
export type InstanceAnswer<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'refused' | 'unreachable' | 'denied'; message: string }

/** Failures of the network, not of the instance's judgement. */
const UNREACHABLE =
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|Unable to connect|timed? ?out|network/i

/** A read of the instance's Schema service as `reader`, each failure said as what it stands for. */
async function schemaRead<T>(
  reader: LiveReader,
  read: (schema: InstanceSchemas) => Promise<T>,
): Promise<InstanceAnswer<T>> {
  const lease = await leaseOf(reader)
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
    const said = errorMessage(error)
    return {
      ok: false,
      reason: deniedOf(error) ? 'denied' : UNREACHABLE.test(said) ? 'unreachable' : 'refused',
      message: said,
    }
  }
}

/** The Domains installed on the instance, read as `reader`, each with the Schema revision it runs. */
export function installedOn(reader: LiveReader): Promise<InstanceAnswer<InstalledRevision[]>> {
  return schemaRead(reader, (schema) => schema.installed())
}

/** The Schema the instance runs for its installed Domain `origin`, read as `reader`. */
export function installedSchemaOf(
  reader: LiveReader,
  origin: string,
): Promise<InstanceAnswer<InstalledSchemaDocument>> {
  return schemaRead(reader, (schema) => schema.bundle(origin))
}

/** The behavior data the instance's installed Domain `origin` is served with at `revision`. */
export function installedBehaviorDataOf(
  reader: LiveReader,
  origin: string,
  revision: string,
  through: ExtensionReads,
): Promise<InstanceAnswer<ServedBehaviorData>> {
  return schemaRead(reader, (schema) => schema.behaviorData(origin, revision, through))
}

/** A Domain's Query, from the Domain's own module, run on the instance as `reader`. */
export async function liveQuery(input: {
  readonly reader: LiveReader
  readonly root: string
  readonly schema: string
  readonly origin: string
  readonly file: string
  readonly exported: string
  readonly value: unknown
  readonly signal: AbortSignal
}): Promise<LiveQueryResult> {
  const lease = await leaseOf(input.reader)
  if ('refused' in lease) return { ok: false, kind: 'refused', error: lease.refused }
  const result = await runLiveQuery({ ...input, graph: lease.client })
  lease.touch()
  return result
}
