/**
 * The CLI as Studio's server reaches it in process: the host Studio declares (`studio/host`),
 * built from the CLI's own modules. `./server.ts` hands it to the server it runs. Members hand over
 * plain data and SDK types, never a CLI class.
 */

import type { HostSessions, StudioHost } from '@astrale-os/studio/host'

import { STUDIO_HOST_VERSION } from '@astrale-os/studio/host'

import pkg from '../../package.json' with { type: 'json' }
import { publishedRelease } from '../admin/registry/deployment'
import { RegistryError } from '../admin/registry/model'
import { withClientSession } from '../connection'
import {
  createClientSessionOptions,
  lookupManagedInstance,
  resolveTimeoutMs,
} from '../connection/session'
import { resolveConnectionTarget } from '../connection/target'
import { readIdentities } from '../identity'
import { matchAdminInstance, ownershipReason } from '../lib/admin/ownership'
import { fetchWithCaFile } from '../lib/ca-fetch'
import { readConfig } from '../lib/config'
import { getActive, readInstances, resetInstancesMemo } from '../lib/instance/bookmarks'
import { checkIssuerReachability } from '../lib/meta'
import { SCAFFOLDER } from '../lib/scaffolder'
import { registry } from './registry'
import { views } from './views'

/** Kernel sessions as Studio opens them, each presenting its principal's own credential. */
const sessions = {
  withSession: ({ instance, as, nestedTtlSeconds }, work) =>
    withClientSession(
      { instance, as },
      ({ target, session, graph, auth }) => work({ target, session, graph, auth }),
      // the identity's own credential, outliving each one the session mints by the margin asked
      { principal: 'caller', nestedTtlSeconds },
    ),
  /**
   * `withSession` as the instance's root, as `--root --as <as>`: `as` names the account that asks
   * Admin for it. The root token is held in this process's memory alone and asked again before it
   * expires, so Admin checks the account's rights at each renewal.
   */
  withRootSession: ({ instance, as, nestedTtlSeconds }, work) =>
    withClientSession(
      { instance, as, root: true },
      ({ target, session, graph, auth }) => work({ target, session, graph, auth }),
      { principal: 'caller', nestedTtlSeconds },
    ),
  ephemeralOptions(target, auth) {
    const fetch = target.caFile === undefined ? globalThis.fetch : fetchWithCaFile(target.caFile)
    // its routes stay in memory: nothing of a session Studio serves reaches the CLI's state on disk
    const { routeStore: _persisted, ...options } = createClientSessionOptions(
      target,
      fetch,
      auth,
      resolveTimeoutMs(undefined),
    )
    return options
  },
} satisfies HostSessions & { readonly withRootSession: HostSessions['withSession'] }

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
    async active() {
      // Studio outlives a command: an instance switched to since, here or in a terminal, is seen
      resetInstancesMemo()
      try {
        return (await getActive()).name
      } catch {
        return null
      }
    },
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
  sessions,
  registry,
  releases: {
    published: publishedRelease,
    // the deployment did not answer now (a timeout, the network, a busy or failing server)
    retryable: (error) => error instanceof RegistryError && error.details?.retryable === true,
  },
  views,
  scaffolder: SCAFFOLDER,
} satisfies StudioHost
