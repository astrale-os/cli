import { defineDomain, requirements } from '@astrale-os/sdk/domain'
import { K, schema as language } from '@astrale-os/sdk/schema'

import { runtime } from './runtime.js'
import { StudioE2ESchema } from './schema/index.js'

const S = language.resolve(StudioE2ESchema)

/**
 * The Domain reads and writes its own graph. A manager is an agent, an agent a viewer; a manager
 * grants the agent Role, the installed Domain the manager Role. It reads the Identities of the
 * instance and the Payouts of Payments, and calls the Kernel's query.
 */
export const domain = defineDomain({
  schema: StudioE2ESchema,
  runtime,
  requirements: requirements({
    roles: [
      { role: K.core.nodes['graph.reader'], members: [requirements.domain] },
      { role: K.core.nodes['graph.writer'], members: [requirements.domain] },
      {
        role: S.core.nodes.agent,
        members: [S.core.nodes.manager],
        granters: [S.core.nodes.manager],
      },
      { role: S.core.nodes.manager, granters: [requirements.domain] },
      { role: S.core.nodes.viewer, members: [S.core.nodes.agent] },
    ],
    scopes: [
      { on: K.classes.Identity, operations: ['read'] },
      { on: S.dependencies.payments.classes.Payout, operations: ['read', 'traverse'] },
      { on: K.functions.query, operations: ['call'] },
    ],
  }),
})

export default domain
