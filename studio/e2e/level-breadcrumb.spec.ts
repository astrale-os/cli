import {
  expect,
  FIXTURE_ID,
  inspector,
  lensButton,
  openSchema,
  sceneBox,
  test,
  type Page,
} from './test'

/**
 * The breadcrumb says how far in the reader is — Project › Domain — and the Domain's tabs beside
 * it say what is read: in Build, Structure, Behavior, Rules and Views read the Schema, and nothing
 * reads data (in Live, Query and Access read the instance). The selection is the thread: it
 * survives every change of tab, so a Class selected on the Schema is still selected when the
 * reader comes back.
 */

const crumbs = (page: Page) => page.getByTestId('level-breadcrumb')
const tabs = (page: Page) => page.getByTestId('lens-switch')

test('the Project opens the Project map, and a Domain card leads back to its Schema, lens and selection kept', async ({
  page,
}) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  await lensButton(page, 'behavior').click()

  await page.getByTestId('level-project').click()
  await expect(page.getByTestId('project-level')).toBeVisible()
  await expect(page.getByTestId('schema-level')).toHaveCount(0)
  await expect(page.getByTestId('level-project')).toHaveAttribute('aria-current', 'page')
  // the map has one view: no Domain tab to pick
  await expect(tabs(page)).toHaveCount(0)

  const card = sceneBox(page, `domain:${FIXTURE_ID}`)
  await expect(card).toContainText('CRM')
  // a Domain card counts the schedules its Domain declares
  const count = card.locator('.scene-box-count')
  await expect(count).toHaveAttribute('title', '4 schedules')
  await expect(count).toHaveText('4')
  await expect(count.locator('[data-glyph="schedule"], svg')).toHaveCount(1)
  await card.click()
  const domainPage = page.locator('[data-project-page="domain"]')
  await expect(domainPage).toHaveAttribute('data-domain-name', 'CRM')
  await domainPage.locator('[data-action="open-domain"]').click()

  // back on the Schema, through the lens it was left in, the selection kept
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
  await expect(sceneBox(page, 'class.Invoice')).toHaveAttribute('data-selected', 'true')
  await expect(inspector(page).getByRole('heading', { name: 'Invoice', exact: true })).toBeVisible()
})

test('Build reads no data: a digit past the lenses and the palette open none, and a lens returns with the selection kept', async ({
  page,
}) => {
  await openSchema(page)
  // the breadcrumb names the Project and the Domain, and nothing else
  await expect(crumbs(page).locator('[data-testid^="level-"]')).toHaveCount(2)
  await expect(tabs(page)).toHaveAttribute('data-live', 'off')
  await expect(tabs(page).locator('button[data-tab]')).toHaveCount(0)
  await sceneBox(page, 'class.Ticket').click()
  await expect(sceneBox(page, 'class.Ticket')).toHaveAttribute('data-selected', 'true')
  for (const digit of ['5', '6']) {
    await page.keyboard.press(digit)
    await expect(page.getByTestId('schema-level')).toHaveAttribute('data-lens', 'structure')
  }
  await expect(page).not.toHaveURL(/\/data\b/)

  // the palette names the lenses as tabs, and no level and no data tab
  await page.keyboard.press('2')
  await expect(page.getByTestId('schema-level')).toHaveAttribute('data-lens', 'behavior')
  await page.keyboard.press('ControlOrMeta+k')
  const search = page.getByPlaceholder('Search the schema…')
  await search.fill('level')
  await expect(page.getByRole('option', { name: /Data level|Schema level/ })).toHaveCount(0)
  await search.fill('access')
  await expect(page.getByRole('option').filter({ hasText: 'live · ' })).toHaveCount(0)
  await search.fill('structure')
  await page.getByRole('option').filter({ hasText: 'tab · 1' }).click()
  await expect(page.getByTestId('schema-level')).toHaveAttribute('data-lens', 'structure')
  await expect(sceneBox(page, 'class.Ticket')).toHaveAttribute('data-selected', 'true')
  await expect(inspector(page).getByRole('heading', { name: 'Ticket', exact: true })).toBeVisible()
})

test('the Domain crumb switches Domain', async ({ page }) => {
  await openSchema(page)
  const domainCrumb = page.getByTestId('level-domain')
  await expect(domainCrumb).toContainText('CRM')
  await domainCrumb.click()
  await page.getByRole('menuitemradio', { name: 'Ops' }).click()
  await expect(domainCrumb).toContainText('Ops')
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await expect(sceneBox(page, 'class.Invoice')).toHaveCount(0)

  await domainCrumb.click()
  await page.getByRole('menuitemradio', { name: 'CRM' }).click()
  await expect(sceneBox(page, 'class.Invoice')).toBeVisible({ timeout: 60_000 })
  await expect(crumbs(page)).toContainText('CRM')
})
