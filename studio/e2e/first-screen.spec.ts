import { STUDIO_SCREEN_ATTRIBUTE } from '../shared/contracts/launch'
import { expect, test } from './test'

/**
 * A page says it has its first screen in two steps. `committed` (`data-studio-committed`) comes
 * from the commit that put the screen in the document: an app shows its window on it. `rendered`
 * (`data-studio-rendered`) comes after the frame that painted it: telemetry. A hidden window runs
 * no animation frame (a hidden WKWebView holds them), so a page loaded in one must still say
 * `committed`, and say `rendered` only once the window is shown and its frames run. Here the
 * frames are held, as a hidden window holds them, then let run, as showing it does.
 */
test('a hidden window says committed at once, and rendered only once it is shown', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const held: FrameRequestCallback[] = []
    let hidden = true
    const real = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) => {
      if (!hidden) return real(callback)
      held.push(callback)
      return held.length
    }
    Object.assign(window, {
      __showWindow: () => {
        hidden = false
        for (const callback of held.splice(0)) real(callback)
      },
    })
  })
  await page.goto('/')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-studio-committed', 'true')
  // the screen is there, and nothing has painted it: no `rendered` however long it waits
  await expect(page.getByTestId('schema-level')).toBeAttached({ timeout: 60_000 })
  await page.waitForTimeout(750)
  await expect(html).not.toHaveAttribute('data-studio-rendered', 'true')

  await page.evaluate(() => (window as unknown as { __showWindow: () => void }).__showWindow())
  await expect(html).toHaveAttribute('data-studio-rendered', 'true')
})

/**
 * Each first screen names itself (`data-studio-screen`), so an app that reads the document tells a
 * usable one from the refusal, which is committed too: the Project's Studio, the Projects home
 * with no Project open, and the screen of a page the API refused.
 */
test('each first screen says which it is: a Project, the Projects home, or the refusal', async ({
  page,
}) => {
  const html = page.locator('html')
  await page.goto('/')
  await expect(page.getByTestId('schema-level')).toBeAttached({ timeout: 60_000 })
  await expect(html).toHaveAttribute(STUDIO_SCREEN_ATTRIBUTE, 'project')

  // the launch as a Studio with no Project open answers it
  await page.route('**/api/launch', async (route) => {
    const launch = await (await route.fetch()).json()
    await route.fulfill({ json: { ...launch, project: null } })
  })
  await page.reload()
  await expect(html).toHaveAttribute(STUDIO_SCREEN_ATTRIBUTE, 'home')
  await expect(html).toHaveAttribute('data-studio-committed', 'true')
  await expect(page.locator('[data-action="open-folder"]').first()).toBeVisible()

  // the launch refused, as a page without this launch's session is
  await page.unroute('**/api/launch')
  await page.route('**/api/launch', (route) =>
    route.fulfill({
      status: 401,
      json: { error: 'This Studio answers the app that started it.', session: true },
    }),
  )
  await page.reload()
  await expect(html).toHaveAttribute(STUDIO_SCREEN_ATTRIBUTE, 'refused')
  await expect(html).toHaveAttribute('data-studio-committed', 'true')
})
