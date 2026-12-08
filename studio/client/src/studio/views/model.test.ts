import type { ViewPages } from '@shared/contracts/schema'

import { publishedDomainId } from '@shared/contracts/versions'
import { describe, expect, test } from 'bun:test'

import { at, DESK, DOMAIN, domain, page, PAYMENTS, read, reading } from './__tests__/desk'
import { byDomain, intentsOf, viewsModelOf } from './model'

const model = (input: ReturnType<typeof domain>) => viewsModelOf(input.bundle, input.anatomy)

describe('a View whose router is read', () => {
  const desk = model(domain({ desk: read(DESK) }, { entrypoint: 'desk' })).views[0]!
  const screen = (path: string) => desk.screens.find((each) => each.path === path)!

  test('its frames come first, then the screen it opens on, then by clicks, then the rest', () => {
    expect(desk.read).toBe('router')
    expect(desk.screens.map((each) => [each.name, each.path, each.frame, each.start])).toEqual([
      ['Frame', undefined, true, false],
      ['Home', '/', false, true],
      ['Billing', '/billing', false, false],
      ['Tickets', '/tickets', false, false],
      ['Ticket', '/tickets/$id', false, false],
      ['New ticket', '/tickets/new', false, false],
      ['Archive', '/archive', false, false],
    ])
  })

  test('a screen uses what its own code reaches, the Domain’s first, shown then changed then called', () => {
    expect(
      screen('/tickets/$id').uses.map((use) => [use.kind, use.owner, use.name, use.target?.id]),
    ).toEqual([
      ['read', undefined, 'Ticket', 'class.Ticket'],
      ['mutation', undefined, 'desk · ticket · close', 'mutation.desk.ticket.close'],
      // a Mutation the overlay does not read is named by its id, and opens nothing
      ['mutation', undefined, 'desk · ticket · merge', undefined],
      ['call', undefined, 'Summarize', 'function.summarize'],
      ['call', 'Ticket', 'escalate', 'function.Ticket.escalate'],
    ])
    // what the frame round it reads is the frame's, never repeated on each screen
    expect(desk.screens[0]!.uses.map((use) => use.name)).toEqual(['Agent'])
    expect(screen('/tickets').uses.find((use) => use.kind === 'query')).toMatchObject({
      name: 'desk · ticket · open',
      target: { lens: 'behavior', id: 'query.desk.ticket.open' },
    })
  })

  test('a Mutation says what its build changes, and what the reading cannot tell of it', () => {
    const [close, merge] = screen('/tickets/$id').uses.filter((use) => use.kind === 'mutation')
    expect([close!.changes, close!.untold]).toEqual([
      [{ verb: 'update', names: ['Ticket'] }],
      'Writes through a helper the reading cannot follow.',
    ])
    expect([merge!.changes, merge!.untold]).toEqual([
      [],
      'Studio has no reading of this mutation’s build.',
    ])
    expect(screen('/tickets/new').uses[0]!.changes).toEqual([{ verb: 'create', names: ['Ticket'] }])
  })

  test('what a screen is for, by verb: what it shows, what it changes, what it calls', () => {
    expect(intentsOf(screen('/tickets/$id').uses)).toEqual([
      { verb: 'show', names: ['Ticket'] },
      { verb: 'update', names: ['Ticket'] },
      { verb: 'call', names: ['Summarize', 'Ticket · escalate'] },
    ])
    expect(intentsOf(screen('/tickets/new').uses)).toEqual([{ verb: 'create', names: ['Ticket'] }])
    // a Query shows what it is read through: its Class is the read, not the Query
    expect(intentsOf(screen('/tickets').uses)).toEqual([{ verb: 'show', names: ['Ticket'] }])
    expect(intentsOf(screen('/archive').uses)).toEqual([])
  })

  test('what another Domain declares is that Domain’s, apart, and opens on its own lens', () => {
    const billing = screen('/billing')
    expect(byDomain(billing.uses).map((group) => [group.domain?.name, group.uses.length])).toEqual([
      ['Payments', 2],
    ])
    expect(billing.uses).toMatchObject([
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
    expect(
      desk.screens
        .filter((each) => each.reaches.length > 0)
        .map((each) => [each.path, each.reaches]),
    ).toEqual([['/billing', ['Payments']]])
    const everywhere: ViewPages = {
      ...DESK,
      pages: DESK.pages.map((each) =>
        each.layout
          ? each
          : { ...each, reads: [...each.reads, reading(`${PAYMENTS}:class.Invoice`)] },
      ),
    }
    const all = model(domain({ desk: read(everywhere) })).views[0]!
    expect(all.screens.every((each) => each.reaches.length === 0)).toBe(true)
  })

  test('a link leads to a screen once, with each of its words; a link to itself is none', () => {
    expect(screen('/').links.map((link) => [link.to, link.labels, link.sites.length])).toEqual([
      ['/billing', ['Billing'], 1],
      ['/tickets', ['Tickets', 'Open tickets'], 2],
    ])
    expect(screen('/tickets').links.map((link) => [link.to, link.labels])).toEqual([
      ['/tickets/$id', []],
      ['/tickets/new', ['New']],
    ])
    // the frame's links are its own: they leave every screen it wraps
    expect(desk.screens[0]!.links.map((link) => link.to)).toEqual(['/tickets', '/'])
    expect(screen('/tickets').from).toEqual(['layout:', '/', '/tickets/$id'])
  })

  test('a link the reading cannot follow stays with its screen, said by why', () => {
    expect(screen('/tickets/$id').unknowns).toEqual([
      {
        label: 'Link target unknown',
        hint: 'Where the link leads is computed in code.',
        site: { file: 'src/app.tsx', line: 35 },
      },
      {
        label: 'Link target unknown',
        hint: 'The link leads to /help, which is none of the screens Studio read.',
        site: { file: 'src/app.tsx', line: 36 },
      },
    ])
    expect(desk.untold).toEqual([])
  })
})

describe('the sections a View’s routes nest into', () => {
  test('screens whose paths share their first part are one, named by the screen at it', () => {
    const desk = model(domain({ desk: read(DESK) })).views[0]!
    expect(desk.sections).toEqual([
      {
        id: '/tickets',
        name: 'Tickets',
        path: '/tickets',
        screens: ['/tickets', '/tickets/$id', '/tickets/new'],
      },
    ])
    expect(desk.screens.map((each) => [each.id, each.section])).toEqual([
      ['layout:', undefined],
      ['/', undefined],
      ['/billing', undefined],
      ['/tickets', '/tickets'],
      ['/tickets/$id', '/tickets'],
      ['/tickets/new', '/tickets'],
      ['/archive', undefined],
    ])
  })

  test('a frame round some screens holds them, its own first; what holds every screen is none', () => {
    const billing: ViewPages = {
      ...DESK,
      pages: [
        ...DESK.pages.map((each) =>
          each.layout ? { ...each, frames: [...each.frames!, '/billing/refunds'] } : each,
        ),
        page('', { id: 'layout:billing', layout: true, frames: ['/billing', '/billing/refunds'] }),
        page('/billing/refunds', { name: 'Refunds' }),
      ],
    }
    const desk = model(domain({ desk: read(billing) })).views[0]!
    expect(desk.sections.map((each) => [each.id, each.name, each.path, each.screens])).toEqual([
      ['layout:billing', 'Billing', '/billing', ['layout:billing', '/billing', '/billing/refunds']],
      ['/tickets', 'Tickets', '/tickets', ['/tickets', '/tickets/$id', '/tickets/new']],
    ])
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
  })

  test('a Live Domain’s Views say its deployment does not publish their code', () => {
    const value = domain({ desk: undefined })
    value.bundle.installed = { instance: 'demo' }
    expect(model(value).views[0]!.untold).toEqual([
      { label: 'Uses · unknown', hint: 'This deployment doesn’t publish its Views’ code.' },
    ])
  })
})
