import {
  expect,
  FIXTURE_ID,
  indexRow,
  inspector,
  lensButton,
  openSchema,
  sceneBox,
  test,
  type Locator,
} from './test'

/**
 * The Inspector reads the selection through the lens on screen. Structure tells what a Class
 * is: its ancestry, its relationships as sentences, its properties — its own first, then what
 * it inherits, named by the base — and no methods, which are what it does. Behavior tells
 * what changes it, and what it does: its methods, each one a way into its function. A Property
 * a state machine holds draws that machine.
 *
 * The fixture's `Subscription.status` is a machine: a `trial` converts to `active` or lapses to
 * `cancelled`; an `active` one pauses or is cancelled; a `paused` one resumes or is cancelled;
 * nothing leaves `cancelled`.
 */

const refsOf = (rows: Locator) =>
  rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-anchor-ref')))

test('Structure reads what a Class is, and leaves what it does to Behavior', async ({ page }) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  const panel = inspector(page)
  await expect(panel).toHaveAttribute('data-inspector-lens', 'structure')
  await expect(panel.getByRole('heading', { name: 'Invoice', exact: true })).toBeVisible()
  await expect(panel).toContainText('A demand for payment issued to a customer.')

  // its relationships, a row each drawn in marks — the verb, the count, the other Class — whose
  // sentence is its name; a row opens the relationship's name under it
  const relationships = panel.locator('[data-inspector-relationships]')
  const row = (sentence: string) =>
    relationships.locator('[data-inspector-relationship]').filter({
      has: page.getByRole('button', { name: sentence, exact: true }),
    })
  const customer = row('An Invoice has exactly one customer Company')
  await expect(customer.locator('[data-count-mark="1"]')).toBeVisible()
  await expect(customer.locator('[data-class-chip="class.Company"]')).toBeVisible()
  const payments = row('An Invoice has any number of Payments')
  await expect(payments).toBeVisible()
  await expect(relationships.locator('[data-inspector-link="class.SettledBy"]')).toHaveCount(0)
  await payments.getByRole('button', { name: 'An Invoice has any number of Payments' }).click()
  await expect(payments.locator('[data-inspector-link="class.SettledBy"]')).toBeVisible()

  // its own properties first, then the inherited ones, each named by the Class it comes from;
  // within a Class, what every one holds before what one may hold
  const properties = panel.locator('[data-inspector-property]')
  await expect(
    panel.locator('[data-inspector-inherited] [data-value-from="Document"]'),
  ).toHaveCount(2)
  await expect(panel.locator('[data-inspector-inherited]')).toContainText('Document.issuedOn')
  expect(await refsOf(properties)).toEqual([
    'class.Invoice.property.total',
    'class.Invoice.property.attachment',
    'class.Invoice.property.paid',
    'class.Document.property.reference',
    'class.Document.property.issuedOn',
  ])

  // no methods here: the Inspector points at the lens that reads them
  await expect(panel.locator('[data-inspector-methods]')).toHaveCount(0)
  await expect(panel.locator('[data-method-row]')).toHaveCount(0)
  const toBehavior = panel.locator('[data-lens-switch="behavior"]')
  await expect(toBehavior).toContainText('2 functions write an Invoice')
  // each link wears its lens's icon, as the lens switcher draws it
  await expect(toBehavior.locator('[data-lens-chip="behavior"] svg')).toBeVisible()
  await expect(panel.locator('[data-lens-switch]:not(:has([data-lens-chip]))')).toHaveCount(0)
  await toBehavior.click()
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel).toHaveAttribute('data-inspector-lens', 'behavior')
  await expect(panel.getByRole('heading', { name: 'Invoice', exact: true })).toBeVisible()
})

test('a relationship’s ends say a role only where it says more than its Class', async ({
  page,
}) => {
  await openSchema(page)
  await indexRow(page, 'class.BelongsToTeam').click()
  const panel = inspector(page)
  await expect(panel.getByRole('heading', { name: 'BelongsToTeam', exact: true })).toBeVisible()
  // `member` says what a Person is to the link; `team` would only name Team again
  await expect(panel.locator('[data-inspector-end="source"]')).toContainText('member')
  const team = panel.locator('[data-inspector-end="target"]')
  await expect(team).toContainText('Each has')
  await expect(team).not.toContainText(/\bteam\b/)
})

test('a row that opens never leaves its chevron on a line of its own, at any width', async ({
  page,
}) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  const row = inspector(page).locator('[data-inspector-relationship]').first()
  await expect(row).toBeVisible()
  // the widths at which the chevron, hidden at rest, would sit below every word and chip
  const alone = await row.evaluate((element: HTMLElement) => {
    const line = element.firstElementChild!
    const chevron = line.lastElementChild!
    const content = [...line.children].filter(
      (child) => child !== chevron && child.tagName !== 'BUTTON',
    )
    const widths: number[] = []
    for (let width = 120; width <= 420; width += 2) {
      element.style.width = `${width}px`
      const bottom = Math.max(...content.map((child) => child.getBoundingClientRect().bottom))
      if (chevron.getBoundingClientRect().top >= bottom) widths.push(width)
    }
    return widths
  })
  expect(alone).toEqual([])
})

test('a precondition’s words wrap beside its mark, never leaving it on a line of its own', async ({
  page,
}) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await indexRow(page, 'function.reconcileInvoice').click()
  const row = inspector(page).locator('[data-precondition]').first()
  await expect(row).toBeVisible()
  // the widths at which the words would drop below the mark, leaving it alone above them
  const alone = await row.evaluate((element: HTMLElement) => {
    const mark = element.querySelector('[data-precondition-mark]')!
    const words = mark.parentElement!.nextElementSibling!
    const widths: number[] = []
    for (let width = 120; width <= 420; width += 2) {
      element.style.width = `${width}px`
      if (words.getBoundingClientRect().top >= mark.getBoundingClientRect().bottom)
        widths.push(width)
    }
    return widths
  })
  expect(alone).toEqual([])
})

test('a state Property draws its machine: where it starts, where each state goes, and large with its events', async ({
  page,
}) => {
  await page.goto(
    `/domain/${encodeURIComponent(FIXTURE_ID)}?lens=structure&select=class.Subscription`,
  )
  const panel = inspector(page)
  await expect(panel.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible({
    timeout: 60_000,
  })
  const states = panel.locator('[data-property-states]')
  const diagram = states.locator('[data-state-diagram="sm"]')
  const state = (id: string) => diagram.locator(`g[data-state="${id}"]`)
  const caption = states.locator('[data-state-diagram-caption]')

  // its states, the one every subscription starts in marked, the one nothing leaves marked final
  expect(
    (
      await diagram
        .locator('g[data-state]')
        .evaluateAll((all) => all.map((one) => one.getAttribute('data-state')))
    ).sort(),
  ).toEqual(['active', 'cancelled', 'paused', 'trial'])
  await expect(diagram.locator('g[data-state][data-initial]')).toHaveCount(1)
  await expect(state('trial')).toHaveAttribute('aria-label', 'trial, initial')
  await expect(state('cancelled')).toHaveAttribute('aria-label', 'cancelled, final')
  await expect(caption).toHaveText('4 states · 6 transitions')

  // a state pointed at, or focused, names where it goes
  await state('trial').hover()
  await expect(caption).toHaveText(/^trial · /)
  await expect(caption).toContainText('convert → active')
  await expect(caption).toContainText('lapse → cancelled')
  await state('cancelled').hover()
  await expect(caption).toHaveText('cancelled is final: nothing leaves it')
  await page.mouse.move(0, 0)
  await expect(caption).toHaveText('4 states · 6 transitions')
  await state('paused').focus()
  await expect(caption).toHaveText(/^paused · /)
  await expect(caption).toContainText('resume → active')
  await expect(caption).toContainText('cancel → cancelled')

  // opened large, every arrow says its event
  await states.getByRole('button', { name: 'Open the diagram large' }).click()
  const dialog = page.locator('[data-state-diagram-dialog]')
  await expect(dialog.getByRole('heading', { name: 'Subscription · status' })).toBeVisible()
  const events = dialog.locator('[data-state-diagram="lg"] text[data-edge-label]')
  await expect(events).toHaveCount(6)
  expect((await events.allTextContents()).sort()).toEqual([
    'cancel',
    'cancel',
    'convert',
    'lapse',
    'pause',
    'resume',
  ])
})

test('Behavior reads what changes a Class and what it does', async ({ page }) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  await lensButton(page, 'behavior').click()
  const panel = inspector(page)
  await expect(panel).toHaveAttribute('data-inspector-lens', 'behavior')

  // what changes it: each verb and the functions that do it; a function's line opens the
  // mutations it runs, by plain name, each opening its code
  const changes = panel.locator('[data-inspector-changes]')
  const update = changes.locator('[data-inspector-change="update"]')
  await expect(update.locator('[data-inspector-link="function.Invoice.settle"]')).toBeVisible()
  await expect(update.locator('[data-inspector-link="function.reconcileInvoice"]')).toBeVisible()
  await expect(changes).not.toContainText('crm.invoice')
  // at rest, a function's name and icon alone: what it writes with and through opens on demand
  await expect(changes.locator('[data-row-details]')).toHaveCount(0)
  await expect(changes).not.toContainText('With ')
  await expect(changes).not.toContainText('Writes ')
  const reconcile = update.locator('[data-changer="reconcileInvoice"]')
  await reconcile.getByRole('button', { name: 'reconcileInvoice: how it makes the change' }).click()
  const mutation = reconcile.locator('[data-definition-name="crm.invoice.reconcile"]')
  await expect(mutation).toHaveText('invoice · reconcile')
  await mutation.getByRole('button').click()
  const code = page.locator('[data-code-dialog]')
  await expect(code.locator('[data-code-mark]').first()).toBeInViewport()
  await expect(code.locator('[data-code-path]')).toContainText('mutations/')
  await page.keyboard.press('Escape')
  await expect(code).toHaveCount(0)
  const link = changes.locator('[data-inspector-change="link"]')
  await link.locator('[data-changer]').first().getByRole('button').first().click()
  await expect(link.locator('[data-inspector-link="class.SettledBy"]')).toBeVisible()
  // the Structure facts are one switch away, not repeated
  await expect(panel.locator('[data-inspector-relationships]')).toHaveCount(0)
  await expect(panel.locator('[data-inspector-property]')).toHaveCount(0)

  // its methods, by name: a concrete method of its base is not one of them
  const methods = panel.locator('[data-method-row]')
  expect(await refsOf(methods)).toEqual([
    'class.Invoice.method.remind',
    'class.Invoice.method.remindOverdue',
    'class.Invoice.method.search',
    'class.Invoice.method.settle',
  ])
  await expect(panel.locator('[data-anchor-ref="class.Document.method.archive"]')).toHaveCount(0)
  await expect(methods.nth(1)).toContainText('static')
  await expect(methods.nth(2)).toContainText('static')
  // its kind is its icon's to say
  await expect(methods.nth(3).getByRole('img', { name: 'Action', exact: true })).toBeVisible()
  await expect(methods.nth(3)).toContainText('contract')

  // a method opens its function: what it does, takes, returns and changes
  await methods.nth(3).locator('[data-inspector-link="function.Invoice.settle"]').click()
  await expect(panel.getByRole('heading', { name: 'Invoice.settle', exact: true })).toBeVisible()
  await expect(panel).toContainText('Record a payment against this invoice.')
  await expect(panel).toContainText('amount')
  await expect(panel).toContainText('Yes / no')
  await expect(
    panel.locator('[data-writes-class="class.Payment"] [data-write-verb="create"]'),
  ).toHaveText('creates')
  await expect(panel.locator('[data-inspector-calls] [data-call="integration"]')).toContainText(
    'Ledger · record',
  )
})

test('the lineage draws each Class it extends over it, and each opens its Class', async ({
  page,
}) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  const panel = inspector(page)
  // the Class it extends is drawn over it, joined by an "is a" line; the Class itself under it
  const lineage = panel.locator('[data-class-lineage]')
  await expect(lineage.locator('[data-lineage-parent="Document"]')).toHaveCount(1)
  await expect(lineage.locator('[data-lineage-self]')).toHaveText('Invoice')
  await lineage.locator('[data-inspector-link="class.Document"]').click()
  await expect(panel.getByRole('heading', { name: 'Document', exact: true })).toBeVisible()
  await expect(sceneBox(page, 'class.Document')).toHaveAttribute('data-selected', 'true')
  // an abstract root extends nothing: no Class stands over it, those that extend it under it
  await expect(lineage.locator('[data-lineage-parent]')).toHaveCount(0)
  await expect(
    lineage.locator('[data-lineage-children] [data-class-chip="class.Invoice"]'),
  ).toBeVisible()
})

/** Where an element's targeting ring lands, and the inner box of what clips it (itself, by default). */
const ringAndClip = (target: Locator, clipped: boolean) =>
  target.evaluate((el, clipped) => {
    const style = getComputedStyle(el)
    const offset = parseFloat(style.outlineOffset)
    const width = parseFloat(style.outlineWidth)
    const box = el.getBoundingClientRect()
    const ring = {
      top: box.top - offset - width,
      bottom: box.bottom + offset + width,
      left: box.left - offset - width,
      right: box.right + offset + width,
    }
    let clip: Element | null = el
    if (clipped) {
      clip = el.parentElement
      while (clip && !/hidden|clip|auto|scroll/.test(getComputedStyle(clip).overflow))
        clip = clip.parentElement
    }
    const c = clip!.getBoundingClientRect()
    const cs = getComputedStyle(clip!)
    const border = (side: string) =>
      clipped ? parseFloat(cs.getPropertyValue(`border-${side}-width`)) : 0
    const inner = {
      top: c.top + border('top'),
      bottom: c.bottom - border('bottom'),
      left: c.left + border('left'),
      right: c.right - border('right'),
    }
    return { style: style.outlineStyle, width, ring, inner }
  }, clipped)

test('the targeting ring draws whole on the first and last property rows', async ({ page }) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  // its own three, then the two it inherits
  const rows = inspector(page).locator('[data-inspector-property]')
  await expect(rows).toHaveCount(5)

  await page.keyboard.press('c')
  await expect(page.locator('body[data-target-mode]')).toHaveCount(1)
  for (const row of [rows.first(), rows.last()]) {
    const box = (await row.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await expect(row).toHaveAttribute('data-comment-target', '')
    const { style, width, ring, inner } = await ringAndClip(row, true)
    expect(style).toBe('solid')
    expect(width).toBeGreaterThan(0)
    expect(ring.top).toBeGreaterThanOrEqual(inner.top - 0.01)
    expect(ring.bottom).toBeLessThanOrEqual(inner.bottom + 0.01)
    expect(ring.left).toBeGreaterThanOrEqual(inner.left - 0.01)
    expect(ring.right).toBeLessThanOrEqual(inner.right + 0.01)
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('body[data-target-mode]')).toHaveCount(0)
})
