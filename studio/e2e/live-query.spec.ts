import { liveOnFixture } from './live-fixture'
import { dataTabButton, expect, indexRail, indexRow, openSchema, test } from './test'

/**
 * Query in Live, on a fixture instance (`./live-fixture.ts`): its Index lists the instance
 * measured, then the Domain's Queries, each under the Class it starts from.
 */

test('in Live, the Index lists the Domain’s Queries, with no word that it declares none', async ({
  page,
  request,
}) => {
  await liveOnFixture(page, request, 'graph')
  await openSchema(page)
  await dataTabButton(page, 'query').click()
  await expect(page.getByTestId('live-graph')).toHaveAttribute('data-state', 'measured', {
    timeout: 60_000,
  })
  await expect(indexRow(page, 'live.measure')).toBeVisible()
  // the fixture declares five Queries: each is listed, and nothing says there are none
  await expect(indexRail(page).locator('[data-index-row^="query."]')).toHaveCount(5)
  await expect(indexRail(page).locator('[data-index-empty]')).toHaveCount(0)
})
