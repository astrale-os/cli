import type {
  ViewInfo,
  ViewPage,
  ViewPages,
  ViewReach,
  ViewReachRead,
} from '@shared/contracts/schema'

import { anatomy, bundle, classRef, importClass, nodeClass } from '../../schema/__tests__/fixture'

/**
 * A support desk, as the server reads its View's code, written by hand for the Views lens's tests:
 * one layout on every screen, a home, a ticket list, a new ticket and a ticket, and a screen that
 * bills through another Domain.
 */

export const DOMAIN = 'local.example.dev'
export const PAYMENTS = 'payments.example.dev'
export const at = (line: number) => [{ file: 'src/app.tsx', line }]

export const page = (path: string, more: Partial<ViewPage> = {}): ViewPage => ({
  id: path,
  path,
  params: [],
  file: 'src/app.tsx',
  line: 1,
  calls: [],
  definitions: [],
  reads: [],
  links: [],
  unresolved: [],
  ...more,
})
export const to = (path: string, label?: string) => ({
  to: path,
  ...(label === undefined ? {} : { label }),
  sites: at(2),
})
export const reading = (name: string) => ({ class: name, definitions: [], sites: at(4) })

export const DESK: ViewPages = {
  router: 'tanstack-file',
  gaps: [],
  pages: [
    page('', {
      id: 'layout:',
      layout: true,
      name: 'Frame',
      frames: ['/', '/tickets', '/tickets/new', '/tickets/$id', '/billing', '/archive'],
      links: [to('/tickets', 'Tickets'), to('/', 'Home')],
      reads: [reading('Agent')],
    }),
    page('/', {
      links: [
        to('/billing', 'Billing'),
        to('/tickets', 'Tickets'),
        to('/tickets', 'Open tickets'),
        to('/', 'Home'),
      ],
    }),
    page('/tickets', {
      name: 'TicketsPage',
      reads: [reading('Ticket')],
      definitions: [{ kind: 'query', id: 'desk.ticket.open', sites: at(5) }],
      links: [to('/tickets/$id'), to('/tickets/new', 'New')],
    }),
    page('/tickets/new', {
      name: 'NewTicket',
      definitions: [{ kind: 'mutation', id: 'desk.ticket.raise', sites: at(20) }],
      links: [to('/tickets/$id')],
    }),
    page('/tickets/$id', {
      name: 'TicketView',
      params: ['id'],
      line: 30,
      reads: [reading('Ticket')],
      calls: [
        { key: 'Ticket.escalate', sites: at(31) },
        { key: 'summarize', sites: at(32) },
      ],
      definitions: [
        { kind: 'mutation', id: 'desk.ticket.close', sites: at(33) },
        { kind: 'mutation', id: 'desk.ticket.merge', sites: at(34) },
      ],
      links: [to('/tickets', 'Back')],
      unresolved: [
        { file: 'src/app.tsx', line: 35, reason: 'links to a page the code computes' },
        {
          file: 'src/app.tsx',
          line: 36,
          reason: 'links to `/help`, which names no page read: `/help`',
        },
      ],
    }),
    page('/billing', {
      name: 'Billing',
      reads: [reading(`${PAYMENTS}:class.Invoice`)],
      calls: [{ key: `${PAYMENTS}:class.Invoice.refund`, sites: at(40) }],
    }),
    page('/archive', { name: 'Archive' }),
  ],
}

export const read = (pages: ViewPages, more: Partial<ViewReachRead> = {}): ViewReachRead => ({
  status: 'read',
  scope: 'view',
  sharedWith: [],
  entries: ['src/main.tsx'],
  files: 4,
  calls: pages.pages.flatMap((each) => each.calls),
  definitions: pages.pages.flatMap((each) => each.definitions),
  reads: [],
  ownDefinitions: [],
  gaps: [],
  pages,
  ...more,
})

/** A support desk Domain declaring one View per reach, read with what its sources say of each. */
export function domain(
  reaches: Record<string, ViewReach | undefined>,
  more: { entrypoint?: string; route?: Partial<ViewInfo> } = {},
) {
  const value = bundle(
    {
      Agent: nodeClass('Agent'),
      Ticket: nodeClass('Ticket', {
        methods: {
          escalate: method('escalate'),
          reopen: method('reopen'),
          base: { ...method('base'), abstract: true },
        },
      }),
    },
    more.entrypoint === undefined
      ? {}
      : { schemaRoot: { entrypoint: { origin: DOMAIN, kind: 'view', name: more.entrypoint } } },
  )
  value.ir!.functions = {
    summarize: { name: 'summarize', input: {}, output: { mode: 'value', schema: {} } },
  } as never
  const effect = (kind: string, cls: string, verb: string) => ({
    kind,
    class: cls,
    verb,
    file: 'm.ts',
    line: 2,
  })
  value.overlay.definitions = [
    { kind: 'query', id: 'desk.ticket.open', name: 'openTickets', file: 'q.ts', line: 1 },
    {
      kind: 'mutation',
      id: 'desk.ticket.raise',
      name: 'raiseTicket',
      file: 'm.ts',
      line: 1,
      classes: ['Ticket'],
      effects: [effect('create', 'Ticket', 'createNode')],
    },
    {
      kind: 'mutation',
      id: 'desk.ticket.close',
      name: 'closeTicket',
      file: 'm.ts',
      line: 9,
      classes: ['Ticket'],
      effects: [effect('update', 'Ticket', 'updateNode')],
      gaps: [
        { file: 'm.ts', line: 12, reason: 'writes through a helper the reading cannot follow' },
      ],
    },
  ] as never
  const invoice = classRef(PAYMENTS, 'Invoice')
  importClass(value, invoice, {
    ...nodeClass('Invoice'),
    origin: PAYMENTS,
    ref: invoice,
    methods: { refund: method('refund') },
  })
  value.ir!.views = Object.fromEntries(
    Object.keys(reaches).map((slug) => [slug, { name: slug, description: `The ${slug}.` }]),
  )
  const served: ViewInfo[] = Object.entries(reaches).flatMap(([slug, reach]) =>
    reach === undefined
      ? []
      : [{ slug, kind: 'spa' as const, mount: `/${slug}`, reach, ...more.route }],
  )
  return { bundle: value, anatomy: anatomy(served) }
}

function method(name: string) {
  return {
    name,
    input: {},
    output: { mode: 'value' as const, schema: {} },
    static: false,
    abstract: false,
    executable: true,
    auth: 'authorized' as const,
  }
}
