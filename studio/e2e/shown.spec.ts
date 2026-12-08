import { SESSION_ROUTES, type StudioShown } from '@shared/contracts/launch'

import { INSTANCE, liveOnFixture, viewAs } from './live-fixture'
import { expect, openSchema, test } from './test'

/**
 * What the page tells its Studio it shows, which `astrale studio status` prints: Build, or Live on
 * an instance, as whom, and the Project's Domains the instance runs behind their code. It is told
 * again each time it changes (`client/src/studio/project/shown.ts`).
 */

const ORIGIN = 'crm.studio-demo.astrale.ai'

test('the page tells its Studio what it shows: Live on which instance, as whom, what is behind, then Build', async ({
  page,
  request,
}) => {
  const told: Array<StudioShown | null> = []
  page.on('request', (sent) => {
    if (new URL(sent.url()).pathname === SESSION_ROUTES.shown)
      told.push((sent.postDataJSON() as { shown: StudioShown | null }).shown)
  })
  const last = () => told.at(-1)
  await liveOnFixture(page, request, 'finder')
  // the instance runs none of the Project's Domains, and its listing names all it runs
  await page.route('**/api/instances/domains?*', (route) =>
    route.fulfill({ json: { ok: true, partial: false, domains: [] } }),
  )
  await page.route('**/api/live/domains', (route) =>
    route.fulfill({ json: { ok: true, domains: [] } }),
  )
  await openSchema(page)
  await expect
    .poll(last)
    .toEqual({ mode: 'live', instance: INSTANCE, behind: expect.arrayContaining([ORIGIN]) })

  await viewAs(page, 'ada', 'ada')
  await expect.poll(last).toMatchObject({ instance: INSTANCE, viewAs: 'Ada Lovelace' })

  await page.getByTestId('live-button').click()
  await expect.poll(last).toEqual({ mode: 'build' })
})
