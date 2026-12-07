import type {
  ViewInfo,
  ViewPage,
  ViewPages,
  ViewReach,
  ViewReachRead,
} from '@shared/contracts/schema'

import { publishedDomainId } from '@shared/contracts/versions'
import { describe, expect, test } from 'bun:test'

import type { Scene } from '../scene/types'

import { bundledElk } from '../canvas/__tests__/bundled-elk'
import { layoutArrangement } from '../canvas/layout'
import { boxModel, estimateText } from '../canvas/metrics'
import { arrange } from '../scene/arrange'
import { anatomy, bundle, edgeClass, nodeClass } from '../schema/__tests__/fixture'
import {
  actionsOf,
  clicksFrom,
  nameWords,
  pageId,
  pagePlace,
  pageReaches,
  pageTitle,
  parsePageId,
  projectViews,
} from './pages'

/**
 * The page map is projected from what the server read of a View's code. The readings below are a
 * clinic's booking application, written by hand: the lens draws whatever pages a reading holds.
 */

const DOMAIN = 'local.example.dev'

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
  sites: [{ file: 'src/app.tsx', line: 2 }],
})

const call = (key: string) => ({ key, sites: [{ file: 'src/app.tsx', line: 3 }] })
const reading = (name: string) => ({ class: name, definitions: [], sites: [] })

/** A layout on every page, a home, a list, a detail, a form, and a page nothing links to. */
const CLINIC: ViewPages = {
  router: 'react-router',
  gaps: [],
  pages: [
    page('', {
      id: 'layout:',
      layout: true,
      name: 'Chrome',
      frames: ['/', '/appointments', '/appointments/:id', '/book', '/legal'],
      links: [to('/appointments', 'Appointments')],
    }),
    page('/', { name: 'Welcome', links: [to('/book', 'Book a visit')] }),
    page('/appointments', {
      name: 'AppointmentsPage',
      reads: [reading('Appointment'), reading('appointment_with')],
      definitions: [{ kind: 'query', id: 'clinic.appointment.upcoming', sites: [] }],
      links: [to('/appointments/:id')],
    }),
    page('/appointments/:id', {
      name: 'AppointmentView',
      params: ['id'],
      reads: [reading('Appointment'), reading('Doctor')],
      calls: [
        call('Appointment.cancel'),
        call('Appointment.reschedule'),
        call('Doctor.sendNote'),
        call('exportRecord'),
      ],
      links: [to('/appointments', 'Back')],
      unresolved: [{ file: 'src/app.tsx', line: 9, reason: 'links to a page the code computes' }],
    }),
    page('/book', {
      reads: [reading('Doctor')],
      calls: [call('Appointment.book')],
      definitions: [{ kind: 'mutation', id: 'clinic.appointment.hold', sites: [] }],
      links: [to('/appointments/:id')],
    }),
    page('/legal', { name: 'Legal' }),
  ],
}

const read = (pages: ViewPages, more: Partial<ViewReachRead> = {}): ViewReachRead => ({
  status: 'read',
  scope: 'view',
  sharedWith: [],
  entries: ['src/main.tsx'],
  files: 4,
  calls: [],
  definitions: [],
  reads: [],
  ownDefinitions: [],
  gaps: [],
  pages,
  ...more,
})

/** A Domain declaring one View per reach, read with what its sources say of each. */
function domain(reaches: Record<string, ViewReach | undefined>, entrypoint?: string) {
  const value = bundle(
    {
      Appointment: nodeClass('Appointment'),
      Doctor: nodeClass('Doctor'),
      appointment_with: edgeClass('appointment_with', []),
    },
    entrypoint === undefined
      ? {}
      : { schemaRoot: { entrypoint: { origin: DOMAIN, kind: 'view', name: entrypoint } } },
  )
  value.ir!.views = Object.fromEntries(
    Object.keys(reaches).map((slug) => [slug, { name: slug, description: `The ${slug}.` }]),
  )
  const served: ViewInfo[] = Object.entries(reaches).flatMap(([slug, reach]) =>
    reach === undefined
      ? []
      : [{ slug, kind: 'spa' as const, mount: `/${slug}`, description: `The ${slug}.`, reach }],
  )
  return { bundle: value, anatomy: anatomy(served) }
}

const project = ({ bundle: value, anatomy: sources }: ReturnType<typeof domain>) =>
  projectViews(value, {}, undefined, sources)

const node = (scene: Scene, id: string) => scene.nodes.find((each) => each.id === id)!
const rows = (scene: Scene, id: string) =>
  node(scene, id).rows?.map((row) => `${row.label}: ${row.detail}`)
const P = (path: string) => pageId('booking', path)

describe('a View whose pages are read', () => {
  const scene = project(domain({ booking: read(CLINIC) }, 'booking'))

  test('is its own card, the door, then a card per page and per layout', () => {
    expect(scene.nodes.map((each) => [each.id, each.kind, each.label, each.sublabel])).toEqual([
      ['view.booking', 'view', 'booking', '/booking'],
      ['page.booking:layout:', 'layout', 'Chrome', 'on every page'],
      [P('/'), 'page', 'Welcome', '/'],
      [P('/appointments'), 'page', 'Appointments', '/appointments'],
      [P('/appointments/:id'), 'page', 'Appointment', '/appointments/:id'],
      // a page its code gives no name is called by its path, said once
      [P('/book'), 'page', '/book', undefined],
      [P('/legal'), 'page', 'Legal', '/legal'],
    ])
    expect(node(scene, 'view.booking').badges?.map((badge) => badge.label)).toEqual([
      'entrypoint',
      'single-page app',
    ])
    expect(node(scene, 'view.booking').note).toBe('The booking.')
    expect(scene.groups).toEqual([])
  })

  test('a page’s rows say the things it reads, what it does to each, and what else it uses', () => {
    // a relationship read is how a thing is reached: the card names the Node Classes
    expect(rows(scene, P('/appointments'))).toEqual(['reads: Appointment'])
    expect(rows(scene, P('/appointments/:id'))).toEqual([
      'reads: Appointment · Doctor',
      'Appointment: cancel · reschedule',
      'Doctor: send note',
      'does: export record',
    ])
    expect(rows(scene, P('/book'))).toEqual([
      'reads: Doctor',
      'Appointment: book',
      'mutations: hold',
    ])
    expect(node(scene, P('/legal')).rows).toBeUndefined()
    // its rows are what a card is read for: they show before the reader is near
    const [box] = arrange(scene, { collapsed: new Set() }).boxes.filter(
      (each) => each.id === P('/book'),
    )
    expect(boxModel(box!, 'compact', estimateText).rows.map((row) => row.label)).toEqual([
      'reads',
      'Appointment',
      'mutations',
    ])
  })

  test('the columns read by clicks from the page the View opens on', () => {
    expect(scene.lines).toBe('ribbons')
    expect(scene.bands).toEqual([
      { column: 0, label: 'View' },
      { column: 1, label: 'Opens on' },
      { column: 2, label: 'One click away' },
      { column: 3, label: 'Two clicks away' },
      { column: 4, label: 'No link read leads here' },
    ])
    expect(Object.fromEntries(scene.nodes.map((each) => [each.id, each.column]))).toEqual({
      'view.booking': 0,
      'page.booking:layout:': 0,
      [P('/')]: 1,
      // the layout's link counts from every page it frames
      [P('/appointments')]: 2,
      [P('/book')]: 2,
      [P('/appointments/:id')]: 3,
      [P('/legal')]: 4,
    })
  })

  test('a link is an arrow that says its words and opens the page it leads to', () => {
    const drawn = (id: string) => scene.links.find((each) => each.id === id)!
    expect(drawn('opens.view.booking')).toMatchObject({
      label: 'opens on',
      opens: P('/'),
      from: { nodes: ['view.booking'] },
      to: { nodes: [P('/')] },
      directed: true,
    })
    expect(drawn(`goes.${P('/')}→/book`)).toMatchObject({
      label: 'Book a visit',
      name: 'Welcome → /book',
      opens: P('/book'),
    })
    // a link the code puts no words on is drawn unnamed
    expect(drawn(`goes.${P('/book')}→/appointments/:id`).label).toBe('')
    // a layout's links are the ways in from every page: faint until lit
    expect(drawn('goes.page.booking:layout:→/appointments')).toMatchObject({
      label: 'Appointments',
      ambient: true,
    })
    expect(scene.trunkLabel).toBe('labels')
  })

  test('a link the reading could not follow is said on its page’s card', () => {
    expect(node(scene, P('/appointments/:id')).badges).toEqual([
      expect.objectContaining({ label: '1 link not shown', tone: 'warning' }),
    ])
    expect(node(scene, P('/book')).badges).toEqual([])
  })

  test('is laid out in its columns, every card clear of the others', async () => {
    const arrangement = arrange(scene, { collapsed: new Set() })
    const placement = await layoutArrangement(arrangement, 'compact', estimateText, bundledElk())
    const boxes = [...placement.boxes]
    const left = (id: string) => placement.boxes.get(id)!.x
    expect(left('view.booking')).toBeLessThan(left(P('/')))
    expect(left(P('/'))).toBeLessThan(left(P('/book')))
    expect(left(P('/book'))).toBe(left(P('/appointments')))
    expect(left(P('/appointments/:id'))).toBeLessThan(left(P('/legal')))
    for (const [index, [a, one]] of boxes.entries())
      for (const [b, other] of boxes.slice(index + 1))
        expect({
          pair: [a, b],
          overlap:
            one.x < other.x + other.width &&
            other.x < one.x + one.width &&
            one.y < other.y + other.height &&
            other.y < one.y + one.height,
        }).toEqual({ pair: [a, b], overlap: false })
  })
})

describe('a View read as one page', () => {
  const whole: ViewPages = {
    router: 'none',
    gaps: [],
    pages: [page('/', { reads: [reading('Doctor')], calls: [call('Appointment.book')] })],
  }
  const scene = project(domain({ kiosk: read(whole) }))

  test('is its own card, which says so and holds what a page’s would', () => {
    expect(scene.nodes).toHaveLength(1)
    const [card] = scene.nodes
    expect(card).toMatchObject({ id: 'view.kiosk', kind: 'view', label: 'kiosk', rowsAlways: true })
    expect(card!.badges?.map((badge) => badge.label)).toEqual(['single-page app', 'one page'])
    expect(rows(scene, 'view.kiosk')).toEqual(['reads: Doctor', 'Appointment: book'])
    // no page, no column, no arrow
    expect(scene.links).toEqual([])
    expect(scene.bands).toBeUndefined()
    expect(card!.column).toBeUndefined()
  })
})

describe('Views the reading has no pages of', () => {
  test('a View with no code, or whose code is not read, is its card, which says why', () => {
    const scene = project(
      domain({
        ghost: { status: 'none', reason: 'No code serves it.' },
        broken: { status: 'unread', reason: 'Its entry module could not be found.' },
      }),
    )
    expect(scene.nodes.map((each) => [each.id, each.badges?.map((badge) => badge.label)])).toEqual([
      ['view.ghost', ['single-page app', 'no code found']],
      ['view.broken', ['single-page app', 'code not shown']],
    ])
    expect(node(scene, 'view.broken').badges?.at(-1)?.title).toBe(
      'Its entry module could not be found.',
    )
  })

  test('a Publication’s View says whether its release serves it, and where; nothing unread', () => {
    const value = domain({ booking: undefined, waitlist: undefined })
    value.bundle.domainId = publishedDomainId(DOMAIN, '1.2.0')
    expect(project(value).nodes.map((each) => each.badges ?? [])).toEqual([[], []])

    value.bundle.release = {
      implemented: [],
      views: [{ name: 'booking', href: 'https://clinic.deployments.test/ui/booking' }],
      scopes: [],
    }
    const scene = project(value)
    expect(node(scene, 'view.booking').badges).toEqual([
      {
        label: 'served',
        tone: 'success',
        dot: true,
        title: 'https://clinic.deployments.test/ui/booking',
      },
    ])
    expect(node(scene, 'view.waitlist').badges?.map((badge) => badge.label)).toEqual([
      'declared only',
    ])
  })

  test('a Live Domain’s View says what the release the instance recorded serves', () => {
    const value = domain({ booking: undefined })
    value.bundle.installed = { instance: 'demo', origin: DOMAIN }
    expect(project(value).nodes[0]!.badges).toEqual([
      {
        label: 'pages unknown',
        tone: 'muted',
        outline: true,
        title: 'This deployment doesn’t publish its Views’ code.',
      },
    ])
    value.bundle.release = { implemented: [], views: [], scopes: [] }
    expect(project(value).nodes[0]!.badges?.map((badge) => badge.label)).toEqual(['declared only'])
  })

  test('a Domain with no View says so, a Publication in its own words', () => {
    expect(project(domain({})).empty).toBe(
      'This Domain declares no View: nothing here is shown to people.',
    )
    const published = domain({})
    published.bundle.domainId = publishedDomainId(DOMAIN, '1.2.0')
    expect(project(published).empty).toBe('The published Schema declares no View.')
    const installed = domain({})
    installed.bundle.installed = { instance: 'demo', origin: DOMAIN }
    expect(project(installed).empty).toBe('The installed Schema declares no View.')
  })
})

describe('several Views', () => {
  const kiosk: ViewPages = {
    router: 'tanstack-file',
    gaps: [
      { file: 'src/routes.tsx', line: 4, reason: 'declares a route whose path the code computes' },
    ],
    pages: [page('/', { name: 'CheckIn', links: [to('/done')] }), page('/done', { name: 'Done' })],
  }
  const scene = project(domain({ booking: read(CLINIC), kiosk: read(kiosk) }))

  test('are framed apart, each with its own door and its own pages', () => {
    expect(scene.groups.map((group) => [group.id, group.label])).toEqual([
      ['views.booking', 'booking'],
      ['views.kiosk', 'kiosk'],
    ])
    expect(node(scene, 'view.kiosk')).toMatchObject({ group: 'views.kiosk', column: 0 })
    expect(node(scene, pageId('kiosk', '/'))).toMatchObject({
      group: 'views.kiosk',
      label: 'Check in',
      column: 1,
    })
    expect(node(scene, P('/'))).toMatchObject({ group: 'views.booking', column: 1 })
    // two Views may each have a page at one path: their cards stay two
    expect(new Set(scene.nodes.map((each) => each.id)).size).toBe(scene.nodes.length)
    expect(scene.bands?.[0]).toEqual({ column: 0, label: 'Views' })
  })

  test('a route the reading could not name is counted, per View', () => {
    expect(scene.folded).toEqual([
      { label: 'Routes of kiosk not shown', count: 1, reason: 'Its path is computed in code.' },
    ])
  })

  test('are laid out without a card over another', async () => {
    const arrangement = arrange(scene, { collapsed: new Set() })
    const placement = await layoutArrangement(arrangement, 'compact', estimateText, bundledElk())
    expect(placement.boxes.size).toBe(scene.nodes.length)
    const boxes = [...placement.boxes.values()]
    for (const [index, one] of boxes.entries())
      for (const other of boxes.slice(index + 1))
        expect(
          one.x < other.x + other.width &&
            other.x < one.x + one.width &&
            one.y < other.y + other.height &&
            other.y < one.y + one.height,
        ).toBe(false)
  })
})

describe('the Scene’s key', () => {
  test('changes with what a card says and with where a link leads, and only then', () => {
    const before = project(domain({ booking: read(CLINIC) }))
    expect(project(domain({ booking: read(CLINIC) })).key).toBe(before.key)
    const renamed: ViewPages = {
      ...CLINIC,
      pages: CLINIC.pages.map((each) =>
        each.path === '/legal' ? { ...each, name: 'Terms' } : each,
      ),
    }
    expect(project(domain({ booking: read(renamed) })).key).not.toBe(before.key)
    const relinked: ViewPages = {
      ...CLINIC,
      pages: CLINIC.pages.map((each) =>
        each.path === '/legal' ? { ...each, links: [to('/', 'Home')] } : each,
      ),
    }
    expect(project(domain({ booking: read(relinked) })).key).not.toBe(before.key)
  })
})

describe('how a page is named and counted', () => {
  test('a component’s name reads in words, without the role it ends in', () => {
    expect(nameWords('NewIssue')).toBe('New issue')
    expect(nameWords('ProjectsView')).toBe('Projects')
    expect(nameWords('InvoicesRoute')).toBe('Invoices')
    expect(nameWords('PostsIndexComponent')).toBe('Posts index')
    expect(nameWords('HTTPLogPage')).toBe('HTTP log')
    expect(nameWords('check-in')).toBe('Check in')
    // a name that is only a role stays
    expect(nameWords('Page')).toBe('Page')
  })

  test('a page is called by its component, else by its path; a layout says what it frames', () => {
    expect(pageTitle({ path: '/book' })).toBe('/book')
    expect(pagePlace({ path: '/book' }, 5)).toBeUndefined()
    expect(pageTitle({ path: '/legal', name: 'Legal' })).toBe('Legal')
    expect(pagePlace({ path: '/legal', name: 'Legal' }, 5)).toBe('/legal')
    expect(pageTitle({ path: '', layout: true })).toBe('Layout')
    expect(pagePlace({ path: '', layout: true, frames: ['/', '/a', '/b', '/c', '/d'] }, 5)).toBe(
      'on every page',
    )
    expect(pagePlace({ path: '/', layout: true, frames: ['/a', '/b'] }, 5)).toBe('on 2 pages')
    expect(pagePlace({ path: '/', layout: true, frames: ['/a'] }, 5)).toBe('on 1 page')
  })

  test('a page’s id names its View and the page, whatever its path holds', () => {
    expect(parsePageId(pageId('booking', '/appointments/:id'))).toEqual({
      slug: 'booking',
      page: '/appointments/:id',
    })
    expect(parsePageId('page.booking:layout:/_staff')).toEqual({
      slug: 'booking',
      page: 'layout:/_staff',
    })
    expect(parsePageId('view.booking')).toBeUndefined()
  })

  test('what a page does is told by Class, the most first, the Domain’s functions last', () => {
    expect(
      actionsOf({
        calls: [
          call('exportRecord'),
          call('Doctor.sendNote'),
          call('Appointment.cancel'),
          call('Appointment.book'),
        ],
      }).map((each) => [each.owner, each.calls.map((one) => one.name)]),
    ).toEqual([
      ['Appointment', ['cancel', 'book']],
      ['Doctor', ['sendNote']],
      [undefined, ['exportRecord']],
    ])
  })

  test('clicks count through a layout’s links, and stop where no link leads', () => {
    expect([...clicksFrom(CLINIC, '/')]).toEqual([
      ['/', 0],
      ['/book', 1],
      ['/appointments', 1],
      ['/appointments/:id', 2],
    ])
  })

  test('a page reaches a function, a Class or a definition its own code names', () => {
    const detail = CLINIC.pages.find((each) => each.path === '/appointments/:id')!
    expect(pageReaches(detail, { kind: 'function', key: 'Appointment.cancel' }, DOMAIN)).toBe(true)
    expect(pageReaches(detail, { kind: 'function', key: 'Appointment.book' }, DOMAIN)).toBe(false)
    expect(pageReaches(detail, { kind: 'class', origin: DOMAIN, name: 'Doctor' }, DOMAIN)).toBe(
      true,
    )
    const list = CLINIC.pages.find((each) => each.path === '/appointments')!
    expect(
      pageReaches(
        list,
        { kind: 'definition', definition: 'query', id: 'clinic.appointment.upcoming' },
        DOMAIN,
      ),
    ).toBe(true)
  })
})
