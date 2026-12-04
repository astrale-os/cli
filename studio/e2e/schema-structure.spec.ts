import {
  clippedText,
  drawnLinks,
  expect,
  fixtureBundle,
  lensButton,
  openSchema,
  sceneBox,
  sceneCanvas,
  sceneLink,
  test,
  type Page,
} from './test'

/**
 * Opening a Domain lands on its Schema, read through Structure: every Class a card, every
 * relationship a drawn link — none folded away, none waiting to be revealed. A relationship
 * that accepts several Classes at one end meets them at a junction; a Class of another Domain
 * sits in that Domain's frame. The fixture's bundle is the reference, so a relationship added
 * to the fixture is a relationship this spec expects on the canvas.
 */

const PAYMENTS = 'payments.studio-demo.astrale.ai'
const foreign = (name: string) => `class.${PAYMENTS}:class.${name}`

/** The screen box of a drawn element, read in the browser. */
const rect = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect()
    return { left, top, right, bottom }
  })

test('a Domain opens on its Schema in Structure, every relationship drawn', async ({
  page,
  request,
}) => {
  await openSchema(page)
  await expect(lensButton(page, 'structure')).toHaveAttribute('aria-pressed', 'true')
  // it opens in Build: the Live tabs are there, closed
  await expect(page.getByTestId('lens-switch')).toHaveAttribute('data-live', 'off')

  // the Domain is named with its icon — a filler, for one that declares none — in the header and
  // on the area that frames its Schema
  await expect(page.getByTestId('level-domain').locator('[data-domain-icon="none"]')).toHaveCount(1)
  const home = sceneCanvas(page).locator('.scene-area[data-home]')
  await expect(home).toHaveCount(1)
  await expect(home.locator('.scene-area-label')).toHaveText('CRM')
  await expect(home.locator('[data-domain-icon="none"]')).toHaveCount(1)
  // an identity keeps its Class's icon and wears the identity's emblem at its header's end
  await expect(sceneBox(page, 'class.Person').locator('[data-emblem="identity"]')).toHaveCount(1)
  await expect(sceneBox(page, 'class.Ticket').locator('[data-emblem]')).toHaveCount(0)

  const { ir } = await fixtureBundle(request)
  const relationships = Object.entries(ir.classes)
    .filter(([, cls]) => cls.type === 'edge' && !cls.abstract)
    .map(([name]) => `class.${name}`)
  const classes = Object.entries(ir.classes)
    .filter(([, cls]) => cls.type === 'node')
    .map(([name]) => `class.${name}`)
  // the fixture is a real reference: if it shrinks, this spec stops protecting much
  expect(relationships.length).toBeGreaterThanOrEqual(16)

  for (const id of classes) await expect(sceneBox(page, id)).toBeVisible()
  const links = await drawnLinks(page)
  for (const id of relationships) expect(links, `${id} is drawn`).toContain(id)
  // nothing waits behind a closed trunk or a hidden mark
  await expect(page.locator('g.scene-link[data-hidden]')).toHaveCount(0)
  for (const id of relationships)
    await expect(sceneLink(page, id)).not.toHaveAttribute('data-hidden')

  // the canvas is the Schema's structure alone: no chip sends the reader to another lens
  await expect(page.getByTestId('scene-folded')).toHaveCount(0)
})

test('a card’s name keeps the tails of its letters', async ({ page }) => {
  await openSchema(page)
  const names = sceneCanvas(page).locator('.scene-box-title')
  await expect(names.first()).toBeVisible()
  expect(await names.count()).toBeGreaterThan(10)
  expect(await clippedText(names)).toEqual([])
})

test('a union end meets its Classes at a junction, each reached by its own fan', async ({
  page,
  request,
}) => {
  const { ir } = await fixtureBundle(request)
  // Mentions: a Message mentions a Person or a Company
  expect(ir.classes.Mentions?.endpoints?.map((end) => end.types.length)).toEqual([1, 2])

  await openSchema(page)
  const junction = page.locator(
    'button.scene-junction[data-junction-id="junction:class.Company,class.Person"]',
  )
  await expect(junction).toBeVisible()
  await expect(junction).toHaveAttribute('aria-label', /One of Company, Person/)
  await expect(
    page.locator('path.scene-fan[data-junction-id="junction:class.Company,class.Person"]'),
  ).toHaveCount(2)
  // the relationship's own line runs from Message to that junction
  await expect(sceneLink(page, 'class.Mentions')).toHaveAttribute(
    'data-link-mark',
    'trunk:relationship:class.Message|junction:class.Company,class.Person',
  )
})

test('Classes of another Domain stand in its own area, and fold into one card when it is hidden', async ({
  page,
}) => {
  await openSchema(page)
  const frame = page.locator(`.scene-area[data-area-id="area.${PAYMENTS}"]`)
  await expect(frame).toHaveAttribute('data-reached', 'true')
  await expect(frame.locator('.scene-area-label')).toHaveText('Payments')
  const outer = await rect(page, `.scene-area[data-area-id="area.${PAYMENTS}"]`)
  for (const name of ['Payout', 'PaymentProcessor']) {
    const card = sceneBox(page, foreign(name))
    await expect(card).toBeVisible()
    // read-only: a Class this Domain does not own is drawn muted
    await expect(card).toHaveAttribute('data-muted', 'true')
    const inner = await rect(page, `.scene-box[data-box-id="${foreign(name)}"]`)
    expect(inner.left).toBeGreaterThanOrEqual(outer.left)
    expect(inner.right).toBeLessThanOrEqual(outer.right)
    expect(inner.top).toBeGreaterThanOrEqual(outer.top)
    expect(inner.bottom).toBeLessThanOrEqual(outer.bottom)
  }
  for (const id of ['class.ProcessedBy', 'class.PaidOutBy'])
    await expect(sceneLink(page, id)).toBeVisible()

  // hidden, the other Domain is one card, and the links that reach it still draw
  await page.getByTestId('domains-control').click()
  const row = page.locator(`[data-domain-row="${PAYMENTS}"]`)
  const hide = row.locator('[data-drawn="hidden"]')
  // reached, the default, wears no mark; hiding is one click
  await expect(row).toHaveAttribute('data-drawn-as', 'reached')
  await expect(row.locator('[aria-pressed="true"]')).toHaveCount(0)
  await expect(page.locator('[data-domains-reset]')).toHaveCount(0)
  await hide.click()
  await expect(hide).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-domains-changed]')).toHaveText('1')
  await expect(sceneBox(page, `domain.${PAYMENTS}`)).toBeVisible()
  await expect(sceneBox(page, foreign('Payout'))).toHaveCount(0)
  await expect(frame).toHaveCount(0)
  for (const id of ['class.ProcessedBy', 'class.PaidOutBy'])
    await expect(sceneLink(page, id)).toBeVisible()

  // one click resets every choice, and the control wears no count
  await page.locator('[data-domains-reset]').click()
  await expect(row).toHaveAttribute('data-drawn-as', 'reached')
  await expect(page.locator('[data-domains-changed]')).toHaveCount(0)
  await expect(sceneBox(page, foreign('Payout'))).toBeVisible()
})

test('the folded count opens the lens that reads what it folds', async ({ page }) => {
  await openSchema(page)
  await page.keyboard.press('2')
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
  // Behavior counts the Classes nothing changes: they are Structure's to draw
  const folded = page.getByTestId('scene-folded').filter({ hasText: 'Unchanged Classes' })
  await expect(folded).toHaveText('Unchanged Classes 11')
  await expect(folded).toHaveAttribute('title', 'No function changes them. Structure shows them.')
  await folded.click()
  await expect(lensButton(page, 'structure')).toHaveAttribute('aria-pressed', 'true')
  await expect(sceneBox(page, 'class.Invoice')).toBeVisible()
})
