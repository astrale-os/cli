/**
 * A host for a test, installed as the CLI installs its own. It answers with what the test gives it
 * and, for the CLI's rules a test does not give, with stand-ins. Every other member rejects,
 * naming itself, so a test sees which part of the CLI it reached.
 */

import { type HostInstances, STUDIO_HOST_VERSION, type StudioHost } from '../host'
import { installStudioHost } from './host'

export interface TestHost {
  cliVersion?: string
  instances?: Partial<HostInstances>
}

const unanswered = (member: string) => () =>
  Promise.reject(new Error(`this test's Studio host gives no ${member}`))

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
  }
  installStudioHost(host)
  return host
}
