import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { resolve } from 'node:path'

import { handlerFlow } from '../server/introspect/behavior/flow'
import { sourceQuotes } from '../server/introspect/behavior/quotes'
import fixture from './fixtures/invoice-flow.json' with { type: 'json' }
import { expect, FIXTURE_ID, indexRow, inspector, lensButton, openSchema, test } from './test'

// Flow facts are additive. Exercise the same inspector with fixture facts from a 1.2 producer
// when the installed SDK still produces 1.1. Newer producers run directly through Build.
test.beforeEach(async ({ page }) => {
  await page.route(
    (url) => decodeURIComponent(url.pathname) === '/api/domain/' + FIXTURE_ID + '/bundle',
    async (route) => {
      const response = await route.fetch()
      const bundle: StudioSchemaBundle = await response.json()
      for (const [key, facts] of Object.entries(fixture)) {
        const match = /:class\.([^.]+)\.method\.(.+)$/.exec(key)
        const method = match?.[2] ?? key.split(':function.')[1]
        const link = bundle.overlay.handlerLinks.find(
          (l) => l.method === method && (!match || l.owner === match[1]),
        )
        if (link && !link.flow)
          link.flow = handlerFlow(facts.flow, {
            origin: bundle.ir!.domain,
            handler: facts.handler,
            quotes: sourceQuotes(resolve(import.meta.dirname, 'fixture')),
            doc: facts.doc,
          })
      }
      await route.fulfill({ response, json: bundle })
    },
  )
})
test('a business check opens its source and keeps the flow beneath it', async ({ page }) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await indexRow(page, 'function.Invoice.settle').click()
  const read = inspector(page)
  await expect(read.locator('[data-flow-standing]')).toHaveText('? 1 unknown')
  await read.locator('[data-flow-open]').click()
  const dialog = page.locator('[data-flow-dialog]')
  await expect(dialog.getByRole('heading')).toHaveText('Settle')
  await expect(dialog).toContainText('Invoice.settle')
  await expect(dialog).toContainText('Nothing to settle')
  await expect(dialog).toContainText('Acme Ledger: record')
  await expect(dialog).toContainText('For each listener')
  await expect(dialog.locator('[data-flow-mark="unknown"]')).toBeVisible()
  await expect(dialog).not.toContainText('amount <= 0')
  const check = dialog.getByRole('button', { name: 'Check', exact: true }).first()
  await expect(check).toHaveAttribute('title', /amount <= 0/)
  await check.click()
  const code = page.locator('[data-code-dialog]')
  await expect(code.locator('[data-code-mark]').first()).toContainText('amount <= 0')
  await page.keyboard.press('Escape')
  await expect(code).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await page.setViewportSize({ width: 420, height: 800 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})
test('a complete write has a plain success ending', async ({ page }) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await indexRow(page, 'function.reconcileInvoice').click()
  await inspector(page).locator('[data-flow-open]').click()
  const dialog = page.locator('[data-flow-dialog]')
  await expect(dialog).toContainText('Reconcile invoice')
  await expect(dialog).toContainText('Succeeds')
  await expect(dialog.locator('[data-flow-standing]')).toHaveCount(0)
})
