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
 *
 * A Schema's relationships are a network, not a flow: Structure lays it out by what is linked to
 * what. Linked cards stand close, no two crowd each other, each Domain reached is one tidy column
 * or row beside the open Domain, and the same Schema is laid out the same way every time.
 */

const PAYMENTS = 'payments.studio-demo.astrale.ai'
const foreign = (name: string) => `class.${PAYMENTS}:class.${name}`

/** Where each card, module (`.scene-box`) or Domain's frame (`.scene-area`) stands in the world. */
const placed = (page: Page, what: '.scene-box' | '.scene-area') =>
  sceneCanvas(page)
    .locator(what)
    .evaluateAll((boxes) =>
      boxes.flatMap((box) => {
        const element = box as HTMLElement
        const at = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(element.style.transform)
        if (!at) return []
        return [
          {
            id: element.dataset.boxId ?? element.dataset.areaId ?? '',
            kind: element.dataset.boxKind ?? '',
            reached: element.dataset.reached === 'true',
            x: Number(at[1]),
            y: Number(at[2]),
            width: element.offsetWidth,
            height: element.offsetHeight,
          },
        ]
      }),
    )
type Placed = Awaited<ReturnType<typeof placed>>[number]

/** How far apart two boxes stand: negative where they overlap. */
const gapBetween = (a: Placed, b: Placed) =>
  Math.max(
    a.x - (b.x + b.width),
    b.x - (a.x + a.width),
    a.y - (b.y + b.height),
    b.y - (a.y + a.height),
  )

test('a Domain opens on its Schema in Structure, every relationship drawn, every name whole', async ({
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
  // the canvas is the Schema's structure alone: nothing is folded away
  await expect(page.getByTestId('scene-folded')).toHaveCount(0)

  // a card's name keeps the tails of its letters
  const names = sceneCanvas(page).locator('.scene-box-title')
  expect(await names.count()).toBeGreaterThan(10)
  expect(await clippedText(names)).toEqual([])

  // a union end meets its Classes at a junction, each reached by its own fan: a Message mentions
  // a Person or a Company
  expect(ir.classes.Mentions?.endpoints?.map((end) => end.types.length)).toEqual([1, 2])
  const union = 'junction:class.Company,class.Person'
  const junction = page.locator(`button.scene-junction[data-junction-id="${union}"]`)
  await expect(junction).toBeVisible()
  await expect(junction).toHaveAttribute('aria-label', /One of Company, Person/)
  await expect(page.locator(`path.scene-fan[data-junction-id="${union}"]`)).toHaveCount(2)
  // the relationship's own line runs from Message to that junction
  await expect(sceneLink(page, 'class.Mentions')).toHaveAttribute(
    'data-link-mark',
    `trunk:relationship:class.Message|${union}`,
  )
})

test('a Schema is laid out as a network: cards apart, each reached Domain a tidy column beside it, folded into one card when hidden', async ({
  page,
}) => {
  await openSchema(page)
  const cards = (await placed(page, '.scene-box')).filter((box) => box.kind === 'node')
  expect(cards.length).toBeGreaterThan(8)
  // no two cards crowd each other, whatever frame each stands in
  for (const [index, a] of cards.entries())
    for (const b of cards.slice(index + 1))
      expect(gapBetween(a, b), `${a.id} ${b.id}`).toBeGreaterThan(16)

  const areas = await placed(page, '.scene-area')
  const home = areas.find((area) => !area.reached)!
  const inside = (frame: Placed) =>
    cards
      .filter(
        (card) =>
          card.x >= frame.x &&
          card.y >= frame.y &&
          card.x + card.width <= frame.x + frame.width &&
          card.y + card.height <= frame.y + frame.height,
      )
      .map((card) => card.id)
  for (const area of areas.filter((candidate) => candidate.reached)) {
    // a frame of its own, clear of the open Domain's
    expect(gapBetween(area, home), area.id).toBeGreaterThan(60)
    // its Classes in one column, or one row
    const held = cards.filter((card) => inside(area).includes(card.id))
    expect(held.length, area.id).toBeGreaterThan(0)
    const column = new Set(held.map((card) => Math.round(card.x))).size === 1
    const row = new Set(held.map((card) => Math.round(card.y))).size === 1
    expect(column || row, area.id).toBe(true)
  }
  // payments' Classes stand in its own area, named, drawn muted: this Domain does not own them
  const payments = areas.find((area) => area.id === `area.${PAYMENTS}`)!
  expect(inside(payments)).toEqual(
    expect.arrayContaining([foreign('Payout'), foreign('PaymentProcessor')]),
  )
  const frame = page.locator(`.scene-area[data-area-id="area.${PAYMENTS}"]`)
  await expect(frame).toHaveAttribute('data-reached', 'true')
  await expect(frame.locator('.scene-area-label')).toHaveText('Payments')
  for (const name of ['Payout', 'PaymentProcessor'])
    await expect(sceneBox(page, foreign(name))).toHaveAttribute('data-muted', 'true')
  for (const id of ['class.ProcessedBy', 'class.PaidOutBy'])
    await expect(sceneLink(page, id)).toBeVisible()

  // the same Schema, read again, stands the same way
  await page.reload()
  await openSchema(page)
  const again = (await placed(page, '.scene-box')).filter((box) => box.kind === 'node')
  expect(again.map(({ id, x, y }) => [id, Math.round(x), Math.round(y)])).toEqual(
    cards.map(({ id, x, y }) => [id, Math.round(x), Math.round(y)]),
  )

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
