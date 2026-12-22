import type { ClientSession } from '@astrale-os/sdk/client/session'

import { ClassKey } from '@astrale-os/sdk/graph/class'
import { Path } from '@astrale-os/sdk/graph/path'
import { PropertyKey, K } from '@astrale-os/sdk/schema'

import { AstraleError } from '../errors'
import { mapBounded } from '../lib/concurrency'
import { AdminContract } from './contract'
import { readAllNodes, type AdminGraphQueryApi } from './graph'

/**
 * The Fleet an Instance is created in: the explicit one, else the caller's sole usable Fleet.
 * Selection is advisory; each Admin callable still admits the live caller through its policy.
 */
export async function resolveAdminFleet(context: {
  fleet?: string
  session: ClientSession
  graph: AdminGraphQueryApi
}): Promise<Path> {
  if (context.fleet !== undefined) return Path.parse(context.fleet)
  const nodes = await readAllNodes(
    context.graph,
    {
      query: 'astrale.query/7',
      list: { nodes: [ClassKey.of(AdminContract.classes.Fleet)], select: 'value' },
    },
    { label: 'Fleet directory', maximum: 10_000, maximumPages: 40 },
  )
  const auth = context.session.auth
  const slugKey = PropertyKey.of(AdminContract.classes.Fleet, 'slug')
  const fleets = await mapBounded(nodes, 8, async (node) => {
    const slug = node.props[slugKey]
    const name = node.props[K.classes.Named.properties.name.key]
    if (typeof slug !== 'string' || typeof name !== 'string') {
      throw new AstraleError(
        'FLEET_UNAVAILABLE',
        `Fleet @${node.id} has no slug or name: its Admin data needs a migration.`,
        'Choose a Fleet explicitly with --fleet @<id>.',
      )
    }
    return {
      id: node.id,
      slug,
      name,
      usable: await auth.can({
        policy: AdminContract.policies.useFleet,
        object: node.id,
      }),
    }
  })
  const candidates = fleets.filter((fleet) => fleet.usable)
  const selected = candidates.length === 1 ? candidates[0] : undefined
  if (selected !== undefined) return Path.id(selected.id)
  throw new AstraleError(
    candidates.length === 0 ? 'FLEET_UNAVAILABLE' : 'FLEET_SELECTION_REQUIRED',
    candidates.length === 0
      ? 'No Fleet is available for this operation.'
      : 'Multiple Fleets are available. Choose one for this operation.',
    candidates.length === 0
      ? 'Ask a Fleet administrator for access.'
      : `Pass --fleet with one of: ${candidates.map((fleet) => `${fleet.name} (@${fleet.id})`).join(', ')}.`,
  )
}
