import { core, K, type NodeClass, nodeClass, policy } from '@astrale-os/sdk/schema'

import { icons } from '../icons.js'

/** The caller holds a Role: it is the Role, or a member of it at any depth. */
export const hasRole = policy({
  description: 'The caller holds this Role.',
  input: { object: K.classes.Role },
  match: ({ input, sameNode, subject }) => sameNode(subject, input.object),
})

/** A Role the CRM declares: who reads its tickets, who works them, who escalates them. */
export const Role = nodeClass({
  description: 'A Role the CRM declares.',
  icon: icons.role,
  inheritance: 'final',
  abstract: false,
  extends: [K.classes.Role],
  policies: { read: true, traverse: true },
})

const role = (name: string) =>
  core.node((): NodeClass => Role, { [K.classes.Named.properties.name.key]: name })

/**
 * - `viewer` reads every ticket.
 * - `agent` is a viewer who also works tickets.
 * - `manager` is an agent who also escalates them; a manager grants the agent Role.
 */
export const roles = {
  viewer: role('viewer'),
  agent: role('agent'),
  manager: role('manager'),
}
