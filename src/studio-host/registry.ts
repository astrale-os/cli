/**
 * Admin's Domain registry as Studio reads it through its host: in the caller's own Admin session,
 * which the CLI resolves, opens and closes as `astrale domain versions` and
 * `__domain-registry bundle` do. Studio holds no key or token, and decodes the documents it is
 * handed itself; only Admin's Domain Nodes are decoded here, by Admin's contract.
 */
import type { Node } from '@astrale-os/sdk/graph/node'
import type { HostAdminSession, HostDomain, HostRegistry } from '@astrale-os/studio/host'

import type { ConnectionTarget } from '../connection/target'

import { AdminContract } from '../admin/contract'
import {
  type AdminRegistryApi,
  compareVersions,
  connectAdminRegistry,
  registryErrorDocument,
  registryFailure,
} from '../admin/registry'
import { withAdminClientSession } from '../connection'

export const registry = {
  withSession: (work) =>
    withAdminClientSession({}, (session) =>
      work(adminSession(connectAdminRegistry(session), session.target)),
    ),
  // the refusal `astrale domain versions --json` prints for it: its code, message and details
  refusal: (cause) => registryErrorDocument(registryFailure(cause, 'read')).error,
  compareVersions,
} satisfies HostRegistry

/** The reads Studio makes of one Admin session's registry, on the Admin instance at `target`. */
function adminSession(
  registry: Pick<AdminRegistryApi, 'index' | 'bundle' | 'domains'>,
  target: Pick<ConnectionTarget, 'slug' | 'url'>,
): HostAdminSession {
  return {
    admin: target.slug ?? target.url,
    index: (origin) => registry.index(origin),
    bundle: (origin, version, output) => registry.bundle(origin, version, output),
    async domains(page) {
      const { nodes, next } = await registry.domains(page)
      return {
        domains: decodeDomainNodes(nodes),
        ...(next === undefined ? {} : { next }),
      }
    },
  }
}

const DOMAIN = AdminContract.properties.domain

/** Admin's `Domain` Nodes: whole or not at all. */
function decodeDomainNodes(nodes: readonly Node[]): HostDomain[] | undefined {
  const domains: HostDomain[] = []
  for (const { props } of nodes) {
    const origin = text(props[DOMAIN.origin])
    if (origin === undefined) return undefined
    const name = text(props[DOMAIN.name])
    const description = text(props[DOMAIN.description])
    domains.push({
      origin,
      ...(name === undefined ? {} : { name }),
      ...(description === undefined ? {} : { description }),
    })
  }
  return domains
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
