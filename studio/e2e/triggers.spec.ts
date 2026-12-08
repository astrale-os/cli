import {
  expect,
  indexRow,
  lensButton,
  openSchema,
  sceneBox,
  sceneCanvas,
  test,
  type Page,
} from './test'

/*
 * What starts a function with no caller, read from the fixture Domain's Schema:
 * `Invoice.remindOverdue` runs on weekday mornings in Paris and on the 1st of each month,
 * `syncPayments` every quarter hour, and `checkDisputes` every third hour from 08:00 to 20:00.
 */
const WEEKDAYS = 'trigger.Invoice.remindOverdue:weekdays'
const MONTHLY = 'trigger.Invoice.remindOverdue:monthly'
const QUARTER = 'trigger.syncPayments:default'
const STEPPED = 'trigger.checkDisputes:default'

const row = (page: Page, id: string) =>
  sceneCanvas(page).locator(`.scene-box-row[data-select-id="${id}"]`)
const triggerPage = (page: Page, id: string) => page.locator(`[data-inspector-trigger="${id}"]`)

test('Behavior lists each schedule in a few words and clocks the function it starts; a schedule’s page says when it fires and what it starts', async ({
  page,
}) => {
  // tall enough for the boxes to read their captions at rest, the Integrations column being tallest
  await page.setViewportSize({ width: 1280, height: 960 })
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  // one Triggers box, each schedule a row: its sentence, then the function it starts
  await expect(sceneBox(page, 'triggers')).toContainText('4 schedules')
  for (const [id, sentence, starts] of [
    [WEEKDAYS, 'Weekdays at 07:00', '→ Invoice.remindOverdue'],
    [MONTHLY, 'Monthly on the 1st at 00:00', '→ Invoice.remindOverdue'],
    [QUARTER, 'Every 15 min', '→ syncPayments'],
    // stepped hours read as their cadence, from the first time to the last
    [STEPPED, 'Every 3 hours, 08:00 to 20:00', '→ checkDisputes'],
  ] as const) {
    await expect(row(page, id)).toContainText(sentence)
    await expect(row(page, id)).toContainText(starts)
    await expect(indexRow(page, id)).toContainText(sentence)
  }
  // the cron text and zone are read on hover, never at rest
  await expect(row(page, WEEKDAYS)).toHaveAttribute('title', '0 7 * * 1-5 · Europe/Paris')
  await expect(indexRow(page, WEEKDAYS)).toHaveAttribute('title', '0 7 * * 1-5 · Europe/Paris')
  await expect(row(page, WEEKDAYS)).not.toContainText('Europe/Paris')
  await expect(row(page, STEPPED)).toHaveAttribute('title', '0 8-20/3 * * * · Europe/Paris')
  await expect(row(page, STEPPED)).not.toContainText('8-20/3')

  // each function a schedule starts wears a solid clock, in the Index as on the canvas
  for (const id of [
    'function.Invoice.remindOverdue',
    'function.syncPayments',
    'function.checkDisputes',
  ]) {
    for (const where of [row(page, id), indexRow(page, id)]) {
      await expect(where.locator('[data-glyph="schedule"][data-solid-glyph]')).toBeVisible()
    }
  }
  await expect(
    row(page, 'function.Invoice.remindOverdue').locator('[data-glyph="schedule"]'),
  ).toHaveAttribute(
    'title',
    'Monthly on the 1st at 00:00 · 0 0 1 * * · UTC\nWeekdays at 07:00 · 0 7 * * 1-5 · Europe/Paris',
  )
  // a function no schedule starts wears no clock
  for (const id of ['function.Invoice.remind', 'function.exportLedger']) {
    await expect(indexRow(page, id).locator('[data-glyph="schedule"]')).toHaveCount(0)
  }
  await expect(
    indexRow(page, 'function.Invoice.search').locator('[data-glyph="schedule"]'),
  ).toHaveCount(0)
  // what runs is told by an icon before its name, in the Index as on the canvas, the clock after
  // it: an Action by its handler, a Workflow by its contract; one no handler was read for wears none
  const marksOf = (id: string) =>
    Promise.all(
      [indexRow(page, id), row(page, id)].map((where) =>
        where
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
  await expect.poll(() => marksOf('function.Invoice.settle')).toEqual(both('Action'))
  await expect.poll(() => marksOf('function.syncPayments')).toEqual(both('Workflow', 'Scheduled'))
  await expect.poll(() => marksOf('function.exportLedger')).toEqual(both())
  // each says its word on hover
  await expect(
    row(page, 'function.syncPayments').getByTitle('Every 15 min · */15 * * * * · UTC'),
  ).toBeVisible()
  await expect(indexRow(page, 'function.syncPayments').getByTitle('Workflow')).toBeVisible()

  // a schedule's page says when it fires, what it starts, its cron text, zone and input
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
  await weekdays.locator('[data-callable-name="Invoice.remindOverdue"]').getByRole('button').click()
  const startedBy = page.locator('[data-function-triggers]')
  await expect(startedBy.locator('[data-trigger-name]')).toHaveText([
    'Monthly on the 1st at 00:00',
    'Weekdays at 07:00',
  ])
  await expect(startedBy.getByTitle('0 0 1 * * · UTC')).toBeVisible()
  await startedBy.getByText('Monthly on the 1st at 00:00').click()
  const monthly = triggerPage(page, MONTHLY)
  await expect(monthly.getByRole('heading', { name: 'Monthly on the 1st at 00:00' })).toBeVisible()
  await expect(monthly.locator('[data-trigger-input]')).toContainText('"channel": "sms"')
  await expect(monthly.locator('[data-trigger-timezone]')).toHaveText('UTC')
  await expect(monthly.locator('[data-trigger-max-delay]')).toHaveCount(0)

  // a schedule that may run beside its last run says so
  await indexRow(page, QUARTER).click()
  await expect(triggerPage(page, QUARTER).locator('[data-trigger-overlap]')).toHaveText('Allowed')
  // its only schedule is the callable's default: its name is not said
  await expect(triggerPage(page, QUARTER)).not.toContainText('default')

  // stepped hours, said in words: the cron text stays on the page
  await indexRow(page, STEPPED).click()
  const stepped = triggerPage(page, STEPPED)
  await expect(
    stepped.getByRole('heading', { name: 'Every 3 hours, 08:00 to 20:00' }),
  ).toBeVisible()
  await expect(stepped.locator('[data-trigger-cron]')).toHaveText('0 8-20/3 * * *')
  await expect(stepped.locator('[data-trigger-timezone]')).toHaveText('Europe/Paris')
})
