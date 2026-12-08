import { liveOnFixture } from './live-fixture'
import {
  expect,
  indexRail,
  indexRow,
  inspector,
  openSchema,
  sceneBox,
  sceneCanvas,
  sceneLink,
  test,
} from './test'

const MODULE = 'module.~constants'
const PRODUCTS = `${MODULE}/class.Product`

/**
 * A Domain's constants, the Nodes it ships with its Schema, stand on Structure beside its Classes:
 * one Constants module, a group of each Class's folded to its plural and count, a deck of data
 * that never reads as the Class, each an instance of its Class by a dotted line. Open, a group
 * reads its constants a page at a time, each a solid pill that reads as data — its Class, its
 * values, its Edges — and its Class lists it, closed at rest.
 */
test('the constants stand in a module of their own, folded by Class, and read as data', async ({
  page,
}) => {
  await openSchema(page)
  const toggle = page.getByTestId('constants-control')
  await expect(toggle).toHaveText(/Constants\s*17/)
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('domains-control')).toBeVisible()

  const region = sceneCanvas(page).locator(`[data-region-id="${MODULE}"]`)
  await expect(region.locator('.scene-region-label')).toHaveText('Constants')
  const products = sceneBox(page, PRODUCTS)
  await expect(products.locator('.scene-box-title')).toHaveText('Products')
  await expect(products).toHaveAttribute('data-datum', 'true')
  await expect(products).toContainText('10')
  await expect(products.locator('[data-member]')).toHaveCount(0)
  await expect(sceneBox(page, `${MODULE}/class.Team`)).toContainText('Teams')
  await expect(sceneBox(page, `${MODULE}/class.Person`)).toContainText('People')
  await expect(sceneBox(page, `${MODULE}/class.Company`)).toContainText('Companies')
  await expect(sceneBox(page, `${MODULE}/class.Role`)).toContainText('Roles')
  // every group's name reads at one size, on decks of one width, never shrunk to fit its own
  const decks = sceneCanvas(page).locator('.scene-box[data-datum]')
  await expect(decks).toHaveCount(5)
  const drawn = await decks.evaluateAll((all) =>
    all.map((deck) => {
      const header = deck.querySelector<HTMLElement>('.scene-box-header')!
      return `${(deck as HTMLElement).style.width} ${header.style.zoom}`
    }),
  )
  expect(new Set(drawn).size).toBe(1)
  await expect(products.locator('.scene-box-title')).toHaveAttribute('title', 'Products')
  // each group is an instance of its Class: a dotted line, never the dashed "is a"
  const instance = sceneLink(page, 'class.Product').filter({ has: page.locator('[data-dotted]') })
  await expect(instance).toHaveCount(1)
  await expect(instance.locator('[data-dashed]')).toHaveCount(0)
  // the Index lists them as the canvas draws them: each Class's group, folded
  const rail = indexRail(page)
  await expect(indexRow(page, PRODUCTS)).toHaveAttribute('aria-expanded', 'false')
  await expect(rail.locator('[data-index-row^="constant."]')).toHaveCount(0)

  // open, a group reads its constants a page at a time
  await products.getByRole('button', { name: 'Expand Products' }).click()
  const rows = products.locator('[data-member]')
  await expect(rows).toHaveCount(8)
  await expect(rows.first()).toHaveAttribute('data-datum', 'true')
  const pager = products.locator('[data-pager]')
  await expect(pager).toContainText('1–8 of 10')
  await expect(pager.getByRole('button', { name: 'Previous Products page' })).toBeDisabled()
  await pager.getByRole('button', { name: 'Next Products page' }).click()
  await expect(pager).toContainText('9–10 of 10')
  await expect(rows).toHaveCount(2)
  await expect(pager.getByRole('button', { name: 'Next Products page' })).toBeDisabled()
  await expect(indexRow(page, PRODUCTS)).toHaveAttribute('aria-expanded', 'true')
  await expect(rail.locator('[data-index-row^="constant."]')).toHaveCount(10)

  // a constant reads as data: its Class, its values, the Edges it ships
  await rail.getByRole('button', { name: 'Open Teams', exact: true }).click()
  await indexRow(page, 'constant.platform').click()
  await expect(sceneBox(page, `${MODULE}/class.Team`).locator('[data-member]')).toHaveCount(2)
  const constant = page.locator('[data-inspector-constant="constant.platform"]')
  await expect(constant.locator('h2')).toHaveText('Platform')
  await expect(constant.locator('[data-title-kicker]')).toHaveText('Constant')
  const values = constant.locator('[data-data-properties]')
  await expect(values).toContainText('region')
  await expect(values).toContainText('EU')
  const links = constant.locator('[data-constant-link]')
  await expect(links).toHaveCount(1)
  await expect(links).toContainText('Ops bot')

  // its Class lists its constants, closed at rest, and each opens
  await constant.locator('[data-constant-facts] [data-inspector-link="class.Team"]').click()
  const listed = inspector(page).locator('[data-inspector-constants]')
  const heading = listed.getByRole('button', { name: /Constants/ })
  await expect(heading).toHaveAttribute('aria-expanded', 'false')
  await expect(heading).toContainText('2')
  await expect(listed.locator('[data-constant-chip]')).toHaveCount(0)
  await heading.click()
  await expect(listed.locator('[data-constant-chip]')).toHaveCount(2)
  await listed.locator('[data-constant-chip="constant.support"] [data-inspector-link]').click()
  await expect(page.locator('[data-inspector-constant="constant.support"] h2')).toHaveText(
    'Support',
  )
  await expect(
    sceneBox(page, `${MODULE}/class.Team`).locator('[data-select-id="constant.support"]'),
  ).toHaveAttribute('data-selected', 'true')

  // the button hides the module, and shows it again as it was left
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(region).toHaveCount(0)
  await expect(products).toHaveCount(0)
  await toggle.click()
  await expect(region).toBeVisible()
})

test('in Live, the constants of the installed Schema stand on Structure all the same', async ({
  page,
  request,
}) => {
  await liveOnFixture(page, request, 'graph')
  await openSchema(page)
  await expect(page.getByTestId('constants-control')).toHaveText(/Constants\s*17/)
  await expect(sceneBox(page, PRODUCTS)).toContainText('10')
  await expect(
    sceneLink(page, 'class.Product').filter({ has: page.locator('[data-dotted]') }),
  ).toHaveCount(1)
})
