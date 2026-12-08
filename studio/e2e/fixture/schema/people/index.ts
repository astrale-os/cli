import {
  core,
  edgeClass,
  K,
  type NodeClass,
  nodeClass,
  policy,
  property,
} from '@astrale-os/sdk/schema'

import { icons } from '../icons.js'
import { Party } from '../shared/index.js'
import { boolean, string } from '../values.js'

export const Person = nodeClass({
  policies: { read: true },
  description: 'A human being known to the company, who may sign in.',
  icon: icons.party,
  extends: [Party, K.classes.Identity],
  properties: {
    fullName: string,
    phone: property(string, { required: false }),
  },
})

export const Company = nodeClass({
  policies: { read: true },
  description: 'An organisation we do business with.',
  icon: icons.company,
  extends: [Party],
  properties: {
    legalName: string,
    country: string,
    active: property(boolean, { required: false }),
  },
})

export const Team = nodeClass({
  policies: { read: true },
  description: 'An internal team owning a set of accounts.',
  icon: icons.team,
  properties: { name: string, region: string },
})

export const WorksAt = edgeClass.directed({
  policies: { read: true },
  description: 'Employment relationship.',
  properties: { title: property(string, { required: false }) },
  source: { as: 'employee', accepts: [Person], outgoing: '0..*' },
  target: { as: 'employer', accepts: [Company], incoming: '0..*' },
})

export const BelongsToTeam = edgeClass.directed({
  policies: { read: true },
  description: 'Internal team membership.',
  source: { as: 'member', accepts: [Person], outgoing: '0..1' },
  target: { as: 'team', accepts: [Team], incoming: '0..*' },
})

export const platformTeam = core.node(Team, { name: 'Platform', region: 'EU' })
export const supportTeam = core.node(Team, { name: 'Support', region: 'US' })
export const opsBot = core.node(Person, {
  displayName: 'Ops bot',
  fullName: 'Operations Bot',
  email: 'ops-bot@studio-demo.astrale.ai',
})
export const house = core.node(Company, {
  displayName: 'Studio Demo',
  legalName: 'Studio Demo SAS',
  country: 'FR',
  active: true,
})
export const opsBotInPlatform = core.edge(opsBot, BelongsToTeam, platformTeam, {})
export const opsBotAtHouse = core.edge(opsBot, WorksAt, house, { title: 'Automation' })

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
