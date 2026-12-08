import type { HandlerLink, StudioSchemaBundle } from '@shared/contracts/schema'

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import {
  expect,
  FIXTURE_ID,
  indexRow,
  inspector,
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
 * Behavior answers "what can happen": what reaches the Domain from outside and what it reaches
 * out to, the functions that run, and the graph they change, as three bands. At rest every Class a function changes carries
 * its verb tallies, and one ribbon runs from each module to each thing its functions reach.
 * Selecting a function opens its module: its mutations, and what each changes, light up.
 *
 * The fixture declares the source this lens reads: `actions/invoice.ts` (two handlers, one
 * acting with the caller's rights, the other with the Domain's, and an error one declares),
 * `mutations/invoice.ts` (their effects), `integrations/ledger.ts`, `integrations/mail.ts` and
 * `integrations/archive.ts` (one operation each) and the Providers its runtime binds to them, all
 * fictional: `providers/acme-ledger.ts`, which declares no icon and schedules a payout of Payments,
 * the Domain the fixture depends on, `providers/pigeon-post.ts`, which declares one, and the two of
 * `providers/archives.ts` its build picks the archive's among. Its View, built from `frontend/`,
 * releases a payout of Payments and reminds a customer of an invoice.
 *
 * With `STUDIO_E2E_SHOTS` set to a folder, the Integration states are saved there, in the light
 * and the dark.
 */

const SHOTS = process.env.STUDIO_E2E_SHOTS
const THEMES = ['light', 'dark'] as const

// tall enough for every card to read its subtitle and badges at rest, and a page its foot: the
// External column also holds the other Domain the Provider and the View call, and the Views
test.use({ viewport: { width: 1280, height: 960 } })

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

/** The fixture's Archive, as its bundle declares it. */
const archiveOf = (bundle: StudioSchemaBundle) =>
  bundle.overlay.integrations.find((each) => each.key === 'archive')!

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
  await expect(bands.nth(0)).toHaveText(/^external$/i)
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
 * An Integration leads with the Provider its runtime declares, marked by its icon or, where it
 * declares none, its initials, its contract under it; one its build picks among several Providers
 * for leads with its contract and how many, their marks stacked in one mark's room. The Index lists
 * Integrations by Provider: two one Provider backs side by side, apart by contract; one picked
 * among several after them; one no runtime declaration backs last. A page sums one up at a glance:
 * its operations as rows, each with what another attempt may do and its callers as chips, then the
 * Provider, or each candidate, by its name and what it is. Its key, id and paths wait, folded, for
 * whoever asks. A call to it reads the same wherever it is listed.
 *
 * The fixture's Ledger is Acme Ledger's, Mail is Pigeon Post's, Archive is Cold Shelf's or Vault
 * Box's. Stood in here: a long description and two more operations for the Ledger, called by more
 * functions; Ledger exports, which Acme Ledger backs too; and Notifications, which nothing
 * declares a Provider for.
 */
test('Integrations lead with their Provider’s mark, the Index lists them by Provider, and a page sums one up', async ({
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
    bundle.overlay.integrations.push(
      {
        key: 'ledgerExports',
        operations: [{ name: 'export', replay: ['safe'] }],
        ...(ledger.providers === undefined ? {} : { providers: ledger.providers }),
      },
      { key: 'notifications', operations: [{ name: 'send', replay: ['unsafe'] }] },
    )
    const reaches: Record<string, string[]> = {
      settle: ['ledger.reverse', 'notifications.send'],
      reconcileInvoice: [
        'ledger.record',
        'ledger.reverse',
        'ledger.balance',
        'ledgerExports.export',
      ],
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
  await openSchema(page)
  await lensButton(page, 'behavior').click()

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
  for (const [id, title, subtitle] of [
    ['integration.ledger', 'Acme Ledger', 'Ledger'],
    ['integration.ledgerExports', 'Acme Ledger', 'Ledger exports'],
    ['integration.mail', 'Pigeon Post', 'Mail'],
    ['integration.archive', 'Archive', '2 providers'],
    ['integration.notifications', 'Notifications', 'provider unknown'],
  ] as const) {
    await expect(sceneBox(page, id).locator('.scene-box-title')).toHaveText(title)
    await expect(sceneBox(page, id).locator('.scene-box-subtitle')).toHaveText(subtitle)
    await expect(indexRow(page, id)).toContainText(title)
    await expect(indexRow(page, id)).toContainText(subtitle)
  }

  // Acme Ledger declares no icon: its initials, and no badge says its name again; what its
  // Provider's code calls is counted beside who calls it, nothing it cannot tell
  const ledger = sceneBox(page, 'integration.ledger')
  await expect(ledger.locator('[data-provider-mark]')).toHaveAttribute('data-provider-mark', 'AL')
  await expect(ledger.locator('[data-provider-mark]')).toHaveText('AL')
  await expect(ledger.locator('[data-badge="Acme Ledger"]')).toHaveCount(0)
  await expect(ledger.locator('.scene-box-tally[title="calls 1"]')).toBeVisible()
  await expect(ledger.locator('[data-badge="calls: can’t tell"]')).toHaveCount(0)
  await expect(indexRow(page, 'integration.ledger').locator('[data-provider-mark]')).toBeVisible()
  await expect(
    indexRow(page, 'integration.ledger').locator('[data-provider-mark="icon"]'),
  ).toHaveCount(0)
  // Pigeon Post's icon stands for it, an image and never markup, on its card and its row
  const mail = sceneBox(page, 'integration.mail').locator('[data-provider-mark]')
  await expect
    .poll(() => drawnBy(mail))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, markup: 0 })
  await expect
    .poll(() => drawnBy(indexRow(page, 'integration.mail').locator('[data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true })
  // Archive's two in one mark's room: Cold Shelf's initials ahead, Vault Box's icon behind; a
  // Build does not know which one deploys, so none is marked
  const archive = sceneBox(page, 'integration.archive')
  const stack = archive.locator('[data-provider-marks="2"]')
  await expect(stack.locator('[data-provider-ahead]')).toHaveAttribute(
    'data-provider-ahead',
    'Cold Shelf',
  )
  await expect(stack.locator('[data-provider-ahead] [data-provider-mark]')).toHaveText('CS')
  await expect
    .poll(() => drawnBy(stack.locator('[data-provider-behind] [data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, markup: 0 })
  const [one, both] = [await mail.boundingBox(), await stack.boundingBox()]
  expect(Math.abs((both?.width ?? 0) - (one?.width ?? 0))).toBeLessThan(1)
  expect(Math.abs((both?.height ?? 0) - (one?.height ?? 0))).toBeLessThan(1)
  await expect(archive.locator('[data-provider-active]')).toHaveCount(0)
  // neither one's code calls a function: nothing to say of it
  await expect(archive.locator('[data-badge="calls: can’t tell"]')).toHaveCount(0)
  await expect(
    indexRow(page, 'integration.archive').locator('[data-provider-marks="2"]'),
  ).toBeVisible()
  await expect(indexRow(page, 'integration.archive')).toHaveAttribute(
    'title',
    'Cold Shelf or Vault Box: the runtime picks one when it deploys',
  )
  await shot(page, 'integration-providers')

  // the other Integration Acme Ledger backs reads apart by its contract
  const read = inspector(page)
  await indexRow(page, 'integration.ledgerExports').click()
  await expect(read.getByRole('heading', { name: 'Acme Ledger', exact: true })).toBeVisible()
  await expect(read.locator('[data-title-kicker]')).toHaveText('Ledger exports')

  // the Ledger's page: one line of its description at rest; a row per operation, what another
  // attempt may do marked and a safe one unmarked, its callers as chips and counted once
  await indexRow(page, 'integration.ledger').click()
  await expect(read.locator('[data-title-kicker] [data-provider]')).toHaveText('Ledger')
  await expect(read.locator('[data-title-icon] [data-provider-mark]')).toHaveText('AL')
  const description = read.locator('[data-description-brief]')
  await expect(description).toHaveText('The accounting ledger every Payment is recorded in.')
  await expect(read).not.toContainText('Each entry is final')
  await expect(read.locator('[data-integration-operation]')).toHaveCount(3)
  await expect(
    read.locator('[data-integration-operation="record"] [data-retry="unsafe"]'),
  ).toHaveText('may repeat')
  await expect(
    read.locator('[data-integration-operation="reverse"] [data-retry="keyed"]'),
  ).toHaveText('once per key')
  await expect(read.locator('[data-integration-operation="balance"] [data-retry]')).toHaveCount(0)
  await expect(
    read.locator('[data-integration-operation="balance"] [data-callable-chip]'),
  ).toHaveCount(4)
  await expect(read.locator('[data-integration-operations] h3')).toContainText('5 callers')
  await expect(read.locator('[data-lens-switch="rules"]')).toContainText(
    'Guarded by its 5 callers’ rules',
  )
  // the Provider as a block: its name, and what its declaration's doc says it is
  const provider = read.locator('[data-integration-provider="Acme Ledger"]')
  await expect(provider).toContainText('Acme Ledger')
  await expect(provider).toContainText('the fictional accounting service')
  // what its code calls, under it
  await expect(provider.locator('[data-provider-call]')).toHaveText([
    'Payout.schedule · Payments Domain',
  ])
  // no id and no path at first glance: they wait under Details, shut; the description on intent
  await expect(read).not.toContainText('studio-demo.ledger')
  await expect(read).not.toContainText('integrations/ledger.ts')
  await expect(read).not.toContainText('acme-ledger')
  await shot(page, 'integration')
  await read.getByRole('button', { name: 'More', exact: true }).click()
  await expect(description).toHaveText(doc)
  await read.locator('[data-integration-details]').getByRole('button', { name: 'Details' }).click()
  await expect(read).toContainText('studio-demo.ledger')
  await expect(read).toContainText('providers/acme-ledger.ts')
  await shot(page, 'integration-open')

  // a caller opens from its chip, and its call reads as the Provider, the operation, the
  // contract; a mark at a line's height has room for one initial
  await read
    .locator(
      '[data-integration-operation="record"] [data-inspector-link="function.Invoice.settle"]',
    )
    .click()
  await expect(read.getByRole('heading', { name: 'Invoice.settle', exact: true })).toBeVisible()
  await expect(
    read.locator(
      '[data-inspector-calls] [data-integration-call="Acme Ledger · record · Ledger"] [data-provider-mark]',
    ),
  ).toHaveText('A')
  await shot(page, 'integration-call')

  // Pigeon Post's page: its icon at the title's size, its one caller said in the singular
  await indexRow(page, 'integration.mail').click()
  await expect(read.getByRole('heading', { name: 'Pigeon Post', exact: true })).toBeVisible()
  await expect
    .poll(() => drawnBy(read.locator('[data-title-icon] [data-provider-mark]')))
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, width: 36 })
  await expect(read.locator('[data-integration-operations] h3')).toContainText('1 caller')
  await expect(read.locator('[data-lens-switch="rules"]')).toContainText(
    'Guarded by its caller’s rule',
  )
  await shot(page, 'provider-icon')

  // Archive's page lists each Provider it may run on: its mark, its name, what it is, its code
  await indexRow(page, 'integration.archive').click()
  await expect(read.getByRole('heading', { name: 'Archive', exact: true })).toBeVisible()
  await expect(read.locator('[data-title-kicker] [data-provider]')).toHaveText('2 providers')
  await expect(read.locator('[data-title-icon] [data-provider-marks="2"]')).toBeVisible()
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
  await expect(providers.locator('[data-provider-calls]')).toHaveCount(0)
  await expect(read).not.toContainText('providers/archives.ts')
  await shot(page, 'integration-providers-several')

  await candidates.nth(1).getByRole('button', { name: 'See Vault Box’s code' }).click()
  await expect(page.locator('[data-code-dialog] [data-code-mark]')).toBeInViewport()
  await expect(page.locator('[data-code-dialog]')).toContainText('Vault Box')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-code-dialog]')).toHaveCount(0)
  // each one's id and declaration, folded under Details
  await read.locator('[data-integration-details]').getByRole('button', { name: 'Details' }).click()
  for (const text of ['cold-shelf', 'vault-box', 'providers/archives.ts'])
    await expect(read).toContainText(text)

  // a call to each, at a line's height: Pigeon Post's icon; Archive's stack, saying how many
  await read.locator('[data-inspector-link="function.reconcileInvoice"]').click()
  await expect(read.getByRole('heading', { name: 'reconcileInvoice', exact: true })).toBeVisible()
  const calls = read.locator('[data-inspector-calls]')
  await expect
    .poll(() =>
      drawnBy(
        calls.locator('[data-integration-call="Pigeon Post · send · Mail"] [data-provider-mark]'),
      ),
    )
    .toMatchObject({ mark: 'icon', icon: 'own', painted: true, width: 16 })
  await expect(
    calls.locator(
      '[data-integration-call="Archive · keep · 2 providers"] [data-provider-marks="2"]',
    ),
  ).toBeVisible()
  await shot(page, 'integration-providers-several-call')
})

/*
 * An icon in one ink, `currentColor` or black and no colour of its own, is drawn in the text's,
 * so it reads on the light and the dark; and an icon is an image, never markup: what it would run
 * runs nothing. Live reads which Provider the deployed runtime binds from what its deployment
 * serves: that one stands ahead of the stack and is marked active on the page, the others quieter.
 * The server admits only icons that run nothing, and the fixture is read in Build, so all three
 * are stood in for.
 */
test('an icon in one ink is drawn in the text’s, an icon never runs, and the deployed Provider stands ahead', async ({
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
    for (const provider of archiveOf(bundle).providers ?? [])
      if (provider.id === 'vault-box') provider.active = true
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

  // the deployed one ahead of the stack, said so on hover, marked active on the page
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
 * Where no runtime declaration backs an Integration, or its behavior data predates the pairing,
 * or the reading cannot bound the Providers a runtime may bind, it says `provider unknown`
 * wherever the Provider would stand, and why, never a guess from its key or files. The fixture
 * declares them all, so the readings that cannot tell are stood in for.
 */
test('an Integration whose Provider cannot be told says provider unknown and why, never a guess', async ({
  page,
}) => {
  await standIn(page, (bundle) => {
    for (const integration of bundle.overlay.integrations) delete integration.providers
    archiveOf(bundle).providersUnbounded = true
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const read = inspector(page)
  for (const [id, title, why] of [
    ['integration.ledger', 'Ledger', 'The runtime declares no Provider for it'],
    [
      'integration.archive',
      'Archive',
      'The runtime binds a Provider, but the reading cannot tell which',
    ],
  ] as const) {
    // its contract leads, `provider unknown` under it, its mark a quiet filler
    const card = sceneBox(page, id)
    await expect(card.locator('.scene-box-title')).toHaveText(title)
    await expect(card.locator('.scene-box-subtitle')).toHaveText('provider unknown')
    await expect(card.locator('[data-provider-mark]')).toHaveAttribute(
      'data-provider-mark',
      'unknown',
    )
    await expect(indexRow(page, id)).toContainText('provider unknown')
    // its page says so where the Provider would stand, and why; nothing of what it calls, no
    // candidate listed
    await indexRow(page, id).click()
    await expect(read.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect(read.locator('[data-title-kicker]')).toHaveText('provider unknown')
    const provider = read.locator('[data-integration-provider=""]')
    await expect(provider).toContainText('Provider unknown')
    await expect(provider).toContainText(why)
    await expect(provider.locator('[data-provider-calls], [data-provider-candidate]')).toHaveCount(
      0,
    )
  }
  await expect(
    sceneBox(page, 'integration.ledger').locator('[data-badge="calls: can’t tell"]'),
  ).toHaveCount(0)
  await expect(indexRow(page, 'integration.archive')).toHaveAttribute(
    'title',
    'The runtime binds a Provider, but the reading cannot tell which',
  )
  await shot(page, 'integration-provider-unknown')
  await indexRow(page, 'function.Invoice.settle').click()
  await expect(read.locator('[data-inspector-calls] [data-integration-call]')).toHaveAttribute(
    'data-integration-call',
    'Ledger · record · provider unknown',
  )
})

/** The Methods of Payments the fixture's Acme Ledger and its View call. */
const SCHEDULE = 'payments.studio-demo.astrale.ai:class.Payout.schedule'
const RELEASE = 'payments.studio-demo.astrale.ai:class.Payout.release'

/*
 * A Provider's code, or a View's, may call a function of a Domain this one depends on: the call is
 * drawn at rest, from the Integration's card or from the View's row in the Views box, in the
 * External band and never among the functions. The Method called counts who calls it.
 * The Integration's page lists its Provider's calls, each a click from where its code makes it.
 * So is what a View calls among the Domain's own functions, one line per function: few enough
 * here to be drawn in full. The fixture's Acme Ledger schedules a payout of Payments; its Overview
 * releases one and reminds a customer of an invoice.
 */
test('what a Provider and a View call in another Domain is drawn at rest, each call a click from its code', async ({
  page,
}) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  // the Provider's call, from its Integration's card
  await expect(linkMark(page, `calls:integration.ledger:function.${SCHEDULE}`)).toHaveAttribute(
    'data-emphasis',
    'rest',
  )
  const scheduled = sceneCanvas(page).locator(
    `.scene-box-row[data-select-id="function.${SCHEDULE}"]`,
  )
  await expect(scheduled).toContainText('schedule')
  await expect(
    scheduled.locator('.scene-row-sign-text', { hasText: /^called by 1$/ }),
  ).toHaveAttribute('title', '1 Provider of this Domain calls it')
  // in the Index too, headed as the Domain it is: its icon, its name, a `Domain` tag
  const payments = indexRow(page, 'domain.payments.studio-demo.astrale.ai')
  await expect(payments).toContainText('Payments')
  await expect(payments.locator('[data-index-domain-tag]')).toHaveText('Domain')
  await expect(payments.locator('[data-domain-icon]')).toBeVisible()

  // the View's, from its row in the Views box, after the functions, in the Index too
  const view = sceneCanvas(page).locator('.scene-box-row[data-select-id="view.overview"]')
  await expect(view).toContainText('Overview')
  await expect(view.locator('.scene-row-sign-text')).toHaveText('calls 2')
  const views = sceneBox(page, 'views')
  await expect(views).toContainText('Views')
  await expect(views.locator('.scene-box-row[data-select-id="view.overview"]')).toBeVisible()
  await expect(
    sceneCanvas(page).locator('.scene-box[data-box-id^="module."] [data-select-id^="view."]'),
  ).toHaveCount(0)
  const viewCall = linkMark(page, `calls:view.overview:function.${RELEASE}`)
  await expect(viewCall).toHaveAttribute('data-emphasis', 'rest')
  // in the Views' hue, at rest as a trigger's line is in the Triggers'
  await expect(viewCall).toHaveAttribute('style', /--link-tone: var\(--color-schema-view\)/)
  await expect(viewCall).toHaveAttribute('data-verb', 'true')
  // and into the Functions column: a ribbon to the module of the function it calls here, at rest
  await expect.poll(() => ribbonTitles(page)).toContain('Views → Billing · calls 1')
  await expect(
    sceneCanvas(page).locator('g.scene-ribbon[data-ribbon-id="ribbon:module.billing|views"]'),
  ).toHaveAttribute('data-emphasis', 'rest')
  const rows = await listedRows(page)
  const lastFunction = Math.max(...rows.map((row, at) => (row.startsWith('function.') ? at : -1)))
  expect(rows.slice(lastFunction + 1, lastFunction + 3)).toEqual(['views', 'view.overview'])
  await shot(page, 'provider-view-calls')

  // the Provider's calls on its Integration's page, each a click from its code
  await indexRow(page, 'integration.ledger').click()
  const read = inspector(page)
  const call = read.locator(`[data-provider-call="${SCHEDULE}"]`)
  await expect(call).toContainText('Payout.schedule · Payments Domain')
  await call.getByRole('button', { name: 'See where Acme Ledger calls it' }).click()
  const site = page
    .locator('[data-code-dialog] [data-code-line="24"]')
    .locator('.code-site[data-code-site="call"]')
  await expect(site).toHaveText('invoke')
  await expect(site).toHaveAttribute('title', /^Payout\.schedule · Payments Domain\n/)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-code-dialog]')).toHaveCount(0)

  // each Method's page names who calls it
  await indexRow(page, `function.${SCHEDULE}`).click()
  await expect(read.getByRole('heading', { name: 'Payout.schedule', exact: true })).toBeVisible()
  await expect(read.locator('[data-called-by]')).toContainText('Acme Ledger')
  await indexRow(page, `function.${RELEASE}`).click()
  await expect(read.getByRole('heading', { name: 'Payout.release', exact: true })).toBeVisible()
  await expect(read.locator('[data-called-by]')).toContainText('Overview')
})

/*
 * Each external kind wears its own colour and solid mark on its header, so the four read
 * apart at a glance: the Triggers' clock, the Views' screen, the Providers' plug on an orange
 * frame, another Domain its own icon. Each other Domain whose Classes the graph holds frames them,
 * dashed, headed by its icon and its name: a `Domain` tag says it is one, the Kernel's frame needs
 * none. No handler of the fixture reads payments' Classes or the Kernel's, so a Query
 * `reconcileInvoice` runs is stood in, reading payments' `PaymentProcessor` and the Kernel's
 * `Identity`; the Kernel's reads, its own Domain's like, wait for the Reads option.
 */
test('each external kind wears its own mark, and another Domain’s Classes stand in its frame', async ({
  page,
}) => {
  const processor = 'payments.studio-demo.astrale.ai:class.PaymentProcessor'
  const identity = 'kernel.astrale.ai:class.Identity'
  await standIn(page, (bundle) => {
    const where = { file: 'queries/processors.ts', line: 2 }
    bundle.overlay.definitions.push({
      kind: 'query',
      id: 'billing.processors',
      file: where.file,
      line: 1,
      classes: [processor, identity],
      effects: [
        { kind: 'read', class: processor, verb: 'where', role: 'root', ...where },
        { kind: 'read', class: identity, verb: 'where', role: 'root', ...where },
      ],
    })
    const reconcile = bundle.overlay.handlerLinks.find(
      (link) => link.method === 'reconcileInvoice',
    )!
    reconcile.definitions = [...(reconcile.definitions ?? []), 'billing.processors']
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  // the left band's kinds, each its own mark
  for (const [id, glyph] of [
    ['triggers', 'schedule'],
    ['views', 'view'],
  ] as const) {
    const mark = sceneBox(page, id).locator('.scene-group-mark')
    await expect(mark).toHaveAttribute('data-glyph', glyph)
    await expect(mark).toHaveAttribute('data-solid-glyph', 'true')
  }
  const providers = sceneCanvas(page).locator('.scene-region[data-region-id="providers"]')
  await expect(providers).toHaveAttribute('data-framed', 'true')
  await expect(providers.locator('.scene-region-label')).toHaveText('Providers')
  await expect(providers.locator('.scene-group-mark')).toHaveAttribute('data-glyph', 'integration')
  const called = sceneBox(page, 'domain.payments.studio-demo.astrale.ai')
  await expect(called).toHaveAttribute('data-domain', 'true')
  await expect(called.locator('[data-domain-icon]')).toBeVisible()
  await expect(called).toContainText('Payments')

  // payments' Class, in its Domain's frame; the Kernel's not drawn yet
  const frame = (origin: string) =>
    sceneCanvas(page).locator(`.scene-region[data-region-id="domain.${origin}.classes"]`)
  const payments = frame('payments.studio-demo.astrale.ai')
  await expect(payments).toHaveAttribute('data-domain', 'true')
  await expect(payments.locator('.scene-region-label')).toHaveText('Payments')
  await expect(payments.locator('.scene-region-caption')).toHaveText('Domain')
  await expect(payments.locator('[data-domain-icon]')).toBeVisible()
  await expect(sceneBox(page, `class.${processor}`)).toBeVisible()
  await expect(frame('kernel.astrale.ai')).toHaveCount(0)
  await shot(page, 'external-marks')

  // with the reads, the Kernel's Class too, in the Kernel's frame, its mark and no tag
  await sceneCanvas(page).getByRole('button', { name: 'Reads', exact: true }).click()
  const kernel = frame('kernel.astrale.ai')
  await expect(kernel).toHaveAttribute('data-framed', 'true')
  await expect(kernel.locator('.scene-region-label')).toHaveText('Kernel')
  await expect(kernel.locator('[data-domain-icon="kernel"]')).toBeVisible()
  await expect(kernel.locator('.scene-region-caption')).toHaveCount(0)
  await expect(sceneBox(page, `class.${identity}`)).toBeVisible()
  await shot(page, 'domain-frames')
})

/*
 * Where a Provider's calls were not read (its deployment was built before they were recorded), or
 * where the reading cannot tell all of them, its card says `calls: can't tell` and its page a short
 * state, why on hover: never prose, never nothing. Both are stood in for.
 */
test('a Provider whose calls are not read, or not all told, says so in a few words, why on hover', async ({
  page,
}) => {
  const providerOf = (bundle: StudioSchemaBundle, key: string) =>
    bundle.overlay.integrations.find((each) => each.key === key)!.providers![0]!
  await standIn(page, (bundle) => {
    const ledger = providerOf(bundle, 'ledger')
    delete ledger.calls
    delete ledger.sites
    providerOf(bundle, 'mail').gaps = [
      { file: 'providers/pigeon-post.ts', line: 3, reason: 'calls a function it is handed' },
    ]
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  await expect(
    sceneBox(page, 'integration.ledger').locator('[data-badge="calls: can’t tell"]'),
  ).toHaveAttribute('title', /built before Provider calls were recorded/)
  await expect(
    sceneBox(page, 'integration.mail').locator('[data-badge="calls: can’t tell"]'),
  ).toHaveAttribute('title', 'calls a function it is handed')

  await indexRow(page, 'integration.ledger').click()
  const read = inspector(page)
  await expect(read.locator('[data-provider-calls="unread"]')).toHaveText('Calls not read')
  await indexRow(page, 'integration.mail').click()
  const untold = read.locator('[data-provider-calls-untold] [data-state-chip]')
  await expect(untold).toHaveText('Some calls unknown')
  await expect(untold).toHaveAttribute(
    'aria-label',
    'Some calls unknown. calls a function it is handed',
  )
  await shot(page, 'provider-calls-untold')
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

/*
 * A function selected opens its module: the mutation it runs, its Classes and the Integration it
 * calls light up, each resting ribbon giving way to the lines it bundled. Its page reads what it
 * changes, a line per Class, whose rights each write acts with, and its calls in one list; its
 * code is a button away, read-only, each call marked where it is made. A function with no receiver
 * reads like a method: the Class its input accepts, its contract, what it changes.
 */
test('a function selected opens what it runs; its page and its code read what it changes, calls and acts as', async ({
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
  await expect(sceneBox(page, 'mutation.crm.invoice.settle')).toBeVisible()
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
  const read = inspector(page)
  const changes = read.locator('[data-inspector-function-changes]')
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
  // each write's line ends with whose rights it writes with, in a few words on hover
  const writes = changes.locator('[data-writes-class]')
  await expect(writes.first().locator('[data-authorities]')).toHaveAttribute(
    'data-authorities',
    'caller',
  )
  await expect(writes.first().locator('[data-authority="caller"]')).toHaveAttribute(
    'title',
    'as the caller',
  )
  // its calls in one list: an Integration's reads as its Provider, the contract quieter, the
  // operation's retry mark last, and says no rights of its own
  const call = read.locator('[data-inspector-calls] [data-integration-call]')
  await expect(call).toHaveAttribute('data-integration-call', 'Acme Ledger · record · Ledger')
  await expect(call.locator('[data-retry="unsafe"]')).toBeVisible()
  await expect(read.locator('[data-call="integration"] [data-authority]')).toHaveCount(0)
  // no path and no id in the page: the handler's code is a button away
  await expect(read).not.toContainText('actions/invoice.ts')
  await expect(read).not.toContainText('crm.invoice.settle')
  // `Invoice.settle` says whose Method it is, its kicker what it runs as: neither is said again
  await expect(read.locator('[data-title-kicker]')).toHaveText(/^Method · Action$/i)
  await expect(read).not.toContainText('An action')
  await shot(page, 'calls-authority')

  // the code opens on the handler's line, marked and in view, its words coloured by kind, its path
  // shown there alone; read-only: nothing in it is editable
  await read.locator('[data-code-open="actions/invoice.ts:18"]').click()
  const dialog = page.locator('[data-code-dialog]')
  await expect(dialog.getByRole('heading')).toHaveText('Invoice.settle')
  const path = dialog.locator('[data-code-path]')
  await expect(path).toHaveText('actions/invoice.ts:18')
  const line = (number: number) => dialog.locator(`[data-code-line="${number}"]`)
  await expect(line(18)).toHaveAttribute('data-code-mark', '')
  await expect(line(18)).toContainText('export const settle')
  await expect(line(18)).toBeInViewport()
  await expect(line(18).locator('.tok-keyword').first()).toHaveText('export')
  await expect(dialog.locator('[data-code-mark]')).toHaveCount(1)
  await expect(dialog.locator('[contenteditable], textarea, input')).toHaveCount(0)
  // settle's calls, each on its own line, marked by its one word, in its kind's hue, and saying
  // what it is on hover
  const lines = { error: 19, integration: 20, mutation: 22 }
  const site = (kind: keyof typeof lines) =>
    line(lines[kind]).locator(`.code-site[data-code-site="${kind}"]`)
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

  // the owner's longest handler path, at the width that makes it wrap once: after a hyphen
  const wrapped = await path.evaluate((element: HTMLElement) => {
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
  expect(wrapped).toEqual(['functions/release-note/publish-release-', 'note.ts:19'])

  // a click on a call opens what it names: the mutation's page, by its plain name, its code a
  // button away
  await site('mutation').click()
  await expect(dialog).toHaveCount(0)
  await expect(read.getByRole('heading', { name: 'invoice · settle', exact: true })).toBeVisible()
  await expect(read.locator('[data-title-kicker]')).toHaveText(/^Mutation$/i)
  await expect(read).not.toContainText('crm.invoice.settle')
  await expect(read).not.toContainText('mutations/invoice.ts')
  await read.locator('[data-code-open="mutations/invoice.ts:4"]').click()
  await expect(dialog.locator('[data-code-path]')).toHaveText('mutations/invoice.ts:4')
  await expect(dialog.locator('[data-code-mark]').first()).toContainText("'crm.invoice.settle'")
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // a function with no receiver is bound by the Node its input accepts: it works on an Invoice, and
  // changes one, with the Domain's rights
  await indexRow(page, 'function.reconcileInvoice').click()
  await expect(read.getByRole('heading', { name: 'reconcileInvoice', exact: true })).toBeVisible()
  await expect(read).toContainText('Works on')
  await expect(read.locator('[data-inspector-link="class.Invoice"]').first()).toBeVisible()
  await expect(read.locator('[data-method-returns]')).toContainText('Yes / no')
  await expect(
    changes.locator('[data-writes-class="class.Invoice"] [data-write-verb="update"]'),
  ).toHaveText('updates')
  await expect(changes.locator('[data-authority="executor"]').first()).toHaveAttribute(
    'title',
    "as the Domain · the caller's rules are not checked here",
  )
  await expect(read).toContainText('Its contract admits anyone signed in')
  await expect(sceneBox(page, 'class.Invoice')).toHaveAttribute('data-emphasis', 'lit')
  // a precondition's words wrap beside its mark, never leaving it on a line of its own, at any width
  const precondition = read.locator('[data-precondition]').first()
  const markAlone = await precondition.evaluate((element: HTMLElement) => {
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
  expect(markAlone).toEqual([])

  // one that names no Class hangs off nothing: no Class to work on, nothing lit but its module
  await indexRow(page, 'function.exportLedger').click()
  await expect(read.getByRole('heading', { name: 'exportLedger', exact: true })).toBeVisible()
  await expect(read).not.toContainText('Works on')
  await expect(read.locator('[data-method-returns]')).toContainText('Stream of text')
  await expect(read).toContainText('Its contract admits everyone')
  await expect(sceneBox(page, 'class.Invoice')).not.toHaveAttribute('data-emphasis', 'lit')

  // a function is not Structure: that lens says so instead of drawing it
  await page.keyboard.press('1')
  await expect(read).toContainText('Shown in Behavior')
})

/*
 * What a function reaches past the Domain is drawn at rest. A call into another Domain's Method:
 * that Domain one box in the External band, the Method a row with a page of its own — whose it
 * is, what it takes and who calls it here; what it does is its own Domain's to say. A read of
 * another Domain's Class: its card in a frame of that Domain, dashed, headed by its icon and name,
 * counting its readers. A function's calls
 * read as one list, each marked as the Index marks what it names: an Integration's operation,
 * another function, then the Kernel's operations in words.
 *
 * No handler of the fixture calls into another Domain or the Kernel, reads one of payments'
 * Classes or answers nothing, so the server's reading of them is stood in for: `Invoice.settle`
 * calling the Kernel's `Identity.whoami` (a Method the fixture's Schema holds), `query` and
 * `content.download`; a Query `reconcileInvoice` runs reading payments' `PaymentProcessor`; and
 * `reconcileInvoice` answering nothing. The reading is an SDK's older than behavior 1.2.0, which
 * places no call. How a handler's calls are read from its source is the server's tests'.
 */
test('what a function reaches past the Domain is drawn at rest, and its calls read as one list', async ({
  page,
}) => {
  const WHOAMI = 'kernel.astrale.ai:class.Identity.whoami'
  const CALLED = `function.${WHOAMI}`
  const processor = 'payments.studio-demo.astrale.ai:class.PaymentProcessor'
  await standIn(page, (bundle) => {
    const links = bundle.overlay.handlerLinks
    for (const link of links) {
      delete link.sites
      delete link.errors
    }
    const settle = links.find((link) => link.owner === 'Invoice' && link.method === 'settle')!
    settle.calls = [...(settle.calls ?? []), WHOAMI]
    settle.kernelCalls = ['query', 'content.download']
    const where = { file: 'queries/processors.ts', line: 2 }
    bundle.overlay.definitions.push({
      kind: 'query',
      id: 'billing.processors',
      file: where.file,
      line: 1,
      classes: [processor],
      effects: [{ kind: 'read', class: processor, verb: 'where', role: 'root', ...where }],
    })
    const reconcile = links.find((link) => link.method === 'reconcileInvoice')!
    reconcile.definitions = [...(reconcile.definitions ?? []), 'billing.processors']
    const answers = bundle.ir?.functions.reconcileInvoice
    if (answers) Object.assign(answers, { output: { mode: 'value', schema: {} } })
  })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  // the other Domain, in the External band; its Method a row, listed under it
  await expect(sceneCanvas(page).locator('.scene-band').first()).toHaveText('External')
  const row = sceneCanvas(page).locator(`.scene-box-row[data-select-id="${CALLED}"]`)
  await expect(row).toBeVisible()
  await expect(row).toContainText('whoami')
  await expect(indexRow(page, CALLED)).toBeVisible()
  // the call leaves the Domain: it is drawn before anything is selected
  await expect.poll(() => ribbonTitles(page)).toContain('Billing → Kernel · calls 1')
  // so is the read: its card, in the frame of the other Domain, counts its readers; the Domain's
  // own reads still wait for the Reads option
  const read = sceneBox(page, `class.${processor}`)
  await expect(read.locator('.scene-box-title')).toHaveText('PaymentProcessor')
  await expect(read).not.toContainText('payments')
  await expect(read.locator('.scene-box-tally[title="read by 1"]')).toBeVisible()
  const abroad = sceneCanvas(page).locator(
    '.scene-region[data-region-id="domain.payments.studio-demo.astrale.ai.classes"]',
  )
  await expect(abroad).toHaveAttribute('data-domain', 'true')
  await expect(abroad).toHaveAttribute('data-framed', 'true')
  await expect(abroad.locator('.scene-region-label')).toHaveText('Payments')
  await expect(abroad.locator('.scene-region-caption')).toHaveText('Domain')
  await expect(abroad.locator('[data-domain-icon]')).toBeVisible()
  await expect(
    sceneBox(page, 'class.Invoice').locator('.scene-box-tally[title^="read by"]'),
  ).toHaveCount(0)
  await shot(page, 'read-abroad')

  // the Method's page: whose it is and who calls it here, not what it does
  await indexRow(page, CALLED).click()
  const panel = inspector(page)
  await expect(panel.getByRole('heading', { name: 'Identity.whoami', exact: true })).toBeVisible()
  await expect(panel.locator('[data-title-kicker]')).toHaveText(/^Method · Kernel$/i)
  await expect(panel.locator('[data-function-domain="kernel.astrale.ai"]')).toContainText('Kernel')
  await expect(panel.locator('[data-inspector-function-changes]')).toHaveCount(0)
  await expect(panel).toContainText('Called by')

  // the caller names it by its Domain, and its line to it lights
  await panel.locator('[data-callable-name="Invoice.settle"]').getByRole('button').click()
  await expect(indexRow(page, 'function.Invoice.settle')).toHaveAttribute('aria-selected', 'true')
  await expect(panel.locator(`[data-call="function"][data-call-key="${WHOAMI}"]`)).toHaveText(
    'Identity.whoami · Kernel Domain',
  )
  await expect(linkMark(page, `calls:function.Invoice.settle:${CALLED}`)).toHaveAttribute(
    'data-emphasis',
    'lit',
  )
  // its calls, each kind together, in this order; the Kernel's in words, no row of codes, and no
  // section of their own for the Integrations
  const kinds = await panel
    .locator('[data-inspector-calls] [data-call]')
    .evaluateAll((rows) => rows.map((each) => each.getAttribute('data-call')))
  expect(kinds.filter((kind, index) => kind !== kinds[index - 1])).toEqual([
    'integration',
    'function',
    'kernel',
  ])
  await expect(panel.locator('[data-call="kernel"]')).toHaveText([
    'Reads the graph · Kernel',
    'Downloads a file · Kernel',
  ])
  await expect(panel.locator('[data-inspector-reaches]')).toHaveCount(0)
  await expect(panel).not.toContainText('content.download')
  await shot(page, 'calls')
  // behavior data that places no call says nothing of whose rights a call acts with, and its
  // code is its highlighting alone, the handler's line marked
  await expect(panel.locator('[data-authority]')).toHaveCount(0)
  await panel.locator('[data-code-open="actions/invoice.ts:18"]').click()
  const dialog = page.locator('[data-code-dialog]')
  await expect(dialog.locator('[data-code-mark]')).toBeInViewport()
  await expect(dialog.locator('[data-code-site], [data-authority]')).toHaveCount(0)
  await shot(page, 'code')
  await page.keyboard.press('Escape')

  // a function that answers nothing says so as an empty input does
  await indexRow(page, 'function.reconcileInvoice').click()
  const returns = panel.locator('[data-method-returns]')
  await expect(returns).toContainText('Nothing.')
  await expect(returns.locator('[data-value-mark]')).toHaveCount(0)
})
