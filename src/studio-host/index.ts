/**
 * The CLI as Studio's server reaches it in process: the host Studio declares (`studio/host`),
 * built from the CLI's own modules. `./server.ts` hands it to the server it runs. Members hand over
 * plain data and SDK types, never a CLI class.
 */

import type { SessionAuth } from '@astrale-os/sdk/client/session'
import type { StudioHost } from '@astrale-os/studio/host'

import { STUDIO_HOST_VERSION } from '@astrale-os/studio/host'

import pkg from '../../package.json' with { type: 'json' }
import { publishedRelease } from '../admin/registry/deployment'
import { RegistryError } from '../admin/registry/model'
import { type ConnectionContext, withClientSession } from '../connection'
import {
  createClientSessionOptions,
  lookupManagedInstance,
  resolveTimeoutMs,
} from '../connection/session'
import { type ConnectionTarget, resolveConnectionTarget } from '../connection/target'
import { readIdentities } from '../identity'
import { matchAdminInstance, ownershipReason } from '../lib/admin/ownership'
import { fetchWithCaFile } from '../lib/ca-fetch'
import { readConfig } from '../lib/config'
import { getActive, readInstances, resetInstancesMemo } from '../lib/instance/bookmarks'
import { checkIssuerReachability } from '../lib/meta'
import { SCAFFOLDER } from '../lib/scaffolder'
import { registry } from './registry'
import { views } from './views'

const host = {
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
    async target(instance: string) {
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
    issuerKeys: (url: string, issuer?: string) => checkIssuerReachability(url, issuer),
    matchAdmin: matchAdminInstance,
    ownershipReason,
  },
  sessions: {
    withSession: <T>(
      {
        instance,
        as,
        nestedTtlSeconds,
      }: { readonly instance: string; readonly as: string; readonly nestedTtlSeconds: number },
      work: (
        session: Pick<ConnectionContext, 'target' | 'session' | 'graph' | 'auth'>,
      ) => Promise<T>,
    ) =>
      withClientSession(
        { instance, as },
        ({ target, session, graph, auth }) => work({ target, session, graph, auth }),
        // the identity's own credential, outliving each one the session mints by the margin asked
        { principal: 'caller', nestedTtlSeconds },
      ),
    ephemeralOptions(target: ConnectionTarget, auth: SessionAuth | undefined) {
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
  },
  registry,
  releases: {
    published: publishedRelease,
    // the deployment did not answer now (a timeout, the network, a busy or failing server)
    retryable: (error: unknown) =>
      error instanceof RegistryError && error.details?.retryable === true,
  },
  views,
  scaffolder: SCAFFOLDER,
}

/**
 * Studio 0.1.0-beta.9 is built on SDK 0.6.0-beta.93 while the CLI reads current releases with a
 * later SDK: the targets, sessions and releases handed over have the same wire shape, but each SDK
 * brings its own copy of the Kernel types, whose brands do not unify. Restore `satisfies
 * StudioHost` on `host` once the pinned Studio is built on the CLI's SDK.
 */
export const cliStudioHost: StudioHost = host as unknown as StudioHost
