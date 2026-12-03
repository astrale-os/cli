/**
 * The registry as the Studio's facts: what each answer means and how long it stands, over a
 * `RegistryPort` that knows how to ask. Only reads are issued here.
 *
 * - An index is mutable (a new version, a yank). It stands fresh for `INDEX_FRESH_MS`; after that
 *   it is served as it is while one read replaces it. The registry's own answers stand, including
 *   that the caller may read nothing of an origin; a read nobody answered (offline, signed out,
 *   unreadable) reaches its readers and the next reader asks again. Origins asked within a few
 *   milliseconds of each other go to the registry as one question.
 * - A Publication names one release forever, so its bundle is fetched once per process, into
 *   scratch, verified by the port.
 * - The registry's Domains stand like an index.
 * - An origin the registry carries nothing of (`isRegistryOrigin`: the Kernel), or a malformed
 *   one, is answered without asking.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import type {
  RegistryDomains,
  RegistryIndex,
  Remote,
  RemoteFailure,
  RemoteStatus,
} from '../../../../shared/contracts/versions'
import type { FactKind } from '../../../reads/fact-cache'
import type { RegistryPort } from './port'

import { isOrigin, isVersion } from '../../../../shared/contracts/versions'
import { isRegistryOrigin } from '../../../../shared/contracts/workspace'
import { createBatcher } from '../../../reads/batch'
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
  bundleFile(origin: string, version: string): Promise<Remote<PublicationBundleFile>>
  domains(options?: { fresh?: boolean }): Promise<Remote<RegistryDomains>>
  /** Drop what is known of `origin`'s index, after a Publish; of every origin's, after a refresh. */
  forget(origin?: string): void
}

export function createRegistryReader(
  port: RegistryPort,
  context: { scratch(): Promise<string>; now(): number },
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

  const bundles = createFactCache(
    BUNDLE,
    async (key): Promise<Remote<PublicationBundleFile>> => {
      const [origin, version] = JSON.parse(key) as [string, string]
      if (!isOrigin(origin) || !isVersion(version))
        return failed(`${origin}@${version} names no Publication.`)
      if (!isRegistryOrigin(origin)) return unpublished(origin, readAt())
      let file: string
      try {
        file = join(await context.scratch(), `${randomUUID()}.bundle`)
      } catch (error) {
        return failed(
          `No scratch directory for the bundle: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      const written = await port.bundle(origin, version, file)
      return written.status === 'ok'
        ? { status: 'ok', value: { file, digest: written.value.digest }, readAt: written.readAt }
        : written
    },
    context.now,
  )

  return {
    index: (origin, options) => indexes.read(origin, options),
    bundleFile: (origin, version) => bundles.read(JSON.stringify([origin, version])),
    domains: (options) => domains.read('domains', options),
    forget(origin) {
      indexes.forget(origin)
      if (origin === undefined) domains.forget()
    },
  }
}

/** The answer about an origin the registry carries nothing of: nothing is asked for it. */
function unpublished(origin: string, readAt: string): RemoteFailure {
  return {
    status: 'not-found',
    message: `The registry carries no Publication of ${origin}: its Schema ships with the SDK a Domain is built with.`,
    readAt,
  }
}
