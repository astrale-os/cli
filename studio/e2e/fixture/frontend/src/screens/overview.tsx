import { useDomain, useMutation, useQuery } from '@astrale-os/shell-react'
import { Link } from '@tanstack/react-router'

import { companies } from '../../../queries/company.js'
import { PaymentsSchema } from '../../../schema/external.js'

/** The CRM overview: the accounts the business deals with, and a payout to send. */
export function Overview({ payout }: { payout: string }) {
  const accounts = useQuery(companies, undefined)
  const { Payout } = useDomain(PaymentsSchema).domain.classes
  const release = useMutation(Payout.methods.release)
  return (
    <main>
      <p>{accounts.data?.length ?? 0} accounts</p>
      <Link to="/accounts">See the accounts</Link>
      <Link to="/tickets">See the open tickets</Link>
      <button onClick={() => release.run(payout, {})}>Send the payout</button>
    </main>
  )
}
