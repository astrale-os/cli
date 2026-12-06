import type { IrTrigger, StudioSchemaBundle } from '@shared/contracts/schema'
import type { ProjectRead } from '@shared/contracts/versions'

import {
  expect,
  FIXTURE_ID,
  indexRow,
  lensButton,
  openSchema,
  sceneBox,
  sceneCanvas,
  test,
  type Page,
} from './test'

/*
 * What starts a function with no caller. No SDK the fixture installs declares a schedule yet, so
 * the Schema of one that does is stood in for: `Invoice.remind` runs on weekday mornings in Paris
 * and on the 1st of each month, `exportLedger` every quarter hour, and `Invoice.settle` on a
 * calendar no sentence covers.
 */
const schedule = (
  name: string,
  calendar: IrTrigger['calendar'],
  more: Partial<IrTrigger> = {},
): IrTrigger => ({ kind: 'schedule', name, calendar, timezone: 'UTC', ...more })

const WEEKDAYS = 'trigger.Invoice.remind:weekdays'
const MONTHLY = 'trigger.Invoice.remind:monthly'
const QUARTER = 'trigger.exportLedger:default'
const ODD = 'trigger.Invoice.settle:default'

async function withSchedules(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname.endsWith('/bundle') && url.pathname.includes(FIXTURE_ID),
    async (route) => {
      const response = await route.fetch()
      const bundle = (await response.json()) as StudioSchemaBundle
      const ir = bundle.ir!
      const invoice = ir.classes.Invoice!.methods
      invoice.remind!.triggers = [
        schedule(
          'weekdays',
          { minute: [0], hour: [7], weekday: [1, 2, 3, 4, 5] },
          { timezone: 'Europe/Paris', input: { channel: 'email' }, maxDelay: 600 },
        ),
        schedule('monthly', { minute: [0], hour: [0], day: [1] }),
      ]
      invoice.settle!.triggers = [
        schedule('default', { minute: [0, 7, 14, 21, 28, 35, 42, 49, 56] }),
      ]
      ir.functions.exportLedger!.triggers = [
        schedule('default', { minute: [0, 15, 30, 45] }, { overlap: 'allow' }),
      ]
      await route.fulfill({ response, json: bundle })
    },
  )
}

const row = (page: Page, id: string) =>
  sceneCanvas(page).locator(`.scene-box-row[data-select-id="${id}"]`)
const triggerPage = (page: Page, id: string) => page.locator(`[data-inspector-trigger="${id}"]`)

test('Behavior lists each schedule in a few words, the function it starts, and a clock on that function', async ({
  page,
}) => {
  await withSchedules(page)
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  // one Triggers box, each schedule a row: its sentence, then the function it starts
  await expect(sceneBox(page, 'triggers')).toContainText('4 schedules')
  for (const [id, sentence, starts] of [
    [WEEKDAYS, 'Weekdays at 07:00', '→ Invoice.remind'],
    [MONTHLY, 'Monthly on the 1st at 00:00', '→ Invoice.remind'],
    [QUARTER, 'Every 15 min', '→ exportLedger'],
    // a calendar no sentence covers reads as its cron text
    [ODD, '*/7 * * * *', '→ Invoice.settle'],
  ] as const) {
    await expect(row(page, id)).toContainText(sentence)
    await expect(row(page, id)).toContainText(starts)
    await expect(indexRow(page, id)).toContainText(sentence)
  }
  // the cron text and zone are read on hover, never at rest
  await expect(row(page, WEEKDAYS)).toHaveAttribute('title', '0 7 * * 1-5 · Europe/Paris')
  await expect(indexRow(page, WEEKDAYS)).toHaveAttribute('title', '0 7 * * 1-5 · Europe/Paris')
  await expect(row(page, WEEKDAYS)).not.toContainText('Europe/Paris')

  // each function a schedule starts wears a solid clock, in the Index as on the canvas
  for (const id of ['function.Invoice.remind', 'function.exportLedger']) {
    for (const where of [row(page, id), indexRow(page, id)]) {
      await expect(where.locator('[data-glyph="schedule"][data-solid-glyph]')).toBeVisible()
    }
  }
  await expect(
    row(page, 'function.Invoice.remind').locator('[data-glyph="schedule"]'),
  ).toHaveAttribute(
    'title',
    'Weekdays at 07:00 · 0 7 * * 1-5 · Europe/Paris\nMonthly on the 1st at 00:00 · 0 0 1 * * · UTC',
  )
  await expect(
    indexRow(page, 'function.Invoice.search').locator('[data-glyph="schedule"]'),
  ).toHaveCount(0)
})

test('a schedule’s page says when it fires, what it starts, its cron text, zone and input', async ({
  page,
}) => {
  await withSchedules(page)
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  await indexRow(page, WEEKDAYS).click()
  const weekdays = triggerPage(page, WEEKDAYS)
  await expect(weekdays.getByRole('heading', { name: 'Weekdays at 07:00' })).toBeVisible()
  await expect(weekdays).toContainText('Schedule · weekdays')
  await expect(weekdays.locator('[data-trigger-cron]')).toHaveText('0 7 * * 1-5')
  await expect(weekdays.locator('[data-trigger-timezone]')).toHaveText('Europe/Paris')
  await expect(weekdays.locator('[data-trigger-input]')).toContainText('"channel": "email"')
  await expect(weekdays.locator('[data-trigger-max-delay]')).toHaveText('at most 10 min')
  await expect(weekdays.locator('[data-trigger-overlap]')).toHaveCount(0)
  // selected, its line to the function it starts lights up
  await expect(
    sceneCanvas(page).locator(`g.scene-link[data-link-mark="starts:${WEEKDAYS}"]`),
  ).toHaveAttribute('data-emphasis', 'lit')

  // the function it starts, and back: the function's page lists each schedule that starts it
  await weekdays.locator('[data-callable-name="Invoice.remind"]').getByRole('button').click()
  const startedBy = page.locator('[data-function-triggers]')
  await expect(startedBy.locator('[data-trigger-name]')).toHaveText([
    'Weekdays at 07:00',
    'Monthly on the 1st at 00:00',
  ])
  await expect(startedBy.getByTitle('0 0 1 * * · UTC')).toBeVisible()
  await startedBy.getByText('Monthly on the 1st at 00:00').click()
  const monthly = triggerPage(page, MONTHLY)
  await expect(monthly.getByRole('heading', { name: 'Monthly on the 1st at 00:00' })).toBeVisible()
  await expect(monthly.locator('[data-trigger-input]')).toHaveCount(0)

  // a schedule that may run beside its last run says so
  await indexRow(page, QUARTER).click()
  await expect(triggerPage(page, QUARTER).locator('[data-trigger-overlap]')).toHaveText('Allowed')
  // its only schedule is the callable's default: its name is not said
  await expect(triggerPage(page, QUARTER)).not.toContainText('default')
})

test('a Domain card counts the schedules its Domain declares', async ({ page }) => {
  await page.route(/\/api\/project(\/refresh)?$/, async (route) => {
    const response = await route.fetch()
    const read = (await response.json()) as ProjectRead
    for (const domain of read.domains) {
      if (domain.domainId === FIXTURE_ID && 'value' in domain.local) domain.local.value.triggers = 4
    }
    await route.fulfill({ response, json: read })
  })
  await page.goto('/')
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await page.getByTestId('level-project').click()
  await expect(page.getByTestId('project-level')).toBeVisible()

  const count = sceneBox(page, `domain:${FIXTURE_ID}`).locator('.scene-box-count')
  await expect(count).toHaveAttribute('title', '4 schedules')
  await expect(count).toHaveText('4')
  await expect(count.locator('[data-glyph="schedule"], svg')).toHaveCount(1)
})
