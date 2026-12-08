import type { NodeId } from '@astrale-os/sdk/graph/node'

import { defineMutation } from '@astrale-os/sdk/mutation'

import type { StudioE2ESchema } from '../schema/index.js'

export interface RaiseTicketInput {
  /** The Company the ticket is about. */
  readonly account: NodeId
  /** The Person who raises it. */
  readonly reporter: NodeId
  readonly subject: string
}

/** Open a ticket about an account, raised by one of its people. */
export const raiseTicket = defineMutation<StudioE2ESchema>()('crm.ticket.raise', {
  build: (input: RaiseTicketInput, { Ticket, RaisedBy, AboutAccount }, mutation) => {
    const ticket = mutation.createNode({
      as: 'ticket',
      class: Ticket,
      props: { subject: input.subject, status: 'open' },
    })
    mutation.createEdge({ class: RaisedBy, source: ticket, target: input.reporter })
    mutation.createEdge({ class: AboutAccount, source: ticket, target: input.account })
  },
})

/** Close a ticket once it is answered. */
export const closeTicket = defineMutation<StudioE2ESchema>()('crm.ticket.close', {
  build: (input: { readonly ticket: NodeId }, { Ticket }, mutation) => {
    mutation.updateNode({ node: input.ticket, class: Ticket, props: { status: 'closed' } })
  },
})
