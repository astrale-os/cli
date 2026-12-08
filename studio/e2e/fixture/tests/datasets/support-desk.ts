import { defineDataset } from '@astrale-os/sdk/testing'

import { StudioE2ESchema } from '../../schema/index.js'

/**
 * Two people at one customer, each with the ticket they raised, and an invoice billed to the
 * customer: read as Ann, Bob's ticket is the one Node the Ticket read Policy refuses.
 */
export default defineDataset(StudioE2ESchema, {
  id: 'support-desk',
  title: 'Support desk',
  description: 'Two people at Acme, the ticket each raised, and an invoice billed to Acme.',
  graph({ classes, node, edge }) {
    const acme = node(classes.Company, {
      id: 'acme',
      props: { displayName: 'Acme', legalName: 'Acme SAS', country: 'FR' },
    })
    const ann = node(classes.Person, {
      id: 'ann',
      props: { displayName: 'Ann', fullName: 'Ann Lee' },
    })
    const bob = node(classes.Person, {
      id: 'bob',
      props: { displayName: 'Bob', fullName: 'Bob Stone' },
    })
    const printer = node(classes.Ticket, {
      id: 'printer',
      props: { subject: 'Printer jams', status: 'open' },
    })
    const login = node(classes.Ticket, {
      id: 'login',
      props: { subject: 'Cannot log in', status: 'open' },
    })
    const invoice = node(classes.Invoice, {
      id: 'invoice-1',
      props: {
        reference: 'INV-1',
        total: 120,
        attachment: {
          digest: 'sha256:9f2c4b1e8a7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a3928170f6e5d4c',
          mediaType: 'application/pdf',
          size: 48_213,
        },
      },
    })
    edge(classes.WorksAt, ann, acme)
    edge(classes.WorksAt, bob, acme)
    edge(classes.RaisedBy, printer, ann)
    edge(classes.RaisedBy, login, bob)
    edge(classes.AboutAccount, printer, acme)
    edge(classes.BilledTo, invoice, acme)
  },
})
