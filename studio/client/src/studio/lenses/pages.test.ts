import type { ViewPage, ViewPages } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import {
  awayId,
  goesId,
  nameWords,
  pageId,
  pagePlace,
  pageReaches,
  pageTitle,
  parseGoesId,
  parsePageId,
  parseSectionId,
  sectionId,
} from './pages'

/** A clinic's booking application, its pages written by hand as the server reads them. */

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

const call = (key: string) => ({ key, sites: [{ file: 'src/app.tsx', line: 3 }] })
const reading = (name: string) => ({ class: name, definitions: [], sites: [] })

/** A list of appointments and one appointment, as the server reads their code. */
const CLINIC: ViewPages = {
  router: 'react-router',
  gaps: [],
  pages: [
    page('/appointments', {
      name: 'AppointmentsPage',
      reads: [reading('Appointment'), reading('appointment_with')],
      definitions: [{ kind: 'query', id: 'clinic.appointment.upcoming', sites: [] }],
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
    }),
  ],
}

describe('how a page is named and what it reaches', () => {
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

  test('a section, a link and the links no reading follows each name their ends, whatever paths hold', () => {
    expect(parseSectionId(sectionId('booking', 'layout:/_staff'))).toEqual({
      slug: 'booking',
      section: 'layout:/_staff',
    })
    expect(parseSectionId(pageId('booking', '/'))).toBeUndefined()
    const from = pageId('booking', 'layout:/_staff')
    const to = pageId('booking', '/appointments/$id')
    expect(parseGoesId(goesId(from, to))).toEqual({ from, to })
    // the links one screen writes that the reading cannot follow lead from it, to themselves
    expect(parseGoesId(awayId(to))).toEqual({ from: to, to: awayId(to) })
    expect(parseGoesId(goesId(to, awayId(to)))).toEqual({ from: to, to: awayId(to) })
    expect(parseGoesId('away.view.booking')).toBeUndefined()
    expect(parseGoesId(from)).toBeUndefined()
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
