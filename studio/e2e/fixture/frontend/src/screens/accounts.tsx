import { useQuery } from '@astrale-os/shell-react'
import { Link, useParams } from '@tanstack/react-router'

import { companies } from '../../../queries/company.js'
import { ticketsAboutAccount } from '../../../queries/ticket.js'

/** Every account, each a way to its page. */
export function Accounts() {
  const accounts = useQuery(companies, undefined)
  return (
    <ul>
      {(accounts.data ?? []).map((account) => (
        <Link key={account.id} to="/accounts/$accountId" params={{ accountId: account.id }}>
          Open the account
        </Link>
      ))}
    </ul>
  )
}

/** One account: its tickets, and a way to raise one. */
export function Account() {
  const { accountId } = useParams({ from: '/accounts/$accountId' })
  const tickets = useQuery(ticketsAboutAccount, { account: accountId })
  return (
    <main>
      <Link to="/accounts">Back to the accounts</Link>
      {(tickets.data ?? []).map((ticket) => (
        <Link key={ticket.id} to="/tickets/$ticketId" params={{ ticketId: ticket.id }}>
          Open the ticket
        </Link>
      ))}
      <Link to="/tickets/new">Raise a ticket</Link>
    </main>
  )
}
