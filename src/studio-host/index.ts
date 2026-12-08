/**
 * The CLI as Studio's server reaches it in process: the host Studio declares (`studio/host`),
 * built from the CLI's own modules. `bin/run.ts` hands it to the `__studio-server` mode. Members
 * hand over plain data and SDK types, never a CLI class.
 */

import type { StudioHost } from '../../studio/host'

import pkg from '../../package.json' with { type: 'json' }
import { STUDIO_HOST_VERSION } from '../../studio/host'
import { studioActiveInstanceName } from '../commands/studio-views'
import { lookupManagedInstance } from '../connection/session'
import { resolveConnectionTarget } from '../connection/target'
import { readIdentities } from '../identity'
import { matchAdminInstance, ownershipReason } from '../lib/admin/ownership'
import { readConfig } from '../lib/config'
import { readInstances, resetInstancesMemo } from '../lib/instance/bookmarks'
import { checkIssuerReachability } from '../lib/meta'

export const cliStudioHost = {
  version: STUDIO_HOST_VERSION,
  cliVersion: pkg.version,
  instances: {
    async bookmarks() {
      // Studio outlives a command: a bookmark another terminal added since is read
      resetInstancesMemo()
      const store = await readInstances()
      return {
        ...(store.active ? { active: store.active } : {}),
        instances: Object.fromEntries(
          Object.entries(store.instances).map(([name, { url, issuer }]) => [
            name,
            { ...(url === undefined ? {} : { url }), ...(issuer === undefined ? {} : { issuer }) },
          ]),
        ),
      }
    },
    active: () => studioActiveInstanceName(),
    async target(instance) {
      return resolveConnectionTarget({ instance }, await readConfig(), {
        managed: (slug) => lookupManagedInstance(slug, { instance }),
      })
    },
    async identities() {
      const store = await readIdentities()
      return Object.entries(store.identities).map(([name, { source, issuer, subject }]) => ({
        name,
        ...(source === undefined ? {} : { source }),
        ...(issuer === undefined ? {} : { issuer }),
        subject,
      }))
    },
    issuerKeys: (url, issuer) => checkIssuerReachability(url, issuer),
    matchAdmin: matchAdminInstance,
    ownershipReason,
  },
} satisfies StudioHost
