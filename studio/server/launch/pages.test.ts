import { expect, test } from 'bun:test'

import type { StudioShown } from '../../shared/contracts/launch'

import { pageReports } from './pages'

const BUILD: StudioShown = { mode: 'build' }
const LIVE: StudioShown = { mode: 'live', instance: 'staging', behind: [] }

test('the Studio shows what the page that spoke last says, of those open, told once per change', () => {
  const told: Array<StudioShown | null> = []
  const pages = pageReports((shown) => told.push(shown))
  const closeA = pages.opened('page-aaaa')
  pages.shown('page-aaaa', BUILD)
  pages.shown('page-aaaa', BUILD)
  // a page that speaks before its stream opens is heard once it opens
  pages.shown('page-bbbb', LIVE)
  expect(told).toEqual([BUILD])
  const closeB = pages.opened('page-bbbb')
  expect(told).toEqual([BUILD, LIVE])
  // the first page comes back to the front
  pages.shown('page-aaaa', BUILD)
  expect(told).toEqual([BUILD, LIVE, BUILD])
  // gone, it leaves the page that spoke before it
  closeA()
  closeA()
  expect(told).toEqual([BUILD, LIVE, BUILD, LIVE])
  closeB()
  expect(told).toEqual([BUILD, LIVE, BUILD, LIVE, null])
})

test('a page is open while any stream of it is, and says it shows no Project with null', () => {
  const told: Array<StudioShown | null> = []
  const pages = pageReports((shown) => told.push(shown))
  const first = pages.opened('page-cccc')
  const again = pages.opened('page-cccc')
  pages.shown('page-cccc', LIVE)
  first()
  expect(told).toEqual([LIVE])
  pages.shown('page-cccc', null)
  expect(told).toEqual([LIVE, null])
  pages.shown('page-cccc', BUILD)
  again()
  expect(told).toEqual([LIVE, null, BUILD, null])
})
