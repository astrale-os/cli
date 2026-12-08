import { SESSION_ROUTES, STUDIO_SCREEN_ATTRIBUTE } from '../shared/contracts/launch'
import { bareOffset, drag, layoutWrite } from './arrange'
import { launchEmbedded, type EmbeddedStudio } from './embedded'
import { INSTANCE, liveOnFixture, released, viewAs } from './live-fixture'
import { dataTabButton, expect, FIXTURE_ID, layoutRoute, sceneBox, test } from './test'

/**
 * The Studio an app embeds (`--embedded`), in each browser engine an app runs it in: the desktop
 * app's webview is WebKit, and the WebKit project runs this spec (playwright.config.ts).
 *
 * A page the app loaded reports its first screen to the app, draws its canvas, saves what the
 * reader does and hears the events stream, and no request it makes to its own API is refused. Its
 * writes carry the page's `Origin`, which the guard answers only when it is this Studio's: an
 * engine that sends `Origin: null` instead (WebKit, under a document served `no-referrer`) has
 * every write refused, though every read still answers. Leaving View as releases the identity's
 * session there too: the release, sent to outlive the page, carries the page's session.
 */

const ORIGIN = 'crm.studio-demo.astrale.ai'
const comments = `/api/domain/${encodeURIComponent(FIXTURE_ID)}/comments`

let studio: EmbeddedStudio

test.beforeAll(async () => {
  test.setTimeout(240_000)
  studio = await launchEmbedded()
})

test.afterAll(async () => {
  await studio?.stop()
})

test('a page an app loads says its first screen, draws, saves, and hears the events stream', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const refused: string[] = []
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (path.startsWith('/api/') && response.status() >= 400)
      refused.push(`${response.request().method()} ${path}: ${response.status()}`)
  })
  const answerTo = (path: string) =>
    page.waitForResponse((response) => new URL(response.url()).pathname === path)
  const stream = answerTo('/api/events')
  const committed = answerTo(SESSION_ROUTES.committed)
  let comment: string | undefined
  const since = studio.heardSoFar()
  try {
    await studio.load(page)

    // its first screen is in the document, and the app hears it on the launch's channel
    await expect(page.locator('html')).toHaveAttribute('data-studio-committed', 'true')
    // a Project's Studio, usable: not the refusal, which marks the document committed as well
    await expect(page.locator('html')).toHaveAttribute(STUDIO_SCREEN_ATTRIBUTE, 'project')
    const told = await committed
    const why = told.status() === 204 ? '' : await told.text().catch(() => '')
    expect(told.status(), `POST ${SESSION_ROUTES.committed} ${why}`).toBe(204)
    await studio.heard('committed', since)

    // the canvas draws the Domain's Schema, and the app hears it painted
    await expect(page.getByTestId('schema-level')).toBeVisible()
    const card = sceneBox(page, 'class.Team')
    await expect(card).toBeVisible({ timeout: 60_000 })
    await studio.heard('rendered', since)

    // a card dropped on the canvas is saved, and the app reads it where it was dropped
    const { dx, dy } = await bareOffset(page, 'class.Team')
    const saved = layoutWrite(page, 'set')
    await drag(page, 'class.Team', dx, dy)
    expect((await saved).status()).toBe(200)
    const stored = (await (await studio.app(layoutRoute(FIXTURE_ID))).json()) as {
      lenses?: Record<string, unknown>
    }
    expect(Object.keys(stored.lenses ?? {})).toContain('structure')

    // the events stream is open, and what the app writes reaches the page without a reload
    expect((await stream).status()).toBe(200)
    const created = await studio.app(comments, {
      method: 'POST',
      body: JSON.stringify({
        action: 'create',
        anchors: [ORIGIN],
        anchorRefs: [{ ref: `domain.${ORIGIN}`, kind: 'section' }],
        text: 'written by the app',
      }),
    })
    expect(created.ok).toBe(true)
    comment = ((await created.json()) as { id: string }).id
    await expect(page.getByRole('button', { name: `Comments on domain.${ORIGIN}` })).toBeVisible()

    expect(refused).toEqual([])
    expect(pageErrors).toEqual([])
  } finally {
    if (comment)
      await studio.app(comments, {
        method: 'POST',
        body: JSON.stringify({ action: 'delete', id: comment }),
      })
    await studio.app(layoutRoute(FIXTURE_ID), {
      method: 'POST',
      body: JSON.stringify({ action: 'reset' }),
    })
  }
})

test('a page an app loads lets go of whom Live viewed its instance as', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  await liveOnFixture(page, request, 'finder')
  await studio.load(page)
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await dataTabButton(page, 'query').click()
  await expect(page.getByTestId('live-finder')).toBeVisible({ timeout: 60_000 })
  await viewAs(page, 'ada', 'ada')
  await expect(page.getByTestId('viewing-as')).toContainText('Viewing as Ada Lovelace')

  // the release carries the page's session, which the app's Studio asks of every request
  const release = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/live/release')
  await page.getByTestId('viewing-as-clear').click()
  expect((await release).status()).toBe(200)
  expect(await released(page)).toEqual([{ instance: INSTANCE, as: 'ada', keepalive: true }])
})

test('a page loaded with no bootstrap shows the refusal, names it, and tells the app nothing', async ({
  page,
}) => {
  const told: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path === SESSION_ROUTES.committed || path === SESSION_ROUTES.rendered) told.push(path)
  })
  // the page's files are public: the document loads, and its API refuses it
  await page.goto(`${studio.url}/`)
  const html = page.locator('html')
  await expect(html).toHaveAttribute(STUDIO_SCREEN_ATTRIBUTE, 'refused')
  await expect(html).toHaveAttribute('data-studio-committed', 'true')
  await expect(page.getByText('This Studio answers the app that started it.')).toBeVisible()
  await expect(html).toHaveAttribute('data-studio-rendered', 'true')
  // past both steps, and the app was told of neither: no `committed` reaches its channel, so it
  // shows no refusal as the Studio, and its watchdog goes on
  expect(told).toEqual([])
})
