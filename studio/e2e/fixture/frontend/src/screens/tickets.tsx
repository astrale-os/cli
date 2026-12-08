import { useMutation, useQuery } from '@astrale-os/shell-react'
import { Link, useNavigate, useParams } from '@tanstack/react-router'

import { closeTicket, raiseTicket } from '../../../mutations/ticket.js'
import { ticketPage, ticketsAboutAccount } from '../../../queries/ticket.js'

/** The open tickets of the house account. */
export function Tickets() {
  const tickets = useQuery(ticketsAboutAccount, { account: 'house', status: 'open' })
  return (
    <main>
      {(tickets.data ?? []).map((ticket) => (
        <Link key={ticket.id} to="/tickets/$ticketId" params={{ ticketId: ticket.id }}>
          Open the ticket
        </Link>
      ))}
      <Link to="/tickets/new">Raise a ticket</Link>
    </main>
  )
}

/** A form that raises a ticket, then shows it. */
export function NewTicket() {
  const raise = useMutation(raiseTicket)
  const navigate = useNavigate()
  const submit = async (subject: string) => {
    const ticket = await raise.run({ account: 'house', reporter: 'me', subject })
    navigate({ to: '/tickets/$ticketId', params: { ticketId: ticket.id } })
  }
  return <form onSubmit={() => submit('Help')} />
}

/** One ticket, its thread, and a way to close it. */
export function Ticket() {
  const { ticketId } = useParams({ from: '/tickets/$ticketId' })
  const ticket = useQuery(ticketPage, ticketId)
  const close = useMutation(closeTicket)
  const navigate = useNavigate()
  // where the ticket sends its reader back depends on where it was opened from
  const back = new URLSearchParams(location.search).get('from') ?? '/tickets'
  return (
    <main>
      <h1>{ticket.data?.subject}</h1>
      <button onClick={() => close.run({ ticket: ticketId })}>Close the ticket</button>
      <button onClick={() => navigate({ to: back })}>Back</button>
    </main>
  )
}
