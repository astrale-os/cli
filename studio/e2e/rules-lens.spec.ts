import {
  FIXTURE_ID,
  clippedText,
  expect,
  indexRail,
  indexRow,
  inspector,
  layoutRoute,
  lensButton,
  listedRows,
  openSchema,
  sceneBox,
  sceneCanvas,
  test,
  type Locator,
  type Page,
} from './test'

/**
 * Rules at the Schema level (DESIGN §6): the Structure map stays, relationships thin, and each
 * rule is read where it applies — a Class card lists its rule sites, the Inspector reads them as
 * sentences, who before what, and the Index lists the rules themselves.
 *
 * The fixture writes one read and traverse Policy on Ticket (`mayReadTicket`: the caller is its
 * reporter), `read: true` on Message, a call rule on `Invoice.settle` (`mayManageInvoice` on the
 * Invoice) and a contract with no Policy of its own on `Invoice.remind`; Team writes only
 * `read: true`. `mayReadOpportunity` and `mayReadSubscription` guard the reads of their Classes,
 * so three Policies open alike: `may read …`. Ticket's update and delete check a Role
 * (`hasRole`), which the Index lists with the Policies no family holds.
 */

const ORIGIN = 'crm.studio-demo.astrale.ai'

/**
 * Where every card the map draws stands in the world, by id, none fading out of the lens left:
 * the camera moving changes none of it.
 */
const places = (page: Page) =>
  page
    .locator('.scene-world')
    .evaluate((world) =>
      Object.fromEntries(
        [...world.querySelectorAll<HTMLElement>('.scene-box[data-box-id]:not([data-leaving])')].map(
          (box) => [box.dataset.boxId, box.style.transform],
        ),
      ),
    )

/** Opens the Rules lens, and waits for its map: the canvas draws the last one until it is laid out. */
async function openRules(page: Page) {
  await openSchema(page)
  await page.keyboard.press('3')
  await expect(lensButton(page, 'rules')).toHaveAttribute('aria-pressed', 'true')
  await expect(sceneBox(page, 'rules.functions')).toBeVisible()
  await expect(sceneCanvas(page)).not.toHaveAttribute('data-laying-out', /.*/)
}

const rule = (page: Page, card: string, id: string) =>
  sceneBox(page, card).locator(`[data-rule-id="${id}"]`)

/**
 * A row's marks as the map draws them at its zoom: beside the row's phrase, or alone where the
 * map is too far out for phrases. The row holds both; one shows.
 */
const shownMarks = (row: Locator, marks: string) => row.locator(marks).filter({ visible: true })

/** A Policy's Index row, by its name: its id is `policy.<its Domain's key>:policy.<name>`. */
const policyRow = (page: Page, name: string) =>
  indexRail(page).locator(`[data-index-row^="policy."][data-index-row$=":policy.${name}"]`)

/** The band under the canvas a rule's walk and Figure stand on. */
const ruleStage = (page: Page) => page.getByTestId('rule-stage')

/** Selects a Class from its card's title, as the Rules Index lists rules, not Classes. */
const selectCard = async (page: Page, id: string) => {
  await sceneBox(page, id).locator('.scene-box-title').click()
  await expect(sceneBox(page, id)).toHaveAttribute('data-selected', 'true')
}

/** Zooms out until the canvas says `attribute`: rows as marks, or names too small to read. */
async function zoomOutTo(page: Page, attribute: 'data-glance' | 'data-tier', value: string) {
  const zoomOut = sceneCanvas(page).locator('[data-canvas-chrome] button[aria-label="Zoom out"]')
  await expect(async () => {
    if ((await sceneCanvas(page).getAttribute(attribute)) !== value) await zoomOut.click()
    await expect(sceneCanvas(page)).toHaveAttribute(attribute, value, { timeout: 500 })
  }).toPass()
}

test('Rules keeps the Structure map and reads each Class card’s rules, as marks when zoomed out (U1, U3, U4)', async ({
  page,
}) => {
  await openRules(page)
  // the map is Structure's: every Class still drawn
  for (const id of ['class.Ticket', 'class.Message', 'class.Team', 'class.Invoice'])
    await expect(sceneBox(page, id)).toBeVisible()
  // one row per operation, in order: reading, then writing, then the calls and the constraints
  const ops = await sceneBox(page, 'class.Ticket')
    .locator('.scene-rule[data-depth="0"]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-rule-op') ?? row.textContent))
  expect(ops.slice(0, 5)).toEqual(['read', 'traverse', 'create', 'update', 'delete'])
  // each row starts with whom it admits: a Policy's shield, read as what it asks — beside its
  // phrase, or alone where the map is too far out for phrases
  const ticket = rule(page, 'class.Ticket', 'class.Ticket#read')
  await expect(ticket).not.toHaveAttribute('data-unwritten', /.*/)
  await expect(shownMarks(ticket, '[data-rule-mark="policy"][data-rule-op="read"]')).toHaveCount(1)
  await expect(ticket.locator('.scene-rule-label')).toHaveText('read')
  await expect(ticket.locator('.scene-rule-text')).toContainText('you are its reporter')
  // the same rule on the next operation says so
  await expect(
    rule(page, 'class.Ticket', 'class.Ticket#traverse').locator('.scene-rule-text'),
  ).toHaveText('same as read')
  // where a Class writes nothing, the row says whom the Kernel admits, quietly, its mark drawn
  // hollow; the sentence is the row's own, on hover
  const team = rule(page, 'class.Team', 'class.Team#create')
  await expect(team).toHaveAttribute('data-unwritten', /.*/)
  await expect(team.locator('.scene-rule-text')).toHaveText('Owning Domain only')
  await expect(shownMarks(team, '.rule-mark[data-unwritten]')).toHaveCount(1)
  await team.hover()
  await expect(team).toHaveAttribute('data-hovered', /.*/)
  await expect(team).toHaveAttribute(
    'title',
    'Only Root, crm (its Domain) and holders of the create capability on Team may create one.',
  )
  // the Methods' call rules fold into one row, shut at rest
  const calls = rule(page, 'class.Invoice', 'class.Invoice#call')
  await expect(calls).toHaveAttribute('data-fold', 'shut')
  await expect(calls).toContainText('4 functions')
  // no row is cut in its middle: a row that does not fit ends with "…"
  const lines = await sceneCanvas(page).locator('.scene-rule-line').allTextContents()
  expect(lines.length).toBeGreaterThan(0)
  expect(lines.filter((line) => / … /.test(line))).toEqual([])

  // zoomed out, the phrases step back for marks, hollow where nothing is written (U3b)
  await page.mouse.move(0, 0)
  await zoomOutTo(page, 'data-glance', '')
  await expect(ticket.locator('.scene-rule-text')).toBeHidden()
  await expect(ticket.locator('.scene-rule-glance')).toBeVisible()
  await expect(
    sceneBox(page, 'class.Team')
      .locator('[data-rule-id][data-unwritten] .scene-rule-glance')
      .first(),
  ).toBeVisible()
  // a mark's words keep the tails of their letters
  expect(await clippedText(sceneCanvas(page).locator('.scene-glance-words'))).toEqual([])

  // a rule's walk says the name of each relationship it steps through, even far out, where it is
  // the only name drawn: "you are its reporter" walks RaisedBy
  await ticket.click()
  await expect(ticket).toHaveAttribute('data-lit', 'lit')
  await zoomOutTo(page, 'data-tier', 'far')
  const names = sceneCanvas(page).locator('.scene-labels .scene-label')
  await expect(names.filter({ hasText: 'RaisedBy' })).toBeVisible()
  await expect(names.filter({ hasNotText: 'RaisedBy' })).toHaveCount(0)
})

test('Rules reads what Behavior or the map selected: a function’s call rule, a Class’s rules as sentences (U1, U2, U3, U7)', async ({
  page,
}) => {
  await openSchema(page)
  await page.keyboard.press('2')
  await indexRow(page, 'function.Invoice.settle').click()
  await page.keyboard.press('3')
  await expect(lensButton(page, 'rules')).toHaveAttribute('aria-pressed', 'true')
  // the Inspector reads the function's own call rule
  const call = inspector(page).locator('[data-inspector-call]')
  await expect(call).toBeVisible()
  await expect(call).toContainText('mayManageInvoice')
  // on the map, the fold holding it is raised over the map — one row per rule, each naming the
  // functions it guards — and the function's row and its own name light
  const invoice = sceneBox(page, 'class.Invoice')
  await expect(invoice).toHaveAttribute('data-raised', 'true')
  const settle = rule(page, 'class.Invoice', 'class.Invoice.method.settle#call')
  await expect(settle).toHaveAttribute('data-lit', 'lit')
  await expect(settle.locator('[data-rule-name="function.Invoice.settle"]')).toHaveAttribute(
    'data-lit',
    'true',
  )
  await expect(invoice.locator('[data-rule-name="function.Invoice.remind"]')).not.toHaveAttribute(
    'data-lit',
    /.*/,
  )

  // the Class reads who may call each of its Methods, as its card does; a contract with no
  // Policy says who it admits, instead of showing nothing
  await selectCard(page, 'class.Invoice')
  await expect(inspector(page)).toHaveAttribute('data-inspector-lens', 'rules')
  const calls = inspector(page).locator('[data-inspector-calls]')
  await expect(calls.locator('[data-rule-fold-row]')).toHaveCount(4)
  for (const method of ['settle', 'remind', 'remindOverdue', 'search'])
    await expect(calls).toContainText(method)

  // a Class's rules read as sentences, who first, the Policy's name their detail
  await selectCard(page, 'class.Ticket')
  const who = inspector(page).locator('[data-rule-group="who"]')
  await expect(who.locator('[data-rule-site]')).not.toHaveCount(0)
  await expect(who).toContainText('You may read a ticket exactly when you are its reporter.')
  await expect(who.locator('[data-rule-policies]').first()).toContainText('mayReadTicket')
})

/**
 * A point of the canvas no card, link or control covers: somewhere a pan starts from. Found
 * from the `side` the pan leaves, so the hand stays on the canvas as it moves away from it.
 */
function barePoint(side: 'left' | 'right'): { x: number; y: number } {
  const canvas = document.querySelector('.scene-canvas')
  if (!canvas) throw new Error('no scene canvas on the page')
  const box = canvas.getBoundingClientRect()
  const taken =
    '.scene-box, .scene-link, .scene-ribbon, .scene-junction, [data-canvas-chrome], button'
  const [first, last, step] =
    side === 'left'
      ? [Math.ceil(box.left) + 8, box.right - 8, 6]
      : [Math.floor(box.right) - 8, box.left + 8, -6]
  for (let y = Math.ceil(box.top) + 60; y < box.bottom - 100; y += 6)
    for (let x = first; step > 0 ? x < last : x > last; x += step) {
      const el = document.elementFromPoint(x, y)
      if (el && canvas.contains(el) && !el.closest(taken)) return { x, y }
    }
  throw new Error('no bare canvas to grab')
}

/** Whether the centre of `id`'s row on `card` lies in the canvas, above the stage where it shows. */
const rowShows = async (page: Page, card: string, id: string) => {
  const pane = (await sceneCanvas(page).boundingBox())!
  const row = await rule(page, card, id).boundingBox()
  if (!row) return false
  const stage = await ruleStage(page).boundingBox()
  const bottom = Math.min(pane.y + pane.height, stage ? stage.y : Infinity)
  const x = row.x + row.width / 2
  const y = row.y + row.height / 2
  return x > pane.x && x < pane.x + pane.width && y > pane.y && y < bottom
}

/** Pans the map by hand until `id`'s row on `card` no longer shows. */
async function panAway(page: Page, card: string, id: string) {
  const pane = (await sceneCanvas(page).boundingBox())!
  const row = (await rule(page, card, id).boundingBox())!
  const away = row.x + row.width / 2 < pane.x + pane.width / 2 ? -1 : 1
  const side: 'left' | 'right' = away < 0 ? 'right' : 'left'
  for (let pans = 0; pans < 8 && (await rowShows(page, card, id)); pans++) {
    const from = await page.evaluate(barePoint, side)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + away * 280, from.y, { steps: 6 })
    await page.mouse.up()
  }
  expect(await rowShows(page, card, id)).toBe(false)
}

/*
 * The Index lists the rules: Policies whose names open alike as one family, each by what tells it
 * apart, then the Policies no family holds. Selecting one lights every place it applies, opening a
 * shut fold over the map without moving a card; places past the frame are pointed to from its edge.
 */
test('the Index lists the rules by family; selecting one lights every place it applies, even past the frame (U5, U6)', async ({
  page,
}) => {
  await openRules(page)
  const rested = await places(page)
  const family = indexRow(page, 'policies.may-read')
  await expect(family).toContainText('May read')
  await expect(indexRow(page, 'rules.who')).toContainText('Other Policies')
  // the family's Policies by what follows the opening, then the one no family holds, in words
  const policy = (name: string) => `policy.${ORIGIN}:policy.${name}`
  const listed = (await listedRows(page)).filter(
    (id) => id.startsWith('policy.') || id === 'policies.may-read' || id === 'rules.who',
  )
  expect(listed).toEqual([
    'policies.may-read',
    policy('mayReadOpportunity'),
    policy('mayReadSubscription'),
    policy('mayReadTicket'),
    'rules.who',
    policy('hasRole'),
    policy('mayManageInvoice'),
    policy('maySettleWith'),
  ])
  const name = (policy: string) => policyRow(page, policy).locator('[data-index-name]')
  await expect(name('mayReadOpportunity')).toHaveText('Opportunity')
  await expect(name('mayReadTicket')).toHaveText('Ticket')
  await expect(name('mayManageInvoice')).toHaveText('may manage Invoice')
  // its whole name in words is one hover away
  await expect(policyRow(page, 'mayReadTicket')).toHaveAttribute('title', 'may read Ticket')
  // each says in words what it decides, an operation in the same column on every row
  const mark = (policy: string, op: string) =>
    policyRow(page, policy).locator(`[data-op-mark="${op}"]`)
  await expect(mark('mayReadTicket', 'read')).toHaveAttribute('title', 'Decides who may read')
  await expect(mark('mayManageInvoice', 'call')).toHaveAttribute('title', 'Decides who may call')
  const left = async (policy: string, op: string) => (await mark(policy, op).boundingBox())!.x
  expect(await left('mayReadOpportunity', 'read')).toBe(await left('mayReadTicket', 'read'))

  // how many places one applies to waits for the pointer, or the selection
  const ticketPolicy = policyRow(page, 'mayReadTicket')
  const placesSaid = ticketPolicy.getByText('2 places', { exact: true })
  await expect(placesSaid).toHaveCSS('opacity', '0')
  await ticketPolicy.hover()
  await expect(placesSaid).toHaveCSS('opacity', '1')
  // a Policy whose places sit in a shut fold opens it over the map, and moves no card
  await policyRow(page, 'mayManageInvoice').click()
  await expect(sceneBox(page, 'class.Invoice')).toHaveAttribute('data-raised', 'true')
  await expect(rule(page, 'class.Invoice', 'class.Invoice.method.settle#call')).toHaveAttribute(
    'data-lit',
    'lit',
  )
  expect(await places(page)).toEqual(rested)

  await ticketPolicy.click()
  const ticket = rule(page, 'class.Ticket', 'class.Ticket#read')
  await expect(ticket).toHaveAttribute('data-lit', 'lit')
  await expect(sceneBox(page, 'class.Ticket')).toHaveAttribute('data-emphasis', 'lit')
  await expect(sceneBox(page, 'class.Team')).toHaveAttribute('data-emphasis', 'dim')
  const pointers = sceneCanvas(page).locator('[data-offframe]')
  await expect.poll(() => rowShows(page, 'class.Ticket', 'class.Ticket#read')).toBe(true)
  await expect(pointers).toHaveCount(0)
  // panned away, the edge it lies past says how many places, toward them
  await panAway(page, 'class.Ticket', 'class.Ticket#read')
  await expect(pointers).not.toHaveCount(0)
  await expect(pointers.first()).toHaveAttribute('data-offframe', /^(left|right)$/)
  await expect(pointers.first()).toContainText(/^\d+ places?$/)
  // each click shows the next, the rule still selected, until none is past the frame
  for (let clicks = 0; clicks < 4 && (await pointers.count()) > 0; clicks++) {
    await pointers.first().click()
    await expect(sceneCanvas(page)).not.toHaveAttribute('data-moving', /.*/)
    await page.waitForTimeout(400)
  }
  await expect(pointers).toHaveCount(0)
  await expect.poll(() => rowShows(page, 'class.Ticket', 'class.Ticket#read')).toBe(true)
  await expect(ticket).toHaveAttribute('data-lit', 'lit')
  // the Inspector's list of places does the same
  await panAway(page, 'class.Ticket', 'class.Ticket#read')
  await expect(pointers).not.toHaveCount(0)
  await inspector(page).locator('[data-place-jump="class.Ticket#read"]').click()
  await expect.poll(() => rowShows(page, 'class.Ticket', 'class.Ticket#read')).toBe(true)
  await expect(ticket).toHaveAttribute('data-lit', 'lit')

  // the family is a heading, nothing the Inspector reads: a click folds it
  await family.click()
  await expect(family).toHaveAttribute('aria-expanded', 'false')
  await expect(ticketPolicy).toBeHidden()
  await expect(page.getByText('Not in this Schema')).toHaveCount(0)
})

/*
 * A rule's page says what is written: a Policy, `true` or `false`, or nothing, which the Kernel's
 * default stands in for; its code opens where it is written. A rule that sits on several places
 * counts them once, in its heading.
 */
test('a rule’s page says what is written, left to the Kernel or not, and where (U3, U5)', async ({
  page,
}) => {
  await openRules(page)
  const kernel = page.locator('[data-rule-page-kernel]')
  const where = page.locator('[data-rule-page-where]')
  const code = page.locator('[data-code-dialog] [data-code-mark]')

  // Team writes `read: true`: whom it admits, and what is written, which is no default
  await rule(page, 'class.Team', 'class.Team#read').click()
  await expect(kernel).toContainText('Everyone')
  await expect(kernel).not.toContainText('default')
  await expect(kernel.locator('[data-rule-written="true"]')).toHaveText('written true')
  // how to write a rule stays shut until asked
  await expect(where.locator('pre')).toHaveCount(0)
  // the page's Code fact and the written `true` both open it
  await expect(page.locator('[data-code-open="schema/people/index.ts:31"]')).toHaveCount(2)
  await kernel.locator('[data-code-open="schema/people/index.ts:31"]').click()
  await expect(code).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(code).toHaveCount(0)

  // Team writes no create: the Kernel's default, said not written
  await rule(page, 'class.Team', 'class.Team#create').click()
  await expect(kernel).toContainText(/Owning Domain only\s*· default/)
  await expect(kernel.locator('[data-rule-written="none"]')).toHaveText('not written')
  await expect(kernel.locator('[data-rule-written="true"]')).toHaveCount(0)
  await where.getByRole('button', { name: 'How to write a rule' }).click()
  await expect(where.locator('pre')).toHaveText('policies: { create: () => SomePolicy }')
  await expect(where.locator('[data-code-open="schema/people/index.ts:30"]')).toBeVisible()

  // a Policy's code, from its page: every line it is written on is marked
  await policyRow(page, 'mayManageInvoice').click()
  await page.locator('[data-code-open="schema/billing/index.ts:22"]').click()
  await expect(code).toHaveCount(5)
  await expect(code.first()).toBeInViewport()
  await page.keyboard.press('Escape')

  // each place written `true` or `false` is a Global, named as code reads it: Allow first, then
  // Deny; one lights its place and opens its rule
  await expect(indexRow(page, 'rules.globals')).toContainText('Globals')
  const globals = indexRail(page).locator(
    '[data-index-row] [data-glyph="allow"], [data-index-row] [data-glyph="deny"]',
  )
  const marks = await globals.evaluateAll((els) => els.map((el) => el.getAttribute('data-glyph')))
  expect(marks).toEqual([...marks].sort())
  expect(new Set(marks)).toEqual(new Set(['allow', 'deny']))
  const team = indexRow(page, 'class.Team#read')
  await expect(team.locator('[data-index-name]')).toHaveText('Team.read')
  await expect(team.locator('[data-glyph="allow"]')).toBeVisible()
  const sync = indexRow(page, 'function.syncPayments#call')
  await expect(sync.locator('[data-index-name]')).toHaveText('syncPayments.call')
  await expect(sync.locator('[data-glyph="deny"]')).toBeVisible()
  await team.click()
  await expect(rule(page, 'class.Team', 'class.Team#read')).toHaveAttribute('data-lit', 'lit')
  await expect(rule(page, 'class.Team', 'class.Team#create')).not.toHaveAttribute('data-lit', 'lit')
  await expect(page.locator('[data-rule-page="site"]')).toHaveAttribute(
    'data-rule-site',
    'class.Team#read',
  )

  // a constraint counts its places once, in its Sits on heading
  await indexRail(page).locator('[data-index-row^="constraint."]').first().click()
  const constraint = page.locator('[data-rule-page="constraint"]')
  await expect(constraint.getByRole('heading', { name: /^Sits on \d+$/ })).toBeVisible()
  await expect(constraint).not.toContainText(/\d+ places?\b/)
})

test('a fold opened by hand is laid out, and kept in the layout record: across a reload, in another browser (U3c)', async ({
  page,
  browser,
  request,
}) => {
  await openRules(page)
  // at rest the map is a glance, rows read as marks; a selected card lands where they read
  await selectCard(page, 'class.Invoice')
  await expect(sceneCanvas(page)).not.toHaveAttribute('data-glance', /.*/)
  const toggle = sceneBox(page, 'class.Invoice').locator('[data-fold-toggle="class.Invoice#call"]')
  await toggle.click()
  const calls = rule(page, 'class.Invoice', 'class.Invoice#call')
  await expect(calls).toHaveAttribute('data-fold', 'open')
  await expect(calls).toHaveAttribute('data-kept', 'true')
  await expect(rule(page, 'class.Invoice', 'class.Invoice.method.settle#call')).toBeVisible()
  // laid out, not raised: no card lies over another
  await expect(sceneBox(page, 'class.Invoice')).not.toHaveAttribute('data-raised', /.*/)
  const overlaps = await page.locator('.scene-world').evaluate((world) => {
    const boxes = [...world.querySelectorAll<HTMLElement>('.scene-box[data-box-kind="node"]')]
      .filter((box) => !box.closest('[data-leaving]'))
      .map((box) => ({ id: box.dataset.boxId, rect: box.getBoundingClientRect() }))
    const pairs: string[] = []
    for (const [index, a] of boxes.entries())
      for (const b of boxes.slice(index + 1))
        if (
          a.rect.left < b.rect.right - 1 &&
          b.rect.left < a.rect.right - 1 &&
          a.rect.top < b.rect.bottom - 1 &&
          b.rect.top < a.rect.bottom - 1
        )
          pairs.push(`${a.id} × ${b.id}`)
    return pairs
  })
  expect(overlaps).toEqual([])

  // kept with the lens's arrangement, on disk, not in this browser
  const opened = async () => (await (await request.get(layoutRoute(FIXTURE_ID))).json()).opened
  await expect.poll(opened).toEqual({ rules: ['class.Invoice#call'] })
  await page.reload()
  await expect(lensButton(page, 'rules')).toHaveAttribute('aria-pressed', 'true', {
    timeout: 60_000,
  })
  await expect(calls).toHaveAttribute('data-fold', 'open')
  // a second browser, sharing nothing with the first, reads it open too
  const second = await browser.newContext({ baseURL: test.info().project.use.baseURL })
  const other = await second.newPage()
  await openRules(other)
  await expect(rule(other, 'class.Invoice', 'class.Invoice#call')).toHaveAttribute(
    'data-fold',
    'open',
  )
  await second.close()
  // shut, it is shut in the record every reader reads
  await selectCard(page, 'class.Invoice')
  await toggle.click()
  await expect(calls).not.toHaveAttribute('data-fold', 'open')
  await expect.poll(opened).toEqual({ rules: [] })
})

/*
 * A selected rule's walk stands on the stage under the canvas (E): numbered steps, the same
 * numbers on its Figure and on the map. The stage enlarges over the canvas and back, puts the
 * floating composer aside, and closes; closed, it stays closed across a reload.
 */
test('a rule’s walk stands on the stage under the canvas, which enlarges, closes, and stays as it was left (E)', async ({
  page,
}) => {
  await openRules(page)
  await policyRow(page, 'mayReadTicket').click()
  const stage = ruleStage(page)
  await expect(stage).toBeVisible()
  const rest = (await stage.boundingBox())!.height
  // the Inspector keeps the sentence; the walk and its Figure are the stage's
  await expect(inspector(page).locator('[data-policy-rule]')).toContainText('reporter')
  await expect(inspector(page).locator('[data-policy-rule] .vr-figure')).toHaveCount(0)
  const steps = stage.locator('[data-walk-step]')
  await expect(steps).toHaveText([/^1\s*Start at the Ticket$/, /^2\s*Follow \S+ to you$/])
  await expect(stage.locator('[data-figure-step]')).toHaveText(['1', '2'])
  const onMap = (step: number) =>
    sceneCanvas(page).locator(`.scene-step[data-step-number="${step}"]`)
  await expect(onMap(2)).toBeVisible()
  // the stage stands under the Inspector, never over it, and its Figure fits without a scroll
  const [panel, band] = [await inspector(page).boundingBox(), await stage.boundingBox()]
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(band!.y + 0.5)
  const frame = stage.locator('.studio-figure')
  await expect(frame).toHaveAttribute('data-figure-fit', 'fits')
  const host = frame.locator('.vr-figure-host')
  expect(await host.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)

  // pointing at a step stands its number out on the Figure and on the map
  await steps.nth(1).hover()
  await expect(steps.nth(1)).toHaveAttribute('data-pointed', '')
  await expect(stage.locator('[data-figure-step="2"]')).toHaveAttribute('data-pointed', '')
  await expect(onMap(2)).toHaveAttribute('data-pointed', '')
  await expect(onMap(1)).not.toHaveAttribute('data-pointed', /.*/)
  // the arrow keys step through, Esc lets go
  await page.mouse.move(0, 0)
  await stage.locator('[data-walk-steps]').focus()
  await page.keyboard.press('ArrowDown')
  await expect(steps.nth(0)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(steps.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(stage.locator('[data-figure-step="2"]')).toHaveAttribute('data-pointed', '')
  await page.keyboard.press('Escape')
  await expect(stage.locator('[data-walk-step][data-pointed]')).toHaveCount(0)
  await expect(policyRow(page, 'mayReadTicket')).toHaveAttribute('aria-selected', 'true')

  // the floating composer steps aside for the stage: neither covers the other, and the stage's
  // own button brings it back in one click; a click back on the stage puts it aside again
  const dock = page.getByTestId('agent-dock')
  await expect(dock).toBeHidden()
  await stage.locator('[data-agent-aside]').click()
  await expect(dock).toBeVisible()
  await expect(dock.locator('[data-agent-composer]')).toBeFocused()
  await stage.getByText('Walk', { exact: true }).click()
  await expect(dock).toBeHidden()
  // enlarged, it stands over the canvas; Esc puts it back before it lets go of the selection
  await stage.locator('[data-stage-enlarge]').click()
  await expect(stage).toHaveAttribute('data-enlarged', '')
  const canvas = (await sceneCanvas(page).boundingBox())!
  expect((await stage.boundingBox())!.height).toBeGreaterThanOrEqual(canvas.height - 0.5)
  await page.keyboard.press('Escape')
  await expect(stage).not.toHaveAttribute('data-enlarged', /.*/)
  expect((await stage.boundingBox())!.height).toBeCloseTo(rest, 0)
  await expect(policyRow(page, 'mayReadTicket')).toHaveAttribute('aria-selected', 'true')

  // a stage too narrow for the Figure: it scrolls, and says so from the edge under it
  await page.addStyleTag({ content: '[data-stage-figure] { max-width: 140px }' })
  await expect(frame).toHaveAttribute('data-figure-fit', 'scrolls')
  const more = frame.locator('[data-figure-more="right"]')
  await expect(more).toBeVisible()
  const [figure, under] = [await host.boundingBox(), await more.boundingBox()]
  expect(under!.y).toBeGreaterThanOrEqual(figure!.y + figure!.height)
  await more.click()
  await expect(frame.locator('[data-figure-more="left"]')).toBeVisible()
  expect(await host.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)

  // closed, the composer is back where it floats, the Inspector offers the stage again where the
  // walk stood, and a reload keeps it closed
  await stage.locator('[data-stage-close]').click()
  await expect(stage).toHaveCount(0)
  await expect(dock).toBeVisible()
  await expect(inspector(page).locator('[data-stage-open]')).toBeVisible()
  await page.reload()
  await openRules(page)
  await policyRow(page, 'mayReadTicket').click()
  await expect(inspector(page).locator('[data-stage-open]')).toBeVisible()
  await expect(stage).toHaveCount(0)
  await inspector(page).locator('[data-stage-open]').click()
  await expect(stage).toBeVisible()
  await expect(stage.locator('[data-walk-step]')).toHaveCount(2)
})
