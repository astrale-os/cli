import {
  expect,
  indexRow,
  inspector,
  openSchema,
  sceneBox,
  sceneCanvas,
  sceneLink,
  test,
} from './test'

/**
 * A Domain's constants, the Nodes it ships with its Schema, are drawn on Structure behind a
 * toggle: each a solid pill beside its Class, the Edges the Domain ships between them drawn. A
 * constant reads as data — its Class, its values, its Edges — and its Class lists it, closed at
 * rest.
 */
test('the constants are drawn on Structure behind a toggle, and read as data', async ({ page }) => {
  await openSchema(page)
  const toggle = page.getByTestId('constants-control')
  await expect(toggle).toHaveText(/Constants\s*6/)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')

  const platform = sceneBox(page, 'constant.platform')
  await expect(platform).toHaveAttribute('data-datum', 'true')
  await expect(platform).toContainText('Platform')
  await expect(sceneBox(page, 'class.Team')).toBeVisible()
  // Ops bot belongs to Platform, and works at the house: Edges the Domain ships
  for (const name of ['BelongsToTeam', 'WorksAt'])
    await expect(sceneCanvas(page).getByText(name, { exact: true })).toBeVisible()
  // each constant hangs from its Class by a line that opens it
  await expect(sceneLink(page, 'constant.platform')).not.toHaveCount(0)
  await expect(indexRow(page, 'constant.ops-bot')).toBeVisible()

  // a constant reads as data: its Class, its values, the Edges it ships
  await platform.click()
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
  await expect(sceneBox(page, 'constant.support')).toHaveAttribute('data-selected', 'true')
})
