import type { Call, Input } from '@astrale-os/sdk/client'
import type { Node } from '@astrale-os/sdk/graph/node'

import { ClientSession } from '@astrale-os/sdk/client/session'
import { mock } from 'bun:test'

export function adminSession(implementation?: (target: string, input: unknown) => unknown): {
  readonly call: ReturnType<typeof mock>
  readonly reflection: ReturnType<typeof mock>
  readonly session: ClientSession
} {
  const call = mock<ClientSession['call']>(
    async (request: Call) => implementation?.(String(request.target), request.input) as Input,
  )
  const reflection = mock(() => {
    throw new Error('Routine Admin commands must not perform schema discovery or reflection.')
  })
  const session = Object.assign(
    new ClientSession({
      url: 'https://admin.test',
      policy: { maximumRouteAgeMs: 60_000 },
    }),
    {
      call,
      installation: reflection,
      snapshot: reflection,
      bind: reflection,
      invoke: reflection,
    },
  )
  return { call, reflection, session }
}

/** The Kernel's answer to a Query v7 list of Nodes read with their values. */
export function nodeListAnswer(nodes: readonly Node[], cursor?: string) {
  return {
    facts: nodes.map((node) => ({ fact: node.id, values: node.props, withheld: [] })),
    list: {
      items: nodes.map((node) => ({ fact: node.id, class: node.class, branches: {} })),
      ...(cursor === undefined ? { complete: true } : { complete: false, cursor }),
    },
    schema: 'sha256:test',
  }
}
