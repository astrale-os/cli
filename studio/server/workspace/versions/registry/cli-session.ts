import { Query } from '@astrale-os/sdk/query'

/**
 * The registry read through the CLI's own Admin session, in this process: the code
 * `astrale domain versions` and `__domain-registry bundle` run, without starting either.
 *
 * The credential boundary is the CLI's. `withAdminClientSession` resolves the configured Admin
 * target, selects the caller's identity, and opens and closes the session inside the CLI's
 * connection module; the Studio hands it a piece of work and is handed back the registry's
 * answers. No Studio code reads the CLI's configuration or holds a key or a token, and nothing of
 * the session outlives the read it was opened for.
 *
 * One session answers a whole question: `indexes` reads every origin asked in one session, a
 * few at a time. A refusal is the CLI's own: `registryFailure` composes it exactly as a registry
 * command's error document does, and it keeps its code, message and details.
 */
import type { AdminRegistryApi } from '../../../../../src/admin/registry'
import type { ConnectionContext } from '../../../../../src/connection'
import type {
  RegistryDomain,
  RegistryDomains,
  RegistryIndex,
  Remote,
  RemoteFailure,
} from '../../../../shared/contracts/versions'
import type { BundleWritten, RegistryPort } from './port'

import { AdminContract } from '../../../../../src/admin/contract'
import {
  connectAdminRegistry,
  registryErrorDocument,
  registryFailure,
} from '../../../../../src/admin/registry'
import { withAdminClientSession } from '../../../../../src/connection'
import { REGISTRY_STEP_LIMITS_MS } from '../../../../shared/contracts/versions'
import { mapLimit, withDeadline } from '../../../reads/limits'
import { statusOfRefusal } from '../failure'
import { decodeDomainNodes, decodeRegistryIndex, isBundleDocument } from './decode'

/** Origins read at once inside one session. */
const INDEX_READS = 4
const DOMAIN_PAGE = 256
const DOMAIN_PAGES = 8

/** Runs `work` in one Admin session of the caller's own, closed once it settles. */
export type AdminSessionOpener = <T>(
  work: (registry: AdminRegistryApi, session: ConnectionContext) => Promise<T>,
) => Promise<T>

const openAdminSession: AdminSessionOpener = (work) =>
  withAdminClientSession({}, (session) => work(connectAdminRegistry(session), session))

export function createCliSessionRegistry(
  options: {
    open?: AdminSessionOpener
    now?: () => number
    /** How long each read may take before it answers offline. */
    limits?: { index: number; bundle: number }
  } = {},
): RegistryPort {
  const { open = openAdminSession, now = Date.now, limits = REGISTRY_STEP_LIMITS_MS } = options
  const readAt = () => new Date(now()).toISOString()
  // a refusal is the document `astrale domain versions --json` would print for it
  const failureOf = (cause: unknown): RemoteFailure => {
    const { error } = registryErrorDocument(registryFailure(cause, 'read'))
    return {
      status: statusOfRefusal(error),
      code: error.code,
      message: error.message,
      readAt: readAt(),
    }
  }
  const late = (what: string): RemoteFailure => ({
    status: 'offline',
    message: `The registry gave no answer in time to ${what}.`,
    readAt: readAt(),
  })
  const unreadable = (what: string): RemoteFailure => ({
    status: 'failed',
    message: `The registry answered ${what} with a document this Studio cannot read.`,
    readAt: readAt(),
  })

  return {
    async indexes(origins) {
      const answers = new Map<string, Remote<RegistryIndex>>()
      const read = open((registry) =>
        mapLimit(origins, INDEX_READS, async (origin) => {
          const answer = await registry.index(origin).then((document): Remote<RegistryIndex> => {
            const index = decodeRegistryIndex(document)
            return index?.origin === origin
              ? { status: 'ok', value: index, readAt: readAt() }
              : unreadable(`the versions of ${origin}`)
          }, failureOf)
          answers.set(origin, answer)
        }),
      ).catch((cause: unknown) => {
        // no session: every origin not answered yet is refused alike
        const failure = failureOf(cause)
        for (const origin of origins) if (!answers.has(origin)) answers.set(origin, failure)
      })
      await withDeadline(read, limits.index, () => undefined)
      for (const origin of origins)
        if (!answers.has(origin)) answers.set(origin, late(`the versions of ${origin}`))
      return answers
    },

    bundle(origin, version, file) {
      const what = `the bundle of ${origin}@${version}`
      const read = open((registry) => registry.bundle(origin, version, file)).then(
        (document): Remote<BundleWritten> =>
          isBundleDocument(document, origin, version)
            ? {
                status: 'ok',
                value: { digest: document.bundle.digest, size: document.bundle.size },
                readAt: readAt(),
              }
            : unreadable(what),
        failureOf,
      )
      return withDeadline(read, limits.bundle, () => late(what))
    },

    domains() {
      const read = open(async (_registry, session): Promise<Remote<RegistryDomains>> => {
        const query = Query.from({ nodes: [AdminContract.classes.Domain] }).select({
          kind: 'nodes',
          projection: { kind: 'value' },
        })
        const domains: RegistryDomain[] = []
        const admin = session.target.slug ?? session.target.url
        let after: string | undefined
        for (let page = 0; page < DOMAIN_PAGES; page += 1) {
          const response = await session.graph.query(query, {
            page: { size: DOMAIN_PAGE, ...(after === undefined ? {} : { after }) },
          })
          const nodes = response.result.kind === 'nodes' ? response.result.nodes : undefined
          const decoded = nodes && decodeDomainNodes(nodes)
          if (decoded === undefined) return unreadable('its Domains')
          domains.push(...decoded)
          after = response.page.next
          if (after === undefined)
            return { status: 'ok', value: listing(domains, admin, true), readAt: readAt() }
        }
        return { status: 'ok', value: listing(domains, admin, false), readAt: readAt() }
      }).catch(failureOf)
      return withDeadline(read, limits.index, () => late('list its Domains'))
    },
  }
}

function listing(domains: RegistryDomain[], admin: string, complete: boolean): RegistryDomains {
  const sorted = [...domains].sort((left, right) => left.origin.localeCompare(right.origin))
  return { domains: sorted, source: 'admin-graph-query', admin, complete }
}
