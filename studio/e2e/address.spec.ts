import type { DomainSummary } from '../shared/contracts/project'

import { studioLinkPath } from '../shared/contracts/address'
import {
  expect,
  FIXTURE_ID,
  indexRow,
  lensButton,
  openSchema,
  sceneBox,
  test,
  type Page,
} from './test'

/**
 * Where a reader is, is an address: the URL's path and query name the level, the Domain, the
 * Schema's lens, and the selection. A reload and the address pasted in another browser land on the same view; Back and
 * Forward walk the places visited; what an address names that is gone lands on the nearest thing
 * that is, said once.
 */

const DOMAIN = `/domain/${encodeURIComponent(FIXTURE_ID)}`
const ORIGIN = 'crm.studio-demo.astrale.ai'

/** The path and query the page is at. */
const here = (page: Page) => {
  const url = new URL(page.url())
  return `${url.pathname}${url.search}`
}

interface Shown {
  toastsShown: () => string[]
}

/**
 * Every toast a document shows, kept from the moment it appears. A notice is raised as soon as a
 * read answers, and may have timed out by the time the view it speaks of is drawn.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const shown = new Set<Element>()
    const keep = (node: Node) => {
      if (!(node instanceof Element)) return
      if (node.matches('[data-sonner-toast]')) shown.add(node)
      for (const toast of node.querySelectorAll('[data-sonner-toast]')) shown.add(toast)
    }
    new MutationObserver((changes) => {
      for (const change of changes) for (const node of change.addedNodes) keep(node)
    }).observe(document, { childList: true, subtree: true })
    ;(window as unknown as Shown).toastsShown = () =>
      [...shown].map((toast) => toast.textContent ?? '')
  })
})

/** How many toasts this document has shown saying `text`, timed out or not. */
const timesSaid = (page: Page, text: string) =>
  page.evaluate(
    (text) =>
      (window as unknown as Shown).toastsShown().filter((shown) => shown.includes(text)).length,
    text,
  )

/** A toast said it, and said it once: nothing re-reports it once the page settles. */
async function reportedOnce(page: Page, text: string) {
  await expect.poll(() => timesSaid(page, text)).toBe(1)
  await page.waitForTimeout(1_000)
  expect(await timesSaid(page, text)).toBe(1)
}

/** The Project lists its Domains by folder, as it does until each Domain's bundle lands. */
const listedByFolder = (page: Page) =>
  page.route('**/api/project/domains', async (route) => {
    const response = await route.fetch()
    const domains = (await response.json()) as DomainSummary[]
    await route.fulfill({
      response,
      json: domains.map((domain) => ({ ...domain, origin: domain.id })),
    })
  })

const schemaLevel = (page: Page) => page.getByTestId('schema-level')
const selected = (page: Page, id: string) =>
  expect(sceneBox(page, id)).toHaveAttribute('data-selected', 'true', { timeout: 60_000 })

/** The address in a browser that has never seen it. */
async function inAnotherBrowser(
  page: Page,
  address: string,
  lands: (page: Page) => Promise<void>,
): Promise<void> {
  const other = await page.context().browser()!.newContext()
  try {
    const elsewhere = await other.newPage()
    await elsewhere.goto(address)
    await lands(elsewhere)
  } finally {
    await other.close()
  }
}

// ─── The Schema level ─────────────────────────────────────────────────────────

test('the Schema level is addressed by its Domain, lens and selection', async ({ page }) => {
  await openSchema(page)
  // a bare `/` lands where the Project left the reader, and writes where that is
  await expect.poll(() => here(page)).toBe(`${DOMAIN}?lens=structure`)
  await sceneBox(page, 'class.Invoice').locator('.scene-box-title').click()
  await selected(page, 'class.Invoice')
  await expect.poll(() => here(page)).toBe(`${DOMAIN}?lens=structure&select=class.Invoice`)
  await lensButton(page, 'rules').click()
  const address = `${DOMAIN}?lens=rules&select=class.Invoice`
  await expect.poll(() => here(page)).toBe(address)

  const lands = async (on: Page) => {
    await expect(schemaLevel(on)).toHaveAttribute('data-lens', 'rules', { timeout: 60_000 })
    await selected(on, 'class.Invoice')
    await expect.poll(() => here(on)).toBe(address)
  }
  await page.reload()
  await lands(page)
  await inAnotherBrowser(page, address, lands)

  // a selection is made within a place; a lens is a place: Back returns to Structure, as it was
  await page.goBack()
  await expect(schemaLevel(page)).toHaveAttribute('data-lens', 'structure')
  await selected(page, 'class.Invoice')
  await expect.poll(() => here(page)).toBe(`${DOMAIN}?lens=structure&select=class.Invoice`)
  await page.goForward()
  await lands(page)
})

test('a Schema address naming what is gone lands on what holds it, and says so once', async ({
  page,
}) => {
  // a notice names the Domain by its origin, also while the Project lists it by its folder
  await listedByFolder(page)
  await page.goto(`${DOMAIN}?lens=structure&select=class.Invoice.property.discount`)
  await selected(page, 'class.Invoice')
  await reportedOnce(
    page,
    `${ORIGIN} has no class.Invoice.property.discount: class.Invoice is selected instead.`,
  )
  await expect.poll(() => here(page)).toBe(`${DOMAIN}?lens=structure&select=class.Invoice`)

  // gone with what holds it: nothing is selected
  await page.goto(`${DOMAIN}?select=class.Ledger`)
  await expect(sceneBox(page, 'class.Invoice')).toBeVisible({ timeout: 60_000 })
  await reportedOnce(page, `${ORIGIN} has no class.Ledger: nothing is selected.`)
  await expect.poll(() => here(page)).toBe(`${DOMAIN}?lens=structure`)

  // a Domain this Project does not hold opens the Project; an unknown lens reads as the last
  await page.goto('/domain/ledger-gone?lens=cubist')
  await expect(page.getByTestId('project-level')).toBeVisible()
  await reportedOnce(page, 'The address names the lens “cubist”, which the Studio does not know.')
  await reportedOnce(page, 'This Project holds no Domain ledger-gone: the Project is open instead.')
  await expect.poll(() => here(page)).toBe('/project')
})

/** The Studio path a place in words names, as `astrale studio --at` prints it. */
function linkTo(place: string): string {
  const link = studioLinkPath(place)
  if ('error' in link) throw new Error(link.error)
  return link.path
}

test('a link from outside names a Domain by its origin or its folder, and each thing by its kind', async ({
  page,
}) => {
  // by its origin, under the lens the link names: the Studio writes the Domain's id
  await page.goto(linkTo(`${ORIGIN}/rules/class/Invoice`))
  await expect(schemaLevel(page)).toHaveAttribute('data-lens', 'rules', { timeout: 60_000 })
  await selected(page, 'class.Invoice')
  await expect.poll(() => here(page)).toBe(`${DOMAIN}?lens=rules&select=class.Invoice`)

  // by its folder: a Method, a function, a Policy and a View, each under the lens it is read with
  for (const [place, lens, id] of [
    ['fixture/action/Invoice.settle', 'behavior', 'function.Invoice.settle'],
    ['fixture/action/reconcileInvoice', 'behavior', 'function.reconcileInvoice'],
    // a Policy, named by its name: the Studio writes the id it names it by
    ['fixture/policy/mayManageInvoice', 'rules', `policy.${ORIGIN}:policy.mayManageInvoice`],
    ['fixture/view/overview', 'views', 'view.overview'],
  ] as const) {
    await page.goto(linkTo(place))
    await expect(schemaLevel(page)).toHaveAttribute('data-lens', lens, { timeout: 60_000 })
    await expect(indexRow(page, id)).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 })
    await expect
      .poll(() => here(page))
      .toBe(`${DOMAIN}?${new URLSearchParams({ lens, select: id })}`)
  }
})

test('in Build, a Data level address lands on the Schema: only Live reads data', async ({
  page,
}) => {
  await page.goto(`${DOMAIN}/data?tab=access`)
  await expect(schemaLevel(page)).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => here(page)).toBe(`${DOMAIN}?lens=structure`)
  await expect(page.getByTestId('lens-switch').locator('button[data-tab]')).toHaveCount(0)
})

// ─── The Project level ──────────────────────────────────────────────────────

test('the Project level is addressed by what its map selects', async ({ page }) => {
  await openSchema(page)
  await page.getByTestId('level-project').click()
  await expect(page.getByTestId('project-level')).toBeVisible()
  await expect.poll(() => here(page)).toBe('/project')
  await sceneBox(page, `domain:${FIXTURE_ID}`).click()
  const address = `/project?domain=${encodeURIComponent(FIXTURE_ID)}`
  await expect.poll(() => here(page)).toBe(address)

  const lands = async (on: Page) => {
    await expect(on.locator('[data-project-page="domain"]')).toHaveAttribute(
      'data-domain-name',
      'CRM',
      { timeout: 60_000 },
    )
    await expect.poll(() => here(on)).toBe(address)
  }
  await page.reload()
  await lands(page)
  await inAnotherBrowser(page, address, lands)

  // a dependency is selected within the map; Back leaves the Project for the Schema level
  await page.goto(`${address}&dependency=payments`)
  await expect(page.locator('[data-project-page="dependency"]')).toBeVisible()
  await page.goBack()
  await lands(page)
  await page.goBack()
  await expect(schemaLevel(page)).toBeVisible()
  await expect.poll(() => here(page)).toBe(`${DOMAIN}?lens=structure`)
})

test('a Project address naming what the map does not draw says so once', async ({ page }) => {
  await page.goto(`/project?domain=${encodeURIComponent(FIXTURE_ID)}&dependency=ledger`)
  await expect(page.locator('[data-project-page="domain"]')).toHaveAttribute(
    'data-domain-name',
    'CRM',
    { timeout: 60_000 },
  )
  await reportedOnce(
    page,
    `The Project map draws no dependency “ledger” of ${ORIGIN}: ${ORIGIN} is selected instead.`,
  )
  await expect.poll(() => here(page)).toBe(`/project?domain=${encodeURIComponent(FIXTURE_ID)}`)

  await page.goto('/project?domain=ledger-gone')
  await expect(page.locator('[data-project-page="project"]')).toBeVisible({ timeout: 60_000 })
  await reportedOnce(page, 'The Project map draws no Domain ledger-gone: nothing is selected.')
  await expect.poll(() => here(page)).toBe('/project')
})
