/**
 * The registry as the Studio's facts: what each answer means and how long it stands, over a
 * `RegistryPort` that knows how to ask. Only reads are issued here.
 *
 * - An index is mutable (a new version, a yank). It stands fresh for `INDEX_FRESH_MS`; after that
 *   it is served as it is while one read replaces it. The registry's own answers stand, including
 *   that the caller may read nothing of an origin; a read nobody answered (offline, signed out,
 *   unreadable) reaches its readers and the next reader asks again. Origins asked within a few
 *   milliseconds of each other go to the registry as one question.
 * - A Publication names one release forever, and its release names its bundle by digest. A bundle
 *   is fetched once, verified by the port, and kept on this machine by its digest; whoever reads
 *   it back checks its bytes against that digest first, and fetches it again on any mismatch.
 *   Each reader is handed a copy in scratch, so nothing it does reaches what is kept.
 * - The registry's Domains stand like an index.
 * - An origin the registry carries nothing of (`isRegistryOrigin`: the Kernel), or a malformed
 *   one, is answered without asking.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  PublicationSummary,
  RegistryDomains,
  RegistryIndex,
  Remote,
  RemoteFailure,
  RemoteStatus,
} from '../../../../shared/contracts/versions'
import type { DiskStore } from '../../../reads/disk-store'
import type { FactKind } from '../../../reads/fact-cache'
import type { BundleWritten, RegistryPort } from './port'

import { isOrigin, isVersion } from '../../../../shared/contracts/versions'
import { isRegistryOrigin } from '../../../../shared/contracts/workspace'
import { createBatcher } from '../../../reads/batch'
import { createShelf } from '../../../reads/disk-store'
import { createFactCache } from '../../../reads/fact-cache'

/** How long an index or the Domains listing stands before a reader has it read again. */
export const INDEX_FRESH_MS = 60_000
/** How long single index reads wait for others to share their question. */
const GATHER_MS = 15
/** Origins in one question at most. */
const GATHER_LIMIT = 32

/** The statuses in which the registry itself answered. */
const ANSWERED = new Set<RemoteStatus>(['ok', 'not-found', 'refused'])

const answered = (answer: Remote<unknown>) => ANSWERED.has(answer.status)

const INDEX: FactKind<Remote<RegistryIndex>> = {
  freshMs: INDEX_FRESH_MS,
  keeps: answered,
  bound: 512,
}
const DOMAINS: FactKind<Remote<RegistryDomains>> = {
  freshMs: INDEX_FRESH_MS,
  keeps: answered,
  bound: 1,
}
const BUNDLE: FactKind<Remote<PublicationBundleFile>> = {
  freshMs: Number.POSITIVE_INFINITY,
  keeps: (answer) => answer.status === 'ok',
  bound: 256,
}

export interface PublicationBundleFile {
  /** A file this process owns, holding the Publication's verified bundle bytes. */
  file: string
  digest: string
}

export interface RegistryReader {
  /**
   * Every Publication of `origin` the caller may read; `fresh` asks the registry again, or joins
   * the read of `origin` already asking it.
   */
  index(origin: string, options?: { fresh?: boolean }): Promise<Remote<RegistryIndex>>
  bundleFile(
    origin: string,
    publication: Pick<PublicationSummary, 'version' | 'releaseDigest'>,
  ): Promise<Remote<PublicationBundleFile>>
  domains(options?: { fresh?: boolean }): Promise<Remote<RegistryDomains>>
  /** Drop what is known of `origin`'s index, after a Publish; of every origin's, after a refresh. */
  forget(origin?: string): void
}

export function createRegistryReader(
  port: RegistryPort,
  context: { store: DiskStore; scratch(): Promise<string>; now(): number },
): RegistryReader {
  const readAt = () => new Date(context.now()).toISOString()
  const failed = (message: string): RemoteFailure => ({
    status: 'failed',
    message,
    readAt: readAt(),
  })

  const gathered = createBatcher<Remote<RegistryIndex>>({
    windowMs: GATHER_MS,
    limit: GATHER_LIMIT,
    run: (origins) => port.indexes(origins),
    missing: (origin) => failed(`The registry gave no answer about ${origin}.`),
  })
  const indexes = createFactCache(
    INDEX,
    async (origin) => {
      if (!isOrigin(origin)) return failed(`${origin} is not a Domain origin.`)
      if (!isRegistryOrigin(origin)) return unpublished(origin, readAt())
      return gathered(origin)
    },
    context.now,
  )

  const domains = createFactCache(DOMAINS, () => port.domains(), context.now)

  /** Which bundle each release names: `[origin, version, release digest]` to its digest. */
  const releases = createShelf(context.store, RELEASES, { memory: 256, decode: decodeWritten })

  /** The bundle `release` names, as kept on this machine, if its bytes are still its digest's. */
  async function keptBundle(release: string): Promise<Uint8Array | undefined> {
    const written = await releases.get(release)
    if (written === undefined) return undefined
    const bytes = await context.store.read(BUNDLES, written.digest)
    return bytes !== undefined && holds(bytes, written) ? bytes : undefined
  }

  async function keep(release: string, file: string, written: BundleWritten): Promise<void> {
    const bytes = await readFile(file).catch(() => undefined)
    if (bytes === undefined || !holds(bytes, written)) return
    await context.store.write(BUNDLES, written.digest, bytes)
    await releases.put(release, written)
  }

  const bundles = createFactCache(
    BUNDLE,
    async (release): Promise<Remote<PublicationBundleFile>> => {
      const [origin, version] = JSON.parse(release) as [string, string, string]
      if (!isOrigin(origin) || !isVersion(version))
        return failed(`${origin}@${version} names no Publication.`)
      if (!isRegistryOrigin(origin)) return unpublished(origin, readAt())
      let file: string
      try {
        file = join(await context.scratch(), `${randomUUID()}.bundle`)
      } catch (error) {
        return failed(`No scratch directory for the bundle: ${messageOf(error)}`)
      }
      const kept = await keptBundle(release)
      if (kept !== undefined) {
        try {
          await writeFile(file, kept)
        } catch (error) {
          return failed(`The bundle could not be copied to scratch: ${messageOf(error)}`)
        }
        return { status: 'ok', value: { file, digest: digestOf(kept) }, readAt: readAt() }
      }
      const written = await port.bundle(origin, version, file)
      if (written.status !== 'ok') return written
      await keep(release, file, written.value)
      return { status: 'ok', value: { file, digest: written.value.digest }, readAt: written.readAt }
    },
    context.now,
  )

  return {
    index: (origin, options) => indexes.read(origin, options),
    bundleFile: (origin, publication) =>
      bundles.read(JSON.stringify([origin, publication.version, publication.releaseDigest])),
    domains: (options) => domains.read('domains', options),
    forget(origin) {
      indexes.forget(origin)
      if (origin === undefined) domains.forget()
    },
  }
}

/** Bundle bytes, kept by their digest. */
const BUNDLES = 'bundles'
/** Which bundle a release names, as `BundleWritten`. */
const RELEASES = 'releases.1'

const digestOf = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

/** Whether `bytes` are the bundle `written` names: its size and its digest. */
function holds(bytes: Uint8Array, written: BundleWritten): boolean {
  return bytes.byteLength === written.size && digestOf(bytes) === written.digest
}

function decodeWritten(document: unknown): BundleWritten | undefined {
  const { digest, size } = (document ?? {}) as Partial<Record<keyof BundleWritten, unknown>>
  return typeof digest === 'string' && typeof size === 'number' && Number.isSafeInteger(size)
    ? { digest, size }
    : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The answer about an origin the registry carries nothing of: nothing is asked for it. */
function unpublished(origin: string, readAt: string): RemoteFailure {
  return {
    status: 'not-found',
    message: `The registry carries no Publication of ${origin}: its Schema ships with the SDK a Domain is built with.`,
    readAt,
  }
}
