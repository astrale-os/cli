import { expect, fixtureBundle, test } from './test'

/**
 * The Domain's Queries reach the Studio with what they read and what they take: Live's Query runs
 * them on the instance.
 *
 * The fixture declares five Queries: `ticketsAboutAccount` takes a Company and an optional status
 * and reads each Ticket about it with that Company and who raised it; `ticketPage` takes one
 * Ticket; `companies` takes nothing; its View's billing screens read the other two.
 */

test("the Domain's Queries reach the Studio with what they read and what they take", async ({
  request,
}) => {
  const { overlay } = await fixtureBundle(request)
  const queries = new Map(
    overlay.definitions.filter((one) => one.kind === 'query').map((one) => [one.id, one]),
  )
  expect([...queries.keys()].sort()).toEqual([
    'crm.company.all',
    'crm.invoice.page',
    'crm.invoice.unpaid',
    'crm.ticket.about-account',
    'crm.ticket.page',
  ])
  const reads = (id: string) =>
    queries.get(id)!.effects?.map((effect) => `${effect.kind} ${effect.role} ${effect.class}`)

  expect(reads('crm.ticket.about-account')).toEqual([
    'read root Ticket',
    'read traverse AboutAccount',
    'read traverse Company',
    'read traverse RaisedBy',
    'read traverse Person',
  ])
  expect(queries.get('crm.ticket.about-account')!.input).toMatchObject({
    form: 'fields',
    fields: [
      {
        name: 'account',
        kind: 'node',
        optional: false,
        uses: [{ kind: 'node', class: 'Company' }],
      },
      {
        name: 'status',
        kind: 'value',
        optional: true,
        uses: [{ kind: 'property', class: 'Ticket', property: 'status' }],
      },
    ],
  })

  expect(reads('crm.ticket.page')).toEqual([
    'read root Ticket',
    'read traverse RaisedBy',
    'read traverse Person',
    'read traverse AboutAccount',
    'read traverse Company',
    'read traverse MessageOn',
    'read traverse Message',
  ])
  expect(queries.get('crm.ticket.page')!.input).toMatchObject({
    form: 'value',
    fields: [{ name: 'ticket', kind: 'node', optional: false }],
  })

  expect(reads('crm.company.all')).toEqual(['read root Company'])
  expect(queries.get('crm.company.all')!.input).toEqual({ form: 'none', fields: [] })
})
