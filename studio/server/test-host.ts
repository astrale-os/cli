/**
 * A host for a test, installed as the CLI installs its own. It answers with what the test gives it
 * and, for the CLI's rules a test does not give, with stand-ins. Every other member fails, naming
 * itself, so a test sees which part of the CLI it reached.
 */

import { accept, type DomainRelease, url as releaseUrl } from '@astrale-os/sdk/release'

import {
  type DeploymentReader,
  type HostInstances,
  type HostRefusal,
  type HostRegistry,
  type HostReleases,
  type HostSessions,
  type HostViews,
  STUDIO_HOST_VERSION,
  type StudioHost,
} from '../host'
import { installStudioHost } from './host'

export interface TestHost {
  cliVersion?: string
  instances?: Partial<HostInstances>
  sessions?: Partial<HostSessions>
  registry?: Partial<HostRegistry>
  releases?: Partial<HostReleases>
  views?: Partial<HostViews>
  scaffolder?: string
}

const unansweredError = (member: string) => new Error(`this test's Studio host gives no ${member}`)
const unanswered = (member: string) => () => Promise.reject(unansweredError(member))
const unansweredNow = (member: string) => () => {
  throw unansweredError(member)
}

/** The CLI's words for an instance that is or is not the caller's. */
const OWNERSHIP_WORDS = {
  owned: 'Owner',
  'not-owner': 'Not owner',
  'not-managed': 'Not an Admin instance',
  ambiguous: 'Ambiguous Admin instance',
} as const

/** Install a test's host, and return it. */
export function installTestHost(given: TestHost = {}): StudioHost {
  const host: StudioHost = {
    version: STUDIO_HOST_VERSION,
    cliVersion: given.cliVersion ?? '0.0.0-test',
    instances: {
      bookmarks: unanswered('instances.bookmarks'),
      active: unanswered('instances.active'),
      target: unanswered('instances.target'),
      identities: unanswered('instances.identities'),
      issuerKeys: unanswered('instances.issuerKeys'),
      // a stand-in for the CLI's rule: the record whose issuer (else URL) is the Kernel's, exactly
      matchAdmin: (kernel, records) => {
        const key = kernel.issuer ?? kernel.url
        const matches = records.filter((record) => (record.issuer ?? record.url) === key)
        return matches.length > 1 ? 'ambiguous' : matches[0]
      },
      ownershipReason: (status) => OWNERSHIP_WORDS[status],
      ...given.instances,
    },
    sessions: {
      withSession: unanswered('sessions.withSession'),
      ephemeralOptions: unansweredNow('sessions.ephemeralOptions'),
      ...given.sessions,
    },
    registry: {
      withSession: unanswered('registry.withSession'),
      refusal: refusalOf,
      // a stand-in for the CLI's rule: SemVer precedence
      compareVersions: (left, right) => Bun.semver.order(left, right),
      ...given.registry,
    },
    releases: {
      published: publishedRelease,
      retryable: (error) => error instanceof NotNow,
      ...given.releases,
    },
    views: {
      ownership: unanswered('views.ownership'),
      refusal: unansweredNow('views.refusal'),
      open: unanswered('views.open'),
      release: unanswered('views.release'),
      path: unansweredNow('views.path'),
      ...given.views,
    },
    scaffolder: given.scaffolder ?? 'create-astrale-domain@0.0.0-test',
  }
  installStudioHost(host)
  return host
}

/** A deployment that did not answer now. */
class NotNow extends Error {}

/**
 * A stand-in for the CLI's read of a Publication's release: the `release.json` its deployment
 * serves, admitted only under the digest the Publication names. A deployment that does not answer
 * may answer later.
 */
async function publishedRelease(
  reader: DeploymentReader,
  publication: { readonly url: string; readonly releaseDigest: string },
): Promise<DomainRelease> {
  const response = await reader
    .fetch(releaseUrl(publication.url), {
      method: 'GET',
      signal: AbortSignal.timeout(reader.timeoutMs),
    })
    .catch((cause: unknown) => {
      throw new NotNow('The deployment did not answer.', { cause })
    })
  if (!response.ok) throw new Error('The deployment serves no release.')
  const release = accept(await response.json())
  if (release.digest !== publication.releaseDigest)
    throw new Error('The deployment does not serve the release its Publication names.')
  return release
}

/**
 * A stand-in for the refusal the CLI composes: a cause that carries a code, as the CLI's errors do,
 * keeps its code, message and details; any other is a read the CLI could not run.
 */
function refusalOf(cause: unknown): HostRefusal {
  const { code, message, details } = (cause ?? {}) as Partial<Record<string, unknown>>
  if (typeof code === 'string' && typeof message === 'string')
    return {
      code,
      message,
      ...(details === undefined ? {} : { details: details as Record<string, unknown> }),
    }
  return {
    code: 'REGISTRY_UNAVAILABLE',
    message: `The registry command failed in this CLI: ${cause instanceof Error ? cause.message : String(cause)}`,
    details: { reason: 'client' },
  }
}
