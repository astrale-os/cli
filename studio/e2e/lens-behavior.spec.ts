import type { HandlerLink, StudioSchemaBundle } from '@shared/contracts/schema'

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import {
  expect,
  FIXTURE_ID,
  indexRow,
  inspector,
  lensButton,
  openSchema,
  sceneBox,
  sceneCanvas,
  test,
  type Locator,
  type Page,
} from './test'

/**
 * Behavior answers "what can happen": the Integrations it calls, the functions that run, and the
 * graph they change, as three bands. At rest every Class a function changes carries
 * its verb tallies, and one ribbon runs from each module to each thing its functions reach.
 * Selecting a function opens its module: its mutations, and what each changes, light up.
 *
 * The fixture declares the source this lens reads: `actions/invoice.ts` (two handlers, one
 * acting with the caller's rights, the other with the Domain's, and an error one declares),
 * `mutations/invoice.ts` (their effects), `integrations/ledger.ts`, `integrations/mail.ts` and
 * `integrations/archive.ts` (one operation each) and the Providers its runtime binds to them, all
 * fictional: `providers/acme-ledger.ts`, which declares no icon, `providers/pigeon-post.ts`, which
 * does, and the two of `providers/archives.ts` its build picks the archive's among.
 *
 * With `STUDIO_E2E_SHOTS` set to a folder, the Integration states are saved there, in the light
 * and the dark.
 */

const SHOTS = process.env.STUDIO_E2E_SHOTS
const THEMES = ['light', 'dark'] as const

/** The page as it stands, in the light and the dark. */
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

/** One drawn line, by the mark it draws (`uses:…`, `call:…`, `change:…`). */
const linkMark = (page: Page, mark: string) =>
  sceneCanvas(page).locator(`g.scene-link[data-link-mark="${mark}"]`)

/** What each ribbon on screen says, by its accessible title. */
const ribbonTitles = (page: Page) =>
  sceneCanvas(page)
    .locator('g.scene-ribbon:not([data-hidden]) > title')
    .evaluateAll((titles) => titles.map((title) => title.textContent ?? ''))

/** The fixture's bundle as `change` leaves it, wherever Studio asks for it. */
async function standIn(page: Page, change: (bundle: StudioSchemaBundle) => void): Promise<void> {
  await page.route(
    (url) =>
      url.pathname === `/api/domain/${encodeURIComponent(FIXTURE_ID)}/bundle` ||
      url.pathname === `/api/domain/${FIXTURE_ID}/bundle`,
    async (route) => {
      const response = await route.fetch()
      const bundle = (await response.json()) as StudioSchemaBundle
      change(bundle)
      await route.fulfill({ response, json: bundle })
    },
  )
}

test('switching lens keeps the selection; Behavior draws its bands, tallies and ribbons', async ({
  page,
}) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  await expect(sceneBox(page, 'class.Invoice')).toHaveAttribute('data-selected', 'true')

  await lensButton(page, 'behavior').click()
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
  // the same Invoice, selected on the new scene and read in the Inspector
  await expect(sceneBox(page, 'class.Invoice')).toHaveAttribute('data-selected', 'true')
  await expect(inspector(page)).toHaveAttribute('data-inspector-lens', 'behavior')
  await expect(inspector(page).getByRole('heading', { name: 'Invoice', exact: true })).toBeVisible()

  const bands = sceneCanvas(page).locator('.scene-band')
  await expect(bands).toHaveCount(3)
  await expect(bands.nth(0)).toHaveText(/^integrations$/i)
  await expect(bands.nth(1)).toHaveText(/functions/i)
  await expect(bands.nth(2)).toHaveText(/^graph$/i)

  // the keyboard reaches the same lenses, and the selection rides along both ways
  await page.keyboard.press('1')
  await expect(lensButton(page, 'structure')).toHaveAttribute('aria-pressed', 'true')
  await expect(sceneBox(page, 'class.Invoice')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('2')
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')

  // unselect, so the scene shows its resting state
  await page.keyboard.press('Escape')
  await expect(sceneBox(page, 'class.Invoice')).not.toHaveAttribute('data-selected', 'true')

  // each changed Class says by what, counted
  await expect(
    sceneBox(page, 'class.Invoice').locator('.scene-box-tally[title="updated by 2"]'),
  ).toBeVisible()
  await expect(
    sceneBox(page, 'class.Payment').locator('.scene-box-tally[title="created by 1"]'),
  ).toBeVisible()
  // an Integration leads with the Provider its runtime declares, its contract under it
  const ledger = sceneBox(page, 'integration.ledger')
  await expect(ledger.locator('.scene-box-title')).toHaveText('Acme Ledger')
  await expect(ledger.locator('.scene-box-subtitle')).toHaveText('Ledger')
  // the Classes nothing changes are not drawn
  await expect(sceneBox(page, 'class.Team')).toHaveCount(0)

  // at rest: one ribbon per module and target, nothing drawn twice; the Edge a mutation writes
  // between a Payment it creates and an Invoice it does not is the Invoice's to draw
  await expect
    .poll(() => ribbonTitles(page))
    .toEqual(
      expect.arrayContaining([
        'Billing → Invoice · updates 1 · links 1',
        'Billing → Payment · creates 1',
        'Billing → Acme Ledger · may repeat 1',
        'Schema → Invoice · updates 1',
      ]),
    )
  const pairs = (await ribbonTitles(page)).map((title) => title.split(' · ')[0])
  expect(new Set(pairs).size).toBe(pairs.length)
})

/*
 * An Integration leads with the Provider its runtime declares, marked by its initials, its
 * contract under it; its page sums it up at a glance: its operations as rows, each with what
 * another attempt may do and the functions that call it as chips, then the Provider by its name
 * and what it is. Its key, id and paths wait, folded, for whoever asks. A call to it reads the
 * same wherever it is listed.
 */
test('an Integration leads with its declared Provider, its contract under it, and opens who calls it', async ({
  page,
}) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const card = sceneBox(page, 'integration.ledger')
  await expect(card.locator('.scene-box-title')).toHaveText('Acme Ledger')
  await expect(card.locator('.scene-box-subtitle')).toHaveText('Ledger')
  await expect(card.locator('[data-provider-mark]')).toHaveAttribute('data-provider-mark', 'AL')
  // its name says what backs it: no badge says it again
  await expect(card.locator('[data-badge="Acme Ledger"]')).toHaveCount(0)
  // what its Provider's code calls is not read: said so, never left as nothing
  await expect(card.locator('[data-badge="calls: can’t tell"]')).toBeVisible()
  const row = indexRow(page, 'integration.ledger')
  await expect(row).toContainText('Acme Ledger')
  await expect(row).toContainText('Ledger')
  await expect(row.locator('[data-provider-mark]')).toBeVisible()

  await row.click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'Acme Ledger', exact: true })).toBeVisible()
  await expect(read.locator('[data-title-kicker] [data-provider]')).toHaveText('Ledger')
  await expect(read.locator('[data-title-icon] [data-provider-mark]')).toHaveText('AL')
  // the Provider as a block: its name, and what its declaration's doc says it is
  const provider = read.locator('[data-integration-provider="Acme Ledger"]')
  await expect(provider).toContainText('Acme Ledger')
  await expect(provider).toContainText('the fictional accounting service')
  await expect(provider.locator('[data-provider-calls="unread"]')).toContainText('Calls not read')
  // its callers counted, and the rules that guard it in a few words
  await expect(read.locator('[data-integration-operations] h3')).toContainText('1 caller')
  await expect(read.locator('[data-lens-switch="rules"]')).toContainText(
    'Guarded by its caller’s rule',
  )
  // no id and no path at first glance: they wait under Details, shut
  await expect(read).not.toContainText('studio-demo.ledger')
  await expect(read).not.toContainText('integrations/ledger.ts')
  await expect(read).not.toContainText('acme-ledger')
  await shot(page, 'integration')
  await read.locator('[data-integration-details]').getByRole('button', { name: 'Details' }).click()
  await expect(read).toContainText('studio-demo.ledger')
  await expect(read).toContainText('acme-ledger')
  await expect(read).toContainText('providers/acme-ledger.ts')

  const record = read.locator('[data-integration-operation="record"]')
  await expect(record.locator('[data-retry="unsafe"]')).toHaveText('may repeat')
  await expect(record.locator('[data-callable-chip]')).toHaveCount(1)
  await record.locator('[data-inspector-link="function.Invoice.settle"]').click()
  await expect(read.getByRole('heading', { name: 'Invoice.settle', exact: true })).toBeVisible()
  const call = read.locator('[data-inspector-calls] [data-integration-call]')
  await expect(call).toHaveAttribute('data-integration-call', 'Acme Ledger · record · Ledger')
  // a mark at a line's height has room for one initial
  await expect(call.locator('[data-provider-mark]')).toHaveText('A')
  await shot(page, 'integration-call')
})

/** How a Provider's mark is drawn: by its icon, as an image or in the text's ink, or not. */
const drawnBy = (mark: Locator) =>
  mark.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      mark: element.getAttribute('data-provider-mark'),
      icon: element.getAttribute('data-provider-icon'),
      // an image of the icon, its pixels decoded; or a mask of it, painted in the text's ink
      painted:
        element instanceof HTMLImageElement
          ? element.complete && element.naturalWidth > 0
          : style.maskImage.startsWith('url("data:image/svg+xml'),
      ink: style.backgroundColor,
      width: element.getBoundingClientRect().width,
      // the icon is never markup in the page
      markup: element.querySelectorAll('*').length,
    }
  })

/*
 * A Provider that declares an icon is drawn by it wherever its mark stands: its card, its Index
 * row, its page's title and each call to it, at each size crisp, in its own colours. One that
 * declares none keeps its initials. The fixture's Pigeon Post declares one, Acme Ledger none.
 */
test('a Provider’s icon stands for it wherever its mark does; one that declares none keeps its initials', async ({
  page,
}) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const card = sceneBox(page, 'integration.mail')
  await expect(card.locator('.scene-box-title')).toHaveText('Pigeon Post')
  await expect(card.locator('.scene-box-subtitle')).toHaveText('Mail')
  await expect
    .poll(() => drawnBy(card.locator('[data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, markup: 0 })
  await expect(sceneBox(page, 'integration.ledger').locator('[data-provider-mark]')).toHaveText(
    'AL',
  )
  const row = indexRow(page, 'integration.mail')
  await expect(row).toContainText('Pigeon Post')
  await expect
    .poll(() => drawnBy(row.locator('[data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true })
  await expect(
    indexRow(page, 'integration.ledger').locator('[data-provider-mark="icon"]'),
  ).toHaveCount(0)

  await row.click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'Pigeon Post', exact: true })).toBeVisible()
  await expect
    .poll(() => drawnBy(read.locator('[data-title-icon] [data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, width: 36 })
  await expect(read.locator('[data-integration-operation="send"] [data-retry="keyed"]')).toHaveText(
    'once per key',
  )
  await shot(page, 'provider-icon')

  // a call to it, at a line's height
  await read.locator('[data-inspector-link="function.reconcileInvoice"]').click()
  await expect(read.getByRole('heading', { name: 'reconcileInvoice', exact: true })).toBeVisible()
  const call = read.locator(
    '[data-inspector-calls] [data-integration-call="Pigeon Post · send · Mail"]',
  )
  await expect
    .poll(() => drawnBy(call.locator('[data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, width: 16 })
  await shot(page, 'provider-icon-call')
})

/*
 * An icon in one ink, `currentColor` or black and no colour of its own, is drawn in the text's,
 * so it reads on the light and the dark; and an icon is an image, never markup: what it would run
 * runs nothing. The server admits only icons that run nothing, so both are stood in for here.
 */
test('an icon in one ink is drawn in the text’s, in the light and the dark; an icon never runs', async ({
  page,
}) => {
  const INK =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/></svg>'
  const RUNS =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="top.ranIcon = true"><script>top.ranIcon = true</script><rect width="24" height="24" rx="6" fill="#e11d48"/></svg>'
  await standIn(page, (bundle) => {
    const icons: Record<string, string> = { ledger: INK, mail: RUNS }
    for (const integration of bundle.overlay.integrations) {
      const icon = icons[integration.key]
      const [only] = integration.providers ?? []
      if (icon !== undefined && only) only.icon = icon
    }
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const mark = sceneBox(page, 'integration.ledger').locator('[data-provider-mark]')
  await expect
    .poll(() => drawnBy(mark))
    .toMatchObject({ mark: 'icon', icon: 'ink', painted: true, markup: 0 })
  const text = () =>
    sceneBox(page, 'integration.ledger')
      .locator('.scene-box-title')
      .evaluate((title) => getComputedStyle(title).color)
  const light = (await drawnBy(mark)).ink
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(async () => (await drawnBy(mark)).ink).not.toBe(light)
  // the ink of the text beside it
  expect((await drawnBy(mark)).ink).toBe(await text())
  await page.emulateMedia({ colorScheme: 'light' })
  expect((await drawnBy(mark)).ink).toBe(await text())
  await shot(page, 'provider-icon-ink')

  const runs = sceneBox(page, 'integration.mail').locator('[data-provider-mark]')
  await expect
    .poll(() => drawnBy(runs))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, markup: 0 })
  expect(await page.evaluate(() => 'ranIcon' in window)).toBe(false)
  await expect(page.locator('[onload]')).toHaveCount(0)
})

/*
 * An Integration with a long description and several operations, each called by several
 * functions, still reads at a glance: one line of its description, the rest on intent; a row per
 * operation, its callers as chips; the callers counted once. The fixture's Ledger has one
 * operation and one caller, so its reading is widened here.
 */
test('an Integration with several operations sums them up, its description one line at rest', async ({
  page,
}) => {
  const doc =
    'The accounting ledger every Payment is recorded in. Each entry is final: a correction is a new entry, never an edit. Reads are free; writes are billed per entry.'
  await standIn(page, (bundle) => {
    const ledger = bundle.overlay.integrations.find((each) => each.key === 'ledger')!
    ledger.doc = doc
    ledger.operations = [
      ...(ledger.operations ?? []),
      { name: 'reverse', replay: ['keyed'] },
      { name: 'balance', replay: ['safe'] },
    ]
    const reaches: Record<string, string[]> = {
      settle: ['ledger.reverse'],
      reconcileInvoice: ['ledger.record', 'ledger.reverse', 'ledger.balance'],
      syncPayments: ['ledger.record', 'ledger.balance'],
      exportLedger: ['ledger.balance'],
      checkDisputes: ['ledger.balance'],
    }
    const links = bundle.overlay.handlerLinks
    const handled = links.find((link) => link.method === 'reconcileInvoice')!
    // the functions the fixture leaves without a handler are given one that reaches the ledger
    for (const method of ['syncPayments', 'exportLedger', 'checkDisputes'])
      links.push({ ...handled, method, definitions: [], integrations: [], calls: [], sites: [] })
    for (const link of links) {
      const more = reaches[link.method]
      if (more !== undefined) link.integrations = [...(link.integrations ?? []), ...more]
    }
  })
  // tall enough for the whole page, its foot included
  await page.setViewportSize({ width: 1280, height: 960 })
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await indexRow(page, 'integration.ledger').click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'Acme Ledger', exact: true })).toBeVisible()

  // one line of its description at rest, the rest on intent
  const description = read.locator('[data-description-brief]')
  await expect(description).toHaveText('The accounting ledger every Payment is recorded in.')
  await expect(read).not.toContainText('Each entry is final')

  const operations = read.locator('[data-integration-operation]')
  await expect(operations).toHaveCount(3)
  await expect(read.locator('[data-integration-operations] h3')).toContainText('5 callers')
  await expect(
    read.locator('[data-integration-operation="reverse"] [data-retry="keyed"]'),
  ).toHaveText('once per key')
  // a safe operation wears no mark
  await expect(read.locator('[data-integration-operation="balance"] [data-retry]')).toHaveCount(0)
  await expect(
    read.locator('[data-integration-operation="balance"] [data-callable-chip]'),
  ).toHaveCount(4)
  await shot(page, 'integration-summary')

  await expect(read.locator('[data-lens-switch="rules"]')).toContainText(
    'Guarded by its 5 callers’ rules',
  )
  await read.getByRole('button', { name: 'More', exact: true }).click()
  await expect(description).toHaveText(doc)
  await read.locator('[data-integration-details]').getByRole('button', { name: 'Details' }).click()
  await expect(read).toContainText('studio-demo.ledger')
  await shot(page, 'integration-open')
})

/*
 * A Domain whose runtime declares no Provider, or whose behavior data predates the pairing, says
 * `provider unknown` wherever the Provider would stand, and never a guess from its key or files.
 * The fixture declares one, so the reading of a Domain built before the pairing is stood in for.
 */
test('an Integration no runtime declaration backs says provider unknown, never a guess', async ({
  page,
}) => {
  await standIn(page, (bundle) => {
    for (const integration of bundle.overlay.integrations) delete integration.providers
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  // its contract leads, `provider unknown` under it, its mark a quiet filler
  const card = sceneBox(page, 'integration.ledger')
  await expect(card.locator('.scene-box-title')).toHaveText('Ledger')
  await expect(card.locator('.scene-box-subtitle')).toHaveText('provider unknown')
  await expect(card.locator('[data-provider-mark]')).toHaveAttribute(
    'data-provider-mark',
    'unknown',
  )
  await expect(indexRow(page, 'integration.ledger')).toContainText('provider unknown')
  // its page says so where the Provider would stand, and why
  await indexRow(page, 'integration.ledger').click()
  await expect(inspector(page).getByRole('heading', { name: 'Ledger', exact: true })).toBeVisible()
  await expect(inspector(page).locator('[data-title-kicker]')).toHaveText('provider unknown')
  const provider = inspector(page).locator('[data-integration-provider=""]')
  await expect(provider).toContainText('Provider unknown')
  await expect(provider).toContainText('The runtime declares no Provider for it')
  // no Provider known, nothing more to say of what it calls
  await expect(provider.locator('[data-provider-calls]')).toHaveCount(0)
  await expect(card.locator('[data-badge="calls: can’t tell"]')).toHaveCount(0)
  await shot(page, 'integration-provider-unknown')
  await indexRow(page, 'function.Invoice.settle').click()
  const call = inspector(page).locator('[data-inspector-calls] [data-integration-call]')
  await expect(call).toHaveAttribute('data-integration-call', 'Ledger · record · provider unknown')
  await shot(page, 'integration-call-provider-unknown')
})

/*
 * The Index lists Integrations by the Provider that backs them: two one Provider backs stay apart
 * by their contracts, side by side; one the runtime picks among several for comes after them; one
 * no runtime declaration backs leads with its contract, says `provider unknown`, and comes last.
 * The fixture's Ledger, Mail and Archive are joined here by Ledger exports, which Acme Ledger backs
 * too, and Notifications, which nothing declares a Provider for.
 */
test('the Index lists Integrations by Provider: one Provider’s apart by contract, an unknown one last', async ({
  page,
}) => {
  await standIn(page, (bundle) => {
    const ledger = bundle.overlay.integrations.find((each) => each.key === 'ledger')!
    bundle.overlay.integrations.push(
      {
        key: 'ledgerExports',
        operations: [{ name: 'export', replay: ['safe'] }],
        ...(ledger.providers === undefined ? {} : { providers: ledger.providers }),
      },
      { key: 'notifications', operations: [{ name: 'send', replay: ['unsafe'] }] },
    )
    const reaches: Record<string, string[]> = {
      reconcileInvoice: ['ledgerExports.export'],
      settle: ['notifications.send'],
    }
    for (const link of bundle.overlay.handlerLinks) {
      const more = reaches[link.method]
      if (more !== undefined) link.integrations = [...(link.integrations ?? []), ...more]
    }
  })
  // tall enough for every card to read its subtitle
  await page.setViewportSize({ width: 1280, height: 960 })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  // by Provider in the Index: the two Acme Ledger backs, Pigeon Post's, the one picked among
  // several, then the unknown one
  const rows = page.locator('[data-index-row^="integration."]')
  await expect(rows).toHaveCount(5)
  expect(
    await rows.evaluateAll((each) => each.map((row) => row.getAttribute('data-index-row'))),
  ).toEqual([
    'integration.ledger',
    'integration.ledgerExports',
    'integration.mail',
    'integration.archive',
    'integration.notifications',
  ])
  await expect(rows.nth(0)).toContainText('Acme Ledger')
  await expect(rows.nth(1)).toContainText('Acme Ledger')
  await expect(rows.nth(1)).toContainText('Ledger exports')
  await expect(rows.nth(2)).toContainText('Pigeon Post')
  await expect(rows.nth(3)).toContainText('2 providers')
  await expect(rows.nth(4)).toContainText('Notifications')
  await expect(rows.nth(4)).toContainText('provider unknown')

  for (const [id, title, subtitle] of [
    ['integration.ledger', 'Acme Ledger', 'Ledger'],
    ['integration.ledgerExports', 'Acme Ledger', 'Ledger exports'],
    ['integration.mail', 'Pigeon Post', 'Mail'],
    ['integration.archive', 'Archive', '2 providers'],
    ['integration.notifications', 'Notifications', 'provider unknown'],
  ] as const) {
    await expect(sceneBox(page, id).locator('.scene-box-title')).toHaveText(title)
    await expect(sceneBox(page, id).locator('.scene-box-subtitle')).toHaveText(subtitle)
  }
  await shot(page, 'integration-providers')

  await rows.nth(1).click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'Acme Ledger', exact: true })).toBeVisible()
  await expect(read.locator('[data-title-kicker]')).toHaveText('Ledger exports')
  await shot(page, 'integration-providers-shared')
})

/** The fixture's Archive, as its bundle declares it. */
const archiveOf = (bundle: StudioSchemaBundle) =>
  bundle.overlay.integrations.find((each) => each.key === 'archive')!

/*
 * An Integration its runtime may run on several Providers, picked when its build runs, leads with
 * its contract and says how many; their marks stand stacked in one mark's room, the first ahead.
 * Its page lists each by its mark, its name and what it is, its code a click away. A Build never
 * says which one deploys. The fixture's Archive is kept by Cold Shelf or Vault Box, as its build
 * asks.
 */
test('an Integration with several candidate Providers stacks their marks and lists each on its page', async ({
  page,
}) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const card = sceneBox(page, 'integration.archive')
  await expect(card.locator('.scene-box-title')).toHaveText('Archive')
  await expect(card.locator('.scene-box-subtitle')).toHaveText('2 providers')
  // two marks in one mark's room: Cold Shelf's initials ahead, Vault Box's icon behind
  const stack = card.locator('[data-provider-marks="2"]')
  await expect(stack.locator('[data-provider-ahead]')).toHaveAttribute(
    'data-provider-ahead',
    'Cold Shelf',
  )
  await expect(stack.locator('[data-provider-ahead] [data-provider-mark]')).toHaveText('CS')
  await expect
    .poll(() => drawnBy(stack.locator('[data-provider-behind] [data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, markup: 0 })
  const one = await sceneBox(page, 'integration.mail').locator('[data-provider-mark]').boundingBox()
  const both = await stack.boundingBox()
  expect(Math.abs((both?.width ?? 0) - (one?.width ?? 0))).toBeLessThan(1)
  expect(Math.abs((both?.height ?? 0) - (one?.height ?? 0))).toBeLessThan(1)
  // a Build does not know which one deploys: none is marked
  await expect(card.locator('[data-provider-active]')).toHaveCount(0)
  await expect(card.locator('[data-badge="calls: can’t tell"]')).toBeVisible()

  const row = indexRow(page, 'integration.archive')
  await expect(row).toContainText('Archive')
  await expect(row).toContainText('2 providers')
  await expect(row.locator('[data-provider-marks="2"]')).toBeVisible()
  await expect(row).toHaveAttribute(
    'title',
    'Cold Shelf or Vault Box: the runtime picks one when it deploys',
  )

  await row.click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'Archive', exact: true })).toBeVisible()
  await expect(read.locator('[data-title-kicker] [data-provider]')).toHaveText('2 providers')
  await expect(read.locator('[data-title-icon] [data-provider-marks="2"]')).toBeVisible()
  // each one it may run on: its mark, its name, what it is, its code
  const providers = read.locator('[data-integration-provider="2 providers"]')
  await expect(providers.locator('h3')).toContainText('Providers')
  const candidates = providers.locator('[data-provider-candidate]')
  expect(
    await candidates.evaluateAll((each) =>
      each.map((one) => one.getAttribute('data-provider-candidate')),
    ),
  ).toEqual(['cold-shelf', 'vault-box'])
  await expect(candidates.nth(0)).toContainText('Cold Shelf')
  await expect(candidates.nth(0)).toContainText('keeps each reconciled Invoice for less')
  await expect(candidates.nth(0).locator('[data-provider-mark]')).toHaveText('CS')
  await expect(candidates.nth(1)).toContainText('Vault Box')
  await expect
    .poll(() => drawnBy(candidates.nth(1).locator('[data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, width: 24 })
  await expect(providers.locator('[data-provider-active]')).toHaveCount(0)
  await expect(providers.locator('[data-provider-calls="unread"]')).toContainText('Calls not read')
  // no path at first glance
  await expect(read).not.toContainText('providers/archives.ts')
  await shot(page, 'integration-providers-several')

  await candidates.nth(1).getByRole('button', { name: 'See Vault Box’s code' }).click()
  await expect(page.locator('[data-code-dialog] [data-code-mark]')).toBeInViewport()
  await expect(page.locator('[data-code-dialog]')).toContainText('Vault Box')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-code-dialog]')).toHaveCount(0)

  // each one's id and declaration, folded under Details
  await read.locator('[data-integration-details]').getByRole('button', { name: 'Details' }).click()
  await expect(read).toContainText('cold-shelf')
  await expect(read).toContainText('vault-box')
  await expect(read).toContainText('providers/archives.ts')

  // a call to it says how many, their marks stacked at a line's height
  await read.locator('[data-inspector-link="function.reconcileInvoice"]').click()
  await expect(read.getByRole('heading', { name: 'reconcileInvoice', exact: true })).toBeVisible()
  const call = read.locator(
    '[data-inspector-calls] [data-integration-call="Archive · keep · 2 providers"]',
  )
  await expect(call.locator('[data-provider-marks="2"]')).toBeVisible()
  await shot(page, 'integration-providers-several-call')
})

/*
 * Live reads which Provider the deployed runtime binds from what its deployment serves: that one
 * stands ahead of the stack and is marked active on the page, the others quieter. The fixture is
 * read in Build, so what a deployment would serve of it is stood in for.
 */
test('where its deployment says which Provider it runs on, that one stands ahead, marked active', async ({
  page,
}) => {
  await standIn(page, (bundle) => {
    for (const provider of archiveOf(bundle).providers ?? [])
      if (provider.id === 'vault-box') provider.active = true
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const stack = sceneBox(page, 'integration.archive').locator('[data-provider-marks="2"]')
  await expect(stack.locator('[data-provider-ahead]')).toHaveAttribute(
    'data-provider-ahead',
    'Vault Box',
  )
  await expect(stack.locator('[data-provider-active]')).toHaveCount(1)
  const row = indexRow(page, 'integration.archive')
  await expect(row).toHaveAttribute(
    'title',
    'Vault Box, as deployed. The runtime may pick Cold Shelf instead',
  )

  await row.click()
  const providers = inspector(page).locator('[data-integration-provider="2 providers"]')
  const active = providers.locator('[data-provider-active]')
  await expect(active).toHaveCount(1)
  await expect(active).toHaveAttribute('data-provider-candidate', 'vault-box')
  await expect(active).toContainText('active')
  await expect(providers.locator('[data-provider-candidate="cold-shelf"]')).not.toContainText(
    'active',
  )
  await shot(page, 'integration-providers-active')
})

/*
 * Where the reading cannot bound the Providers a runtime may bind, nothing is listed: the
 * Integration says `provider unknown`, as one nothing declares a Provider for does, and why on
 * hover.
 */
test('Providers the reading cannot bound are said unknown, the reason on hover', async ({
  page,
}) => {
  await standIn(page, (bundle) => {
    const archive = archiveOf(bundle)
    delete archive.providers
    archive.providersUnbounded = true
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const card = sceneBox(page, 'integration.archive')
  await expect(card.locator('.scene-box-title')).toHaveText('Archive')
  await expect(card.locator('.scene-box-subtitle')).toHaveText('provider unknown')
  await expect(card.locator('[data-provider-mark]')).toHaveAttribute(
    'data-provider-mark',
    'unknown',
  )
  const why = 'The runtime binds a Provider, but the reading cannot tell which'
  await expect(indexRow(page, 'integration.archive')).toHaveAttribute('title', why)
  await indexRow(page, 'integration.archive').click()
  const provider = inspector(page).locator('[data-integration-provider=""]')
  await expect(provider).toContainText('Provider unknown')
  await expect(provider).toContainText(why)
  await expect(provider.locator('[data-provider-candidate]')).toHaveCount(0)
  await shot(page, 'integration-providers-unbounded')
})

test('selecting a function opens what it runs: its mutation and what that changes', async ({
  page,
}) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await expect(sceneCanvas(page).locator('.scene-band')).toHaveCount(3)
  // the function's row in its module, by the width each of its texts takes
  const row = sceneCanvas(page).locator('.scene-box-row[data-select-id="function.Invoice.settle"]')
  const widths = () =>
    row
      .locator('.scene-box-row-label, .scene-box-row-detail')
      .evaluateAll((texts) => texts.map((text) => text.scrollWidth))
  const atRest = await widths()
  expect(atRest.length).toBeGreaterThan(0)

  await indexRow(page, 'function.Invoice.settle').click()
  await expect(indexRow(page, 'function.Invoice.settle')).toHaveAttribute('aria-selected', 'true')
  // selected, the row reads as it was measured: a highlight never widens its text
  await expect(row).toHaveAttribute('data-selected', 'true')
  expect(await widths()).toEqual(atRest)

  // the mutation it runs is drawn, and it, its Classes and the integration it calls are lit
  const mutation = sceneBox(page, 'mutation.crm.invoice.settle')
  await expect(mutation).toBeVisible()
  for (const id of [
    'mutation.crm.invoice.settle',
    'class.Invoice',
    'class.Payment',
    'integration.ledger',
  ])
    await expect(sceneBox(page, id)).toHaveAttribute('data-emphasis', 'lit')
  // the resting ribbons give way to each line they bundled, lit
  for (const mark of [
    'uses:function.Invoice.settle:mutation.crm.invoice.settle',
    'call:function.Invoice.settle:ledger',
    'change:mutation.crm.invoice.settle:create:class.Payment',
    'change:mutation.crm.invoice.settle:update:class.Invoice',
  ])
    await expect(linkMark(page, mark)).toHaveAttribute('data-emphasis', 'lit')
  await expect.poll(() => ribbonTitles(page)).not.toContain('Billing → Payment · creates 1')

  // the Inspector reads the function: a line per Class it writes, its verbs in their tones, the
  // link the created Payment's; a line opens its writes in words and the mutation that writes them
  const changes = inspector(page).locator('[data-inspector-function-changes]')
  await expect(
    changes.locator('[data-writes-class="class.Invoice"] [data-write-verb="update"]'),
  ).toHaveText('updates')
  const payment = changes.locator('[data-writes-class="class.Payment"]')
  await expect(payment.locator('[data-write-verb="create"]')).toHaveText('creates')
  await expect(payment.locator('[data-write-verb="link"]')).toContainText('links')
  await expect(changes).not.toContainText('crm.invoice.settle')
  const opens = payment.getByRole('button', { name: 'Payment: creates, links 1' })
  await expect(opens).toHaveAttribute('aria-expanded', 'false')
  await opens.click()
  await expect(opens).toHaveAttribute('aria-expanded', 'true')
  await expect(payment).toContainText('links an Invoice to a Payment')
  // the mutation by its plain name, its Domain left out: never its id nor its file
  await expect(payment.locator('[data-writes-by]')).toHaveText('In invoice · settle')
  // its calls in one list: an Integration's reads as its Provider, the contract quieter, the
  // operation's retry mark last
  const call = inspector(page).locator('[data-inspector-calls] [data-integration-call]')
  await expect(call).toHaveAttribute('data-integration-call', 'Acme Ledger · record · Ledger')
  await expect(call.locator('[data-retry="unsafe"]')).toBeVisible()
  // no path and no id in the page: the handler's code is a button away
  await expect(inspector(page)).not.toContainText('actions/invoice.ts')
  await expect(inspector(page)).not.toContainText('crm.invoice.settle')
  await expect(inspector(page).locator('[data-code-open="actions/invoice.ts:18"]')).toBeVisible()
  // `Invoice.settle` says whose Method it is, its kicker what it runs as: neither is said again
  await expect(inspector(page).locator('[data-title-kicker]')).toHaveText(/^Method · Action$/i)
  await expect(inspector(page)).not.toContainText('An action')

  // a function is not Structure: that lens says so instead of drawing it
  await page.keyboard.press('1')
  await expect(inspector(page)).toContainText('Shown in Behavior')
})

test('a Function with no receiver reads like a method: the Class it works on, its contract, what it changes', async ({
  page,
}) => {
  await openSchema(page)
  await page.keyboard.press('2')
  await expect(sceneCanvas(page).locator('.scene-band')).toHaveCount(3)

  // bound by the Node its input accepts: it works on an Invoice, and changes one
  await indexRow(page, 'function.reconcileInvoice').click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'reconcileInvoice', exact: true })).toBeVisible()
  await expect(read).toContainText('Works on')
  await expect(read.locator('[data-inspector-link="class.Invoice"]').first()).toBeVisible()
  await expect(read.locator('[data-method-returns]')).toContainText('Yes / no')
  const changes = read.locator('[data-inspector-function-changes]')
  await expect(
    changes.locator('[data-writes-class="class.Invoice"] [data-write-verb="update"]'),
  ).toHaveText('updates')
  await expect(read).toContainText('Its contract admits anyone signed in')
  await expect(sceneBox(page, 'class.Invoice')).toHaveAttribute('data-emphasis', 'lit')

  // one that names no Class hangs off nothing: no Class to work on, nothing lit but its module
  await indexRow(page, 'function.exportLedger').click()
  await expect(read.getByRole('heading', { name: 'exportLedger', exact: true })).toBeVisible()
  await expect(read).not.toContainText('Works on')
  await expect(read.locator('[data-method-returns]')).toContainText('Stream of text')
  await expect(read).toContainText('Its contract admits everyone')
  await expect(sceneBox(page, 'class.Invoice')).not.toHaveAttribute('data-emphasis', 'lit')
})

test('a function that answers nothing says so as an empty input does', async ({ page }) => {
  // no function of the fixture answers nothing: `reconcileInvoice` is stood in for
  await standIn(page, (bundle) => {
    const reconcile = bundle.ir?.functions.reconcileInvoice
    if (reconcile) Object.assign(reconcile, { output: { mode: 'value', schema: {} } })
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await indexRow(page, 'function.reconcileInvoice').click()
  const returns = inspector(page).locator('[data-method-returns]')
  await expect(returns).toContainText('Nothing.')
  await expect(returns.locator('[data-value-mark]')).toHaveCount(0)
})

/*
 * A function may call a Method of another Domain. Behavior draws that Domain as one box outside
 * the open Domain's functions, the Methods called its rows, and the call at rest. The Method
 * called has a page: whose it is, what it takes and which functions here call it — what it does
 * is its own Domain's to say.
 *
 * No handler of the fixture calls into another Domain, so the server's reading of one is stood in
 * for: `Invoice.settle` calling the Kernel's `Identity.whoami`, a Method the fixture's Schema
 * already holds. How a handler's calls are read from its source is the server's tests'.
 */
test('a call into another Domain is drawn at rest, and the Method called has a page', async ({
  page,
}) => {
  const WHOAMI = 'kernel.astrale.ai:class.Identity.whoami'
  const CALLED = `function.${WHOAMI}`
  await standIn(page, (bundle) => {
    const settle = bundle.overlay.handlerLinks.find(
      (link) => link.owner === 'Invoice' && link.method === 'settle',
    )
    if (settle) settle.calls = [...(settle.calls ?? []), WHOAMI]
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  // the other Domain, in the Integrations band; its Method a row, listed under it
  await expect(sceneCanvas(page).locator('.scene-band').first()).toHaveText('Integrations')
  const row = sceneCanvas(page).locator(`.scene-box-row[data-select-id="${CALLED}"]`)
  await expect(row).toBeVisible()
  await expect(row).toContainText('whoami')
  await expect(indexRow(page, CALLED)).toBeVisible()
  // the call leaves the Domain: it is drawn before anything is selected
  await expect.poll(() => ribbonTitles(page)).toContain('Billing → Kernel · calls 1')

  // the Method's page: whose it is and who calls it here, not what it does
  await indexRow(page, CALLED).click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'Identity.whoami', exact: true })).toBeVisible()
  await expect(read.locator('[data-title-kicker]')).toHaveText(/^Method · Kernel$/i)
  await expect(read.locator('[data-function-domain="kernel.astrale.ai"]')).toContainText('Kernel')
  await expect(read.locator('[data-inspector-function-changes]')).toHaveCount(0)
  await expect(read).toContainText('Called by')

  // the caller names it by its Domain, and its line to it lights
  await read.locator('[data-callable-name="Invoice.settle"]').getByRole('button').click()
  await expect(indexRow(page, 'function.Invoice.settle')).toHaveAttribute('aria-selected', 'true')
  const call = read.locator(
    '[data-call="function"][data-call-key="kernel.astrale.ai:class.Identity.whoami"]',
  )
  await expect(call).toContainText('Identity.whoami · Kernel Domain')
  await expect(linkMark(page, `calls:function.Invoice.settle:${CALLED}`)).toHaveAttribute(
    'data-emphasis',
    'lit',
  )
})

/*
 * A function's calls read as one list, each marked as the Index marks what it names: an
 * Integration's operation, another function, then the Kernel's operations in words. No handler of
 * the fixture calls the Kernel or another Domain, so the server's reading of them is stood in for.
 */
test('a function’s calls read as one list: its Integrations, the functions, the Kernel', async ({
  page,
}) => {
  await standIn(page, (bundle) => {
    const settle = bundle.overlay.handlerLinks.find(
      (link) => link.owner === 'Invoice' && link.method === 'settle',
    )
    if (settle) {
      settle.calls = [...(settle.calls ?? []), 'kernel.astrale.ai:class.Identity.whoami']
      settle.kernelCalls = ['query', 'content.download']
    }
  })
  await openSchema(page)
  // a Class's writers, at rest: each function's name and icon under its verb, nothing more
  await sceneBox(page, 'class.Invoice').click()
  await lensButton(page, 'behavior').click()
  const read = inspector(page)
  await expect(read.locator('[data-inspector-changes] [data-changer]').first()).toBeVisible()
  await expect(read.locator('[data-inspector-changes] [data-row-details]')).toHaveCount(0)
  await shot(page, 'class-writers')

  await indexRow(page, 'function.Invoice.settle').click()
  await expect(read.getByRole('heading', { name: 'Invoice.settle', exact: true })).toBeVisible()
  const calls = read.locator('[data-inspector-calls] [data-call]')
  const kinds = await calls.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-call')))
  // each kind together, in this order
  expect(kinds.filter((kind, at) => kind !== kinds[at - 1])).toEqual([
    'integration',
    'function',
    'kernel',
  ])
  await expect(
    read.locator('[data-call="function"][data-call-key="kernel.astrale.ai:class.Identity.whoami"]'),
  ).toHaveText('Identity.whoami · Kernel Domain')
  await expect(read.locator('[data-call="kernel"]')).toHaveText([
    'Reads the graph · Kernel',
    'Downloads a file · Kernel',
  ])
  // no section of their own for the Integrations, no Kernel row of codes
  await expect(read.locator('[data-inspector-reaches]')).toHaveCount(0)
  await expect(read).not.toContainText('content.download')
  await shot(page, 'calls')

  // the handler's code, a button away
  await read.locator('[data-code-open="actions/invoice.ts:18"]').click()
  await expect(page.locator('[data-code-dialog] [data-code-mark]')).toBeInViewport()
  await shot(page, 'code')
})

/*
 * What runs is told by an icon before its name, in the Index as on the canvas, and a schedule
 * that starts it by a clock after it: the fixture's `syncPayments` runs durably, and a schedule
 * starts it every quarter hour.
 */
test('each function wears its kind, and a clock where a schedule starts it, in the Index and on the canvas', async ({
  page,
}) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await expect(sceneCanvas(page).locator('.scene-band')).toHaveCount(3)

  const drawn = (id: string) => sceneCanvas(page).locator(`.scene-box-row[data-select-id="${id}"]`)
  const marksOf = (id: string) =>
    Promise.all(
      [indexRow(page, id), drawn(id)].map((row) =>
        row
          .locator('[role="img"]')
          .evaluateAll((marks) =>
            marks
              .map((mark) =>
                mark.getAttribute('data-glyph') === 'schedule'
                  ? 'Scheduled'
                  : mark.getAttribute('aria-label'),
              )
              .filter((word) => /^(Action|Workflow|Scheduled)$/.test(word ?? '')),
          ),
      ),
    )
  const both = (...words: string[]) => [words, words]
  // an Action, by its handler; a Workflow, by its contract; one no handler was read for wears none
  await expect.poll(() => marksOf('function.Invoice.settle')).toEqual(both('Action'))
  await expect.poll(() => marksOf('function.syncPayments')).toEqual(both('Workflow', 'Scheduled'))
  await expect.poll(() => marksOf('function.exportLedger')).toEqual(both())
  // each says its word on hover
  await expect(
    drawn('function.syncPayments').getByTitle('Every 15 min · */15 * * * * · UTC'),
  ).toBeVisible()
  await expect(indexRow(page, 'function.syncPayments').getByTitle('Workflow')).toBeVisible()
})

test('the code opens on its line, read-only, and its path shows there alone', async ({ page }) => {
  await placeNone(page)
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await indexRow(page, 'function.Invoice.settle').click()
  // behavior data that places no call says nothing of whose rights a call acts with
  await expect(inspector(page).locator('[data-authority]')).toHaveCount(0)
  await inspector(page).locator('[data-code-open="actions/invoice.ts:18"]').click()

  const dialog = page.locator('[data-code-dialog]')
  await expect(dialog.getByRole('heading')).toHaveText('Invoice.settle')
  const path = dialog.locator('[data-code-path]')
  await expect(path).toHaveText('actions/invoice.ts:18')
  // the handler's line, marked and in view, its words coloured by kind
  const line = dialog.locator('[data-code-line="18"]')
  await expect(line).toHaveAttribute('data-code-mark', '')
  await expect(line).toContainText('export const settle')
  await expect(line).toBeInViewport()
  await expect(line.locator('.tok-keyword').first()).toHaveText('export')
  await expect(dialog.locator('[data-code-mark]')).toHaveCount(1)
  // and mark no call: the code is its highlighting alone
  await expect(dialog.locator('[data-code-site], [data-authority]')).toHaveCount(0)
  // read-only: nothing in it is editable
  await expect(dialog.locator('[contenteditable], textarea, input')).toHaveCount(0)

  // the owner's longest handler path, at the width that makes it wrap once: after a hyphen
  const lines = await path.evaluate((element: HTMLElement) => {
    element.textContent = 'functions/release-note/publish-release-note.ts:19'
    element.style.width = '40ch'
    const text = element.firstChild as Text
    const starts: number[] = [0]
    let top = Number.NaN
    for (let index = 0; index < text.length; index++) {
      const range = document.createRange()
      range.setStart(text, index)
      range.setEnd(text, index + 1)
      const y = range.getBoundingClientRect().top
      if (y > top + 1) starts.push(index)
      top = y
    }
    return starts.map((start, index) => text.data.slice(start, starts[index + 1]))
  })
  expect(lines).toEqual(['functions/release-note/publish-release-', 'note.ts:19'])

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

/** Where the fixture's handlers make each call, as the SDK's reading places them (behavior 1.2.0). */
const at = (line: number, column: number, endColumn: number) => ({
  file: 'actions/invoice.ts',
  line,
  column,
  endLine: line,
  endColumn,
})
const PLACED: Record<string, Pick<HandlerLink, 'sites' | 'errors'>> = {
  settle: {
    sites: [
      { ...at(19, 40, 73), kind: 'error', name: 'NOT_POSITIVE' },
      { ...at(20, 9, 100), kind: 'integration', name: 'ledger.record' },
      {
        ...at(22, 10, 66),
        kind: 'mutation',
        name: 'crm.invoice.settle',
        as: 'caller',
        authority: at(22, 51, 63),
      },
    ],
    errors: {
      NOT_POSITIVE: {
        message: 'A payment settles a positive amount.',
        file: 'actions/invoice.ts',
        line: 9,
      },
    },
  },
  reconcileInvoice: {
    sites: [
      { ...at(28, 9, 75), kind: 'integration', name: 'mail.send' },
      { ...at(29, 9, 78), kind: 'integration', name: 'archive.keep' },
      {
        ...at(30, 10, 68),
        kind: 'mutation',
        name: 'crm.invoice.reconcile',
        as: 'executor',
        authority: at(30, 51, 65),
      },
    ],
  },
}

/** The bundle the page reads, its handlers' links edited by `edit`. */
async function editLinks(page: Page, edit: (link: HandlerLink) => void): Promise<void> {
  await standIn(page, (bundle) => {
    for (const link of bundle.overlay.handlerLinks) edit(link)
  })
}

/** Behavior data read by an SDK older than behavior 1.2.0: it places no call. */
function placeNone(page: Page): Promise<void> {
  return editLinks(page, (link) => {
    delete link.sites
    delete link.errors
  })
}

test('the code marks each call where it is made, and says whose rights it acts with', async ({
  page,
  request,
}) => {
  // the CLI's SDK places each call the fixture's handlers make, and reads the errors they declare
  const bundle = (await (
    await request.get(`/api/domain/${encodeURIComponent(FIXTURE_ID)}/bundle`)
  ).json()) as StudioSchemaBundle
  for (const [method, placed] of Object.entries(PLACED))
    expect(bundle.overlay.handlerLinks.find((link) => link.method === method)).toMatchObject(placed)
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await indexRow(page, 'function.Invoice.settle').click()
  const read = inspector(page)
  await expect(read.getByRole('heading', { name: 'Invoice.settle', exact: true })).toBeVisible()
  // each write's line ends with whose rights it writes with, in a few words on hover
  const writes = read.locator('[data-inspector-function-changes] [data-writes-class]')
  await expect(writes.first().locator('[data-authorities]')).toHaveAttribute(
    'data-authorities',
    'caller',
  )
  await expect(writes.first().locator('[data-authority="caller"]')).toHaveAttribute(
    'title',
    'as the caller',
  )
  // an Integration's call says none
  await expect(read.locator('[data-call="integration"] [data-authority]')).toHaveCount(0)
  await shot(page, 'calls-authority')

  await read.locator('[data-code-open="actions/invoice.ts:18"]').click()
  const dialog = page.locator('[data-code-dialog]')
  const line = (number: number) => dialog.locator(`[data-code-line="${number}"]`)
  // settle's calls, each on its own line
  const lines = { error: 19, integration: 20, mutation: 22 }
  const site = (kind: keyof typeof lines) =>
    line(lines[kind]).locator(`.code-site[data-code-site="${kind}"]`)
  // each call is marked by its one word, in its kind's hue, and says what it is on hover
  await expect(site('error')).toHaveText('error')
  await expect(site('error')).toHaveAttribute('title', 'A payment settles a positive amount.')
  await expect(site('integration')).toHaveText('integrations')
  await expect(site('integration')).toHaveAttribute('title', 'Acme Ledger · Ledger')
  await expect(site('mutation')).toHaveText('mutate')
  // whose rights a write acts with is said on hover, after what it is, and drawn nowhere in the code
  await expect(site('mutation')).toHaveAttribute(
    'title',
    'invoice · settle · mutation\nas the caller',
  )
  await expect(dialog.locator('[data-authority]')).toHaveCount(0)
  // the rest of the call is the code as it is highlighted, unmarked
  await expect(line(19).locator('.code-site')).toHaveCount(1)
  await expect(line(19).locator('.tok-string')).toHaveText("'NOT_POSITIVE'")
  await expect(line(22).locator('.code-site .tok-string')).toHaveCount(0)
  // the keyword is coloured, not boxed nor underlined
  const looks = await site('mutation').evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      color: style.color,
      background: style.backgroundColor,
      shadow: style.boxShadow,
      underline: style.textDecorationColor,
      plain: getComputedStyle(element.parentElement!).color,
    }
  })
  expect(looks.color).not.toBe(looks.plain)
  expect(looks.background).toBe('rgba(0, 0, 0, 0)')
  expect(looks.shadow).toBe('none')
  expect(looks.underline).toBe('rgba(0, 0, 0, 0)')
  // a line that makes a call wears its icon in the margin; one that makes none, none
  await expect(line(22).locator('.code-site-icon')).toHaveAttribute('data-code-site', 'mutation')
  await expect(line(21).locator('.code-site-icon')).not.toHaveAttribute('data-code-site')
  await expect(line(21).locator('.code-site')).toHaveCount(0)
  await shot(page, 'code-marks')

  // a click opens what it names
  await site('mutation').click()
  await expect(dialog).toHaveCount(0)
  await expect(read.getByRole('heading', { name: 'invoice · settle', exact: true })).toBeVisible()

  // the other handler writes with the Domain's rights
  await indexRow(page, 'function.reconcileInvoice').click()
  await expect(
    read.locator('[data-inspector-function-changes] [data-authority="executor"]').first(),
  ).toHaveAttribute('title', "as the Domain · the caller's rules are not checked here")

  // what writes a Class: whose rights each writer writes with, behind its line
  await sceneBox(page, 'class.Invoice').click()
  const changer = read.locator('[data-inspector-changes] [data-changer="Invoice.settle"]').first()
  await expect(changer.locator('[data-authority]')).toHaveCount(0)
  await changer.getByRole('button', { name: 'Invoice.settle: how it makes the change' }).click()
  await expect(changer.locator('[data-changer-with] [data-authority="caller"]')).toBeVisible()
  await shot(page, 'writer-authority')
})

test('a mutation’s page reads by its plain name, its code a button away', async ({ page }) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  // a function selected opens its module, where its mutation is drawn
  await indexRow(page, 'function.Invoice.settle').click()
  await sceneBox(page, 'mutation.crm.invoice.settle').click()

  const read = inspector(page)
  await expect(read.locator('[data-title-kicker]')).toHaveText(/^Mutation$/i)
  await expect(read.getByRole('heading', { name: 'invoice · settle', exact: true })).toBeVisible()
  await expect(read).not.toContainText('crm.invoice.settle')
  await expect(read).not.toContainText('mutations/invoice.ts')
  await read.locator('[data-code-open="mutations/invoice.ts:4"]').click()
  const dialog = page.locator('[data-code-dialog]')
  await expect(dialog.locator('[data-code-path]')).toHaveText('mutations/invoice.ts:4')
  await expect(dialog.locator('[data-code-mark]').first()).toContainText("'crm.invoice.settle'")
})

/*
 * A read of another Domain's Class leaves the Domain: it is drawn at rest, as a call there is,
 * the card naming that Domain and counting its readers. The fixture's functions read none of
 * payments' Classes, so one Query that does is stood in for.
 */
test('a read of another Domain’s Class is drawn at rest, its card naming that Domain', async ({
  page,
}) => {
  const processor = 'payments.studio-demo.astrale.ai:class.PaymentProcessor'
  await standIn(page, (bundle) => {
    const at = { file: 'queries/processors.ts', line: 2 }
    bundle.overlay.definitions.push({
      kind: 'query',
      id: 'billing.processors',
      file: at.file,
      line: 1,
      classes: [processor],
      effects: [{ kind: 'read', class: processor, verb: 'where', role: 'root', ...at }],
    })
    const handled = bundle.overlay.handlerLinks.find((link) => link.method === 'reconcileInvoice')!
    handled.definitions = [...(handled.definitions ?? []), 'billing.processors']
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const card = sceneBox(page, `class.${processor}`)
  await expect(card.locator('.scene-box-title')).toHaveText('PaymentProcessor')
  await expect(card).toContainText('payments')
  await expect(card.locator('.scene-box-tally[title="read by 1"]')).toBeVisible()
  // the Domain's own reads still wait for the Reads option
  await expect(
    sceneBox(page, 'class.Invoice').locator('.scene-box-tally[title^="read by"]'),
  ).toHaveCount(0)
  await shot(page, 'read-abroad')
})
