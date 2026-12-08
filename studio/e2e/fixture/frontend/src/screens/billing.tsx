import { useMutation, useQuery } from '@astrale-os/shell-react'
import { Link, Outlet, useParams } from '@tanstack/react-router'

import { settleInvoice } from '../../../mutations/invoice.js'
import { invoicePage, unpaidInvoices } from '../../../queries/invoice.js'

/** Billing's own menu, above its screens. */
export function Billing() {
  return (
    <section>
      <Link to="/billing/invoices">Invoices</Link>
      <Link to="/billing/reports">Reports</Link>
      <Outlet />
    </section>
  )
}

/** The invoices to collect. */
export function Invoices() {
  const invoices = useQuery(unpaidInvoices, undefined)
  return (
    <ul>
      {(invoices.data ?? []).map((invoice) => (
        <Link key={invoice.id} to="/billing/invoices/$invoiceId" params={{ invoiceId: invoice.id }}>
          Open the invoice
        </Link>
      ))}
    </ul>
  )
}

/** One invoice, and a way to record its payment. */
export function Invoice() {
  const { invoiceId } = useParams({ from: '/billing/invoices/$invoiceId' })
  const invoice = useQuery(invoicePage, invoiceId)
  const settle = useMutation(settleInvoice)
  return (
    <main>
      <p>{invoice.data?.total}</p>
      <button onClick={() => settle.run({ invoice: invoiceId, amount: 100 })}>
        Record the payment
      </button>
      <Link to="/billing/invoices">Back to the invoices</Link>
    </main>
  )
}
