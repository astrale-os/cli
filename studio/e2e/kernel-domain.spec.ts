import { expect, indexRow, inspector, openSchema, sceneBox, sceneCanvas, test } from './test'

/**
 * The Kernel is no Domain of the Workspace: its Classes come onto a Schema's canvas where that
 * Schema builds on them, quiet, and read in the Inspector like any other — read-only, with what
 * they can do in Behavior. The fixture's Person extends the Kernel's Identity; no relationship's
 * end accepts Identity, so it is drawn only when Inheritance asks for the parents.
 */

const IDENTITY = 'class.kernel.astrale.ai:class.Identity'

test('a Kernel Class the Schema builds on is drawn quiet, linked by "is a", and read in the Inspector', async ({
  page,
}) => {
  await openSchema(page)
  const identity = sceneBox(page, IDENTITY)
  // a parent no end accepts stays off the canvas until asked for
  await expect(identity).toHaveCount(0)
  const inheritance = sceneCanvas(page).locator(
    '[data-canvas-chrome] button[aria-label="Inheritance"]',
  )
  await expect(inheritance).toHaveAttribute('aria-pressed', 'false')
  await inheritance.click()
  await expect(inheritance).toHaveAttribute('aria-pressed', 'true')

  await expect(identity).toBeVisible()
  await expect(identity).toHaveAttribute('data-muted', 'true')
  await expect(
    sceneCanvas(page).locator(
      `g.scene-link[data-link-mark="trunk:extends:class.Person|${IDENTITY}"]`,
    ),
  ).toHaveCount(1)
  // laid out, not stacked on the Class that extends it
  const [own, parent] = [
    (await sceneBox(page, 'class.Person').boundingBox())!,
    (await identity.boundingBox())!,
  ]
  expect([Math.round(own.x), Math.round(own.y)]).not.toEqual([
    Math.round(parent.x),
    Math.round(parent.y),
  ])
  // the Index lists it under the Kernel, a Domain of its own
  await expect(indexRow(page, 'area.kernel.astrale.ai')).toBeVisible()

  await indexRow(page, IDENTITY).click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'Identity', exact: true })).toBeVisible()
  // under its name, only what the name does not say: the Domain it is another's
  await expect(read.locator('[data-title-kicker]')).toHaveText(/^kernel$/i)
  for (const property of ['sub', 'iss']) await expect(read).toContainText(property)
  // what it can do is Behavior's to say, even off that lens's canvas
  await page.keyboard.press('2')
  await expect(read.locator('[data-inspector-methods]')).toContainText('whoami')

  await page.keyboard.press('1')
  await inheritance.click()
  await expect(identity).toHaveCount(0)
})

/*
 * Every Class of another Domain stands in that Domain's own area, outside the open Domain's:
 * named and marked as the Domain, the Kernel by the Kernel's mark, at every zoom.
 */
test('a Class of another Domain stands in that Domain’s own area, named and marked', async ({
  page,
}) => {
  await openSchema(page)
  await sceneCanvas(page).locator('[data-canvas-chrome] button[aria-label="Inheritance"]').click()
  const identity = sceneBox(page, IDENTITY)
  await expect(identity).toBeVisible()
  const kernel = sceneCanvas(page).locator('.scene-area[data-area-id="area.kernel.astrale.ai"]')
  await expect(kernel).toHaveAttribute('data-reached', 'true')
  await expect(kernel.locator('.scene-area-label')).toHaveText('Kernel')
  await expect(kernel.locator('[data-domain-icon="kernel"]')).toHaveCount(1)
  // the card stands inside it, and outside the open Domain's area
  const inside = async (area: string) => {
    const [card, frame] = await Promise.all([
      identity.boundingBox(),
      sceneCanvas(page).locator(`.scene-area[data-area-id="${area}"]`).boundingBox(),
    ])
    return (
      card!.x >= frame!.x &&
      card!.y >= frame!.y &&
      card!.x + card!.width <= frame!.x + frame!.width &&
      card!.y + card!.height <= frame!.y + frame!.height
    )
  }
  expect(await inside('area.kernel.astrale.ai')).toBe(true)
  expect(await inside('area.crm.studio-demo.astrale.ai')).toBe(false)
  // from afar, the frame still names the Domain
  const zoomOut = sceneCanvas(page).locator('[data-canvas-chrome] button[aria-label="Zoom out"]')
  await expect(async () => {
    await zoomOut.click()
    await expect(sceneCanvas(page)).toHaveAttribute('data-tier', 'far', { timeout: 500 })
  }).toPass()
  await expect(kernel.locator('.scene-area-label')).toHaveText('Kernel')
})
