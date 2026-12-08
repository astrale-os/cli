/**
 * The registry read through the CLI's own Admin session, in this process: the reads
 * `astrale domain versions` and `__domain-registry bundle` make, without starting either.
 *
 * The credential boundary is the CLI's. Its host (`registry.withSession`) resolves the configured
 * Admin target, selects the caller's identity, and opens and closes the session; the Studio hands
 * it a piece of work and is handed back the registry's answers. No Studio code reads the CLI's
 * configuration or holds a key or a token, and nothing of the session outlives the read it was
 * opened for.
 *
 * One session answers a whole question: `indexes` reads every origin asked in one session, a
 * few at a time. A refusal is the CLI's own: the host composes it exactly as a registry command's
 * error document does, and it keeps its code, message and details.
 */
import type { HostRegistry } from '../../../../host'
import type {
  RegistryDomain,
  RegistryDomains,
  RegistryIndex,
  Remote,
  RemoteFailure,
} from '../../../../shared/contracts/versions'
import type { BundleWritten, RegistryPort } from './port'

import { REGISTRY_STEP_LIMITS_MS } from '../../../../shared/contracts/versions'
import { studioHost } from '../../../host'
import { mapLimit, withDeadline } from '../../../reads/limits'
import { statusOfRefusal } from '../failure'
import { decodeRegistryIndex, isBundleDocument } from './decode'

/** Origins read at once inside one session. */
const INDEX_READS = 4
const DOMAIN_PAGE = 256
const DOMAIN_PAGES = 8

export function createCliSessionRegistry(
  options: {
    /** The registry read: the host's, unless given. */
    registry?: Pick<HostRegistry, 'withSession' | 'refusal'>
    /** How long each read may take before it answers offline. */
    limits?: { index: number; bundle: number }
  } = {},
): RegistryPort {
  const { limits = REGISTRY_STEP_LIMITS_MS } = options
  const reader = () => options.registry ?? studioHost().registry
  const open: HostRegistry['withSession'] = async (work) => reader().withSession(work)
  const readAt = () => new Date().toISOString()
  // a refusal is the document `astrale domain versions --json` would print for it
  const failureOf = (cause: unknown): RemoteFailure => {
    const error = reader().refusal(cause)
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
      const read = open(async (registry): Promise<Remote<RegistryDomains>> => {
        const domains: RegistryDomain[] = []
        let after: string | undefined
        for (let page = 0; page < DOMAIN_PAGES; page += 1) {
          const response = await registry.domains({ size: DOMAIN_PAGE, after })
          if (response.domains === undefined) return unreadable('its Domains')
          domains.push(...response.domains)
          after = response.next
          if (after === undefined)
            return { status: 'ok', value: listing(domains, registry.admin, true), readAt: readAt() }
        }
        return { status: 'ok', value: listing(domains, registry.admin, false), readAt: readAt() }
      }).catch(failureOf)
      return withDeadline(read, limits.index, () => late('list its Domains'))
    },
  }
}

function listing(domains: RegistryDomain[], admin: string, complete: boolean): RegistryDomains {
  const sorted = [...domains].sort((left, right) => left.origin.localeCompare(right.origin))
  return { domains: sorted, admin, complete }
}
