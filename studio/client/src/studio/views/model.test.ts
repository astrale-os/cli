import type {
  ViewInfo,
  ViewPage,
  ViewPages,
  ViewReach,
  ViewReachRead,
} from '@shared/contracts/schema'

import { publishedDomainId } from '@shared/contracts/versions'
import { describe, expect, test } from 'bun:test'

import { anatomy, bundle, classRef, importClass, nodeClass } from '../schema/__tests__/fixture'
import { byDomain, viewsModelOf } from './model'

/**
 * The Views page reads what the server read of each View's code. The readings below are a support
 * desk, written by hand: one layout on every page, a home, a ticket list and a ticket, and a page
 * that bills through another Domain.
 */

const DOMAIN = 'local.example.dev'
const PAYMENTS = 'payments.example.dev'
const at = (line: number) => [{ file: 'src/app.tsx', line }]

const page = (path: string, more: Partial<ViewPage> = {}): ViewPage => ({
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
const to = (path: string, label?: string) => ({
  to: path,
  ...(label === undefined ? {} : { label }),
  sites: at(2),
})
const reading = (name: string) => ({ class: name, definitions: [], sites: at(4) })

const DESK: ViewPages = {
  router: 'tanstack-file',
  gaps: [],
  pages: [
    page('', {
      id: 'layout:',
      layout: true,
      name: 'Frame',
      frames: ['/', '/tickets', '/tickets/$id', '/billing'],
      links: [to('/tickets', 'Tickets')],
      reads: [reading('Agent')],
    }),
    page('/', { links: [to('/billing', 'Billing')] }),
    page('/tickets', {
      name: 'TicketsPage',
      reads: [reading('Ticket')],
      definitions: [{ kind: 'query', id: 'desk.ticket.open', sites: at(5) }],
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
      definitions: [{ kind: 'mutation', id: 'desk.ticket.close', sites: at(33) }],
      links: [to('/tickets', 'Back')],
      unresolved: [{ file: 'src/app.tsx', line: 35, reason: 'links to a page the code computes' }],
    }),
    page('/billing', {
      name: 'Billing',
      reads: [reading(`${PAYMENTS}:class.Invoice`)],
      calls: [{ key: `${PAYMENTS}:class.Invoice.refund`, sites: at(40) }],
    }),
    page('/archive', { name: 'Archive' }),
  ],
}

const read = (pages: ViewPages, more: Partial<ViewReachRead> = {}): ViewReachRead => ({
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
function domain(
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
  value.overlay.definitions = [
    { kind: 'query', id: 'desk.ticket.open', name: 'openTickets', file: 'q.ts', line: 1 },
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

const model = (input: ReturnType<typeof domain>) => viewsModelOf(input.bundle, input.anatomy)

describe('a View whose router is read', () => {
  const desk = model(domain({ desk: read(DESK) }, { entrypoint: 'desk' })).views[0]!

  test('its screens start where it opens, then go by clicks, then the pages no link leads to', () => {
    expect(desk.read).toBe('router')
    expect(desk.screens.map((each) => [each.name, each.path, each.start])).toEqual([
      ['Home', '/', true],
      ['Billing', '/billing', false],
      ['Tickets', '/tickets', false],
      ['Ticket', '/tickets/$id', false],
      ['Archive', '/archive', false],
    ])
  })

  test('a screen uses what its code and its layouts reach, the Domain’s own first', () => {
    const ticket = desk.screens.find((each) => each.path === '/tickets/$id')!
    expect(ticket.uses.map((use) => [use.kind, use.owner, use.name, use.target?.id])).toEqual([
      ['read', undefined, 'Agent', 'class.Agent'],
      ['read', undefined, 'Ticket', 'class.Ticket'],
      ['call', undefined, 'Summarize', 'function.summarize'],
      ['call', 'Ticket', 'escalate', 'function.Ticket.escalate'],
      // a Mutation the overlay does not read is named by its id, and opens nothing
      ['mutation', undefined, 'desk · ticket · close', undefined],
    ])
    const tickets = desk.screens.find((each) => each.path === '/tickets')!
    expect(tickets.uses.find((use) => use.kind === 'query')).toMatchObject({
      name: 'desk · ticket · open',
      target: { lens: 'behavior', id: 'query.desk.ticket.open' },
    })
  })

  test('what another Domain declares is that Domain’s, apart, and opens on its own lens', () => {
    const billing = desk.screens.find((each) => each.path === '/billing')!
    expect(byDomain(billing.uses).map((group) => [group.domain?.name, group.uses.length])).toEqual([
      [undefined, 1],
      ['Payments', 2],
    ])
    expect(billing.uses.slice(1)).toMatchObject([
      {
        kind: 'read',
        name: 'Invoice',
        domain: { origin: PAYMENTS },
        target: { lens: 'structure', id: `class.${PAYMENTS}:class.Invoice` },
      },
      {
        kind: 'call',
        owner: 'Invoice',
        name: 'refund',
        domain: { origin: PAYMENTS },
        target: { lens: 'behavior', id: `function.${PAYMENTS}:class.Invoice.refund` },
      },
    ])
  })

  test('a card names the other Domains that set its screen apart, not those every screen uses', () => {
    expect(desk.screens.map((each) => [each.path, each.reaches])).toEqual([
      ['/', []],
      ['/billing', ['Payments']],
      ['/tickets', []],
      ['/tickets/$id', []],
      ['/archive', []],
    ])
    // a layout framing every screen makes its Domain the View's
    const framed: ViewPages = {
      ...DESK,
      pages: DESK.pages.map((each) =>
        each.layout
          ? {
              ...each,
              frames: [...each.frames!, '/archive'],
              reads: [reading(`${PAYMENTS}:class.Invoice`)],
            }
          : each,
      ),
    }
    const all = model(domain({ desk: read(framed) })).views[0]!
    expect(all.screens.every((each) => each.reaches.length === 0)).toBe(true)
    expect(all.screens[0]!.uses.map((use) => use.domain?.name)).toContain('Payments')
  })

  test('what Studio cannot tell is said once, with how many places say it', () => {
    const twice: ViewPages = {
      ...DESK,
      pages: DESK.pages.map((each) =>
        each.path === '/tickets/$id'
          ? {
              ...each,
              unresolved: [
                ...each.unresolved,
                { file: 'src/app.tsx', line: 37, reason: 'links to a page the code computes' },
              ],
            }
          : each,
      ),
    }
    const value = model(domain({ desk: read(twice) })).views[0]!
    expect(value.untold.map((each) => [each.label, each.site, each.places])).toEqual([
      ['Ticket · link target unknown', { file: 'src/app.tsx', line: 35 }, 2],
    ])
    // on its screen, it is the screen's: no name before it
    const ticket = value.screens.find((each) => each.path === '/tickets/$id')!
    expect(ticket.unknowns.map((each) => [each.label, each.places])).toEqual([
      ['Link target unknown', 2],
    ])
  })

  test('a screen says where its links lead and which screens lead to it', () => {
    const tickets = desk.screens.find((each) => each.path === '/tickets')!
    // its own link, and the layout's links but the one to itself
    expect(tickets.goesTo).toEqual([{ id: '/tickets/$id' }])
    expect(tickets.from).toEqual(['/tickets/$id'])
    const home = desk.screens[0]!
    expect(home.goesTo).toEqual([
      { id: '/billing', label: 'Billing' },
      { id: '/tickets', label: 'Tickets' },
    ])
    // a link the reading could not follow is said with the screen that writes it, once
    expect(desk.untold).toMatchObject([{ label: 'Ticket · link target unknown' }])
    expect(desk.untold[0]).not.toHaveProperty('places')
    expect(
      desk.screens.filter((each) => each.unknowns.length > 0).map((each) => each.name),
    ).toEqual(['Ticket'])
  })

  test('the Domain’s callables no screen calls are said once every View is read in full', () => {
    const value = model(domain({ desk: read(DESK) }))
    // an abstract Method runs nothing to call
    expect(value.uncalled?.map((each) => each.key)).toEqual(['Ticket.reopen'])
    const gapped = model(
      domain({
        desk: read(DESK, { gaps: [{ file: 'src/app.tsx', line: 9, reason: 'names a callable' }] }),
      }),
    )
    expect(gapped.uncalled).toBeUndefined()
  })
})

describe('what needs attention, and what Studio cannot tell', () => {
  test('a call no Schema declares is to fix; any other gap is unknown, in a few words', () => {
    const [desk] = model(
      domain({
        desk: read(DESK, {
          gaps: [
            {
              file: 'src/app.tsx',
              line: 12,
              reason: 'names `Ticket.merge`, which the Domain’s Schema does not declare: `x`',
              undeclared: 'Ticket.merge',
            },
            {
              file: 'src/app.tsx',
              line: 14,
              reason: 'names a callable through a key the reading cannot tell: `x[key]`',
            },
          ],
        }),
      }),
    ).views
    expect(desk!.attention).toEqual([
      {
        tone: 'error',
        label: 'Ticket · merge · not declared',
        hint: 'No Schema declares it, so the call fails.',
        site: { file: 'src/app.tsx', line: 12 },
      },
    ])
    expect(desk!.untold[0]).toEqual({
      label: 'Call · unknown',
      hint: 'What it calls is named in code Studio doesn’t follow.',
      site: { file: 'src/app.tsx', line: 14 },
    })
    expect(desk!.untold.map((each) => each.label)).not.toContain('Ticket · merge · not declared')
  })

  test('each gap the reading words is said by what it leaves unknown; another keeps its words', () => {
    const gap = (line: number, reason: string) => ({ file: 'src/app.tsx', line, reason })
    const [desk] = model(
      domain({
        desk: read(DESK, {
          gaps: [
            gap(1, 'calls `useQuery` with a target the reading cannot tell: `identityNames`'),
            gap(2, 'hands `useMutation` a target the reading cannot tell: `save`'),
            gap(3, 'reads through `useObject` a Class the reading cannot tell: `kind`'),
            gap(4, 'uses `useKernel`, whose calls the reading does not interpret'),
            gap(
              5,
              'names a callable of the dependency `aiGateway`, which the reading does not attribute: `x`',
            ),
            gap(6, 'imports `#ui/x`, which no package `imports` map resolves'),
            gap(7, 'something the reading says one day'),
            // what the behavior data cannot tell of its code
            gap(8, 'calls something the reading cannot tell, or loads code it cannot read'),
            gap(9, 'reads its Class handles by a computed name'),
            gap(10, 'hands a value on where the reading cannot follow'),
          ],
        }),
      }),
    ).views
    expect(desk!.untold.map((each) => [each.label, each.hint])).toEqual([
      ['Query · unknown', 'Which query it runs is decided in code Studio doesn’t follow.'],
      ['Mutation · unknown', 'Which mutation it runs is decided in code Studio doesn’t follow.'],
      ['Read · unknown', 'Which Class it shows is decided in code.'],
      ['Kernel calls · unknown', 'It talks to the Kernel directly, which Studio doesn’t read.'],
      ['Call · unknown', 'It calls another Domain in a way Studio doesn’t follow.'],
      ['Code · unknown', 'Part of its code is out of Studio’s reach.'],
      ['Code · unknown', 'Something the reading says one day.'],
      ['Calls · unknown', 'It calls something, or loads code, Studio can’t read.'],
      ['Call · unknown', 'What it calls is named in code Studio doesn’t follow.'],
      ['Calls · unknown', 'It hands what it calls to code Studio doesn’t follow.'],
      ['Ticket · link target unknown', 'Where the link leads is computed in code.'],
    ])
  })

  test('a View with no route read is one screen with all its code reaches; a plain page reads alone', () => {
    const one: ViewPages = { router: 'none', gaps: [], pages: [page('/', { calls: [] })] }
    const [wall] = model(
      domain(
        {
          wall: read(one, {
            reads: [reading('Ticket')],
            calls: [{ key: 'summarize', sites: at(3) }],
          }),
        },
        { route: { handshake: 'none' } },
      ),
    ).views
    expect(wall!.read).toBe('one')
    // its route says nothing of it: the Schema's words do
    expect(wall!.view.description).toBe('The wall.')
    expect(wall!.screens.map((each) => [each.name, each.uses.map((use) => use.name)])).toEqual([
      ['Wall', ['Ticket', 'Summarize']],
    ])
    expect(wall!.untold.map((each) => [each.label, each.hint])).toEqual([
      [
        'Reads · unknown',
        'Its route gives it no Kernel and no identity, so it fetches what it shows itself.',
      ],
      ['Screens · unknown', 'Its code declares no route Studio reads, so it shows as one screen.'],
    ])
  })

  test('a View no code serves shows no screen, and says why; one whose code is unread says so', () => {
    const [ghost, broken] = model(
      domain({
        ghost: { status: 'none', reason: 'No code serves it.' },
        broken: {
          status: 'unread',
          reason: 'Its entry module could not be found.',
          file: 'index.html',
          line: 3,
        },
      }),
    ).views
    expect([ghost!.read, ghost!.why, ghost!.untold]).toEqual(['none', 'No code serves it.', []])
    expect(broken!.untold).toEqual([
      {
        label: 'Uses · unknown',
        hint: 'Its entry module could not be found.',
        site: { file: 'index.html', line: 3 },
      },
    ])
  })
})

describe('a Schema without code', () => {
  test('a Publication’s Views say what is not published; its release says where each is served', () => {
    const value = domain({ desk: undefined, wall: undefined })
    value.bundle.domainId = publishedDomainId(DOMAIN, '1.2.0')
    value.bundle.release = {
      implemented: [],
      views: [{ name: 'desk', href: 'https://desk.deployments.test/ui/desk' }],
      roles: [],
      scopes: [],
    }
    const [desk, wall] = model(value).views
    expect([desk!.read, desk!.why, desk!.view.served]).toEqual([
      'none',
      'A Publication doesn’t publish its Views’ code.',
      'https://desk.deployments.test/ui/desk',
    ])
    expect(wall!.view.served).toBe(false)
    expect(model(value).uncalled).toBeUndefined()
  })

  test('a Live Domain’s Views say its deployment does not publish their code', () => {
    const value = domain({ desk: undefined })
    value.bundle.installed = { instance: 'demo', origin: DOMAIN }
    expect(model(value).views[0]!.untold).toEqual([
      { label: 'Uses · unknown', hint: 'This deployment doesn’t publish its Views’ code.' },
    ])
  })
})
