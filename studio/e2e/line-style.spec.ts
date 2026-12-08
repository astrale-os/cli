import { drag } from './arrange'
import { expect, openSchema, sceneCanvas, test, type Page } from './test'

/**
 * Routed lines are drawn curved or with right angles, as the reader chooses, on every canvas of
 * the Project. The choice changes the drawing only: the same lines join the same cards, a trunk
 * still gathers its relationships and a junction its ends, a name still rides its line, and a
 * card still drags with its lines. It is kept across a reload.
 */

const lines = (page: Page) => page.getByRole('button', { name: 'Lines', exact: true })

/** Every line the canvas draws: which it is, and its path. */
const drawn = (page: Page) =>
  sceneCanvas(page)
    .locator('g.scene-link:not([data-hidden])')
    .evaluateAll((links) =>
      links.map((link) => ({
        id: (link as SVGGElement).dataset.linkMark ?? '',
        d: link.querySelector('.scene-link-stroke')?.getAttribute('d') ?? '',
      })),
    )

/** The longest arm of a path's rounded corners: a right angle's corner is 8 at most. */
const widestCorner = (d: string) => {
  let widest = 0
  let pen = { x: 0, y: 0 }
  for (const [, command, numbers] of d.matchAll(/([MLQ])([^MLQ]*)/g)) {
    const values = (numbers ?? '')
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (command === 'Q') {
      const [cx, cy, x, y] = values as [number, number, number, number]
      widest = Math.max(widest, Math.hypot(cx - pen.x, cy - pen.y), Math.hypot(x - cx, y - cy))
      pen = { x, y }
    } else pen = { x: values[0]!, y: values[1]! }
  }
  return widest
}

/** A sweep: one curve, or a few, from end to end. */
const sweeps = (d: string) => d.includes('C')

/** How far each visible name stands from the line it names, on screen. */
const namesOffTheirLines = (page: Page) =>
  page.evaluate(() => {
    // a name says the relationship it names; the trunk drawn for it alone selects that one
    const strokes = new Map(
      [...document.querySelectorAll<SVGGElement>('g.scene-link:not([data-hidden])')].map((link) => [
        link.dataset.selectId ?? link.dataset.linkMark ?? '',
        link.querySelector<SVGPathElement>('.scene-link-stroke')!,
      ]),
    )
    return [...document.querySelectorAll<HTMLElement>('.scene-labels .scene-label')]
      .filter((label) => Number(getComputedStyle(label).opacity) > 0 && !label.dataset.end)
      .flatMap((label) => {
        const stroke = strokes.get(label.dataset.line ?? '')
        if (!stroke) return []
        const box = label.getBoundingClientRect()
        const matrix = stroke.getScreenCTM()!
        const length = stroke.getTotalLength()
        let nearest = Number.POSITIVE_INFINITY
        for (let at = 0; at <= length; at += 2) {
          const point = stroke.getPointAtLength(at)
          const x = point.x * matrix.a + point.y * matrix.c + matrix.e
          const y = point.x * matrix.b + point.y * matrix.d + matrix.f
          // the distance from the line's point to the name's box
          const dx = Math.max(box.left - x, 0, x - box.right)
          const dy = Math.max(box.top - y, 0, y - box.bottom)
          nearest = Math.min(nearest, Math.hypot(dx, dy))
        }
        return [{ name: label.textContent ?? '', away: nearest / matrix.a }]
      })
  })

test('lines are drawn curved or with right angles, as the reader chooses, and nothing else changes', async ({
  page,
}) => {
  await openSchema(page)
  await expect(lines(page)).toHaveAttribute('data-line-style', 'curved')
  const curved = await drawn(page)
  expect(curved.length).toBeGreaterThan(3)
  // most lines are one sweep from card to card: no right-angled route is followed jog by jog
  expect(curved.filter((line) => sweeps(line.d)).length).toBeGreaterThan(curved.length / 2)
  const junctions = await sceneCanvas(page).locator('.scene-fan').count()

  // zoomed in, names are drawn
  await expect(async () => {
    if ((await sceneCanvas(page).getAttribute('data-tier')) !== 'near')
      await page.getByRole('button', { name: 'Zoom in' }).click()
    await expect(sceneCanvas(page)).toHaveAttribute('data-tier', 'near', { timeout: 500 })
  }).toPass()
  await expect
    .poll(async () => (await namesOffTheirLines(page)).length, { timeout: 10_000 })
    .toBeGreaterThan(0)
  // a name with no room on its line stands beside it, whichever way lines are drawn: curved, no
  // name stands further from its line than it does with right angles
  const onCurves = await namesOffTheirLines(page)
  await lines(page).click()
  await expect(lines(page)).toHaveAttribute('data-line-style', 'orthogonal')
  await expect
    .poll(async () => (await namesOffTheirLines(page)).map((name) => name.name))
    .toEqual(onCurves.map((name) => name.name))
  const onAngles = await namesOffTheirLines(page)
  onCurves.forEach((name, index) =>
    expect(name.away, name.name).toBeLessThanOrEqual(onAngles[index]!.away + 2),
  )
  expect(onCurves.filter((name) => name.away < 1).length).toBeGreaterThan(onCurves.length / 2)
  await lines(page).click()
  await expect(lines(page)).toHaveAttribute('data-line-style', 'curved')
  await page.getByRole('button', { name: 'Fit' }).click()

  await lines(page).click()
  await expect(lines(page)).toHaveAttribute('data-line-style', 'orthogonal')
  const angled = await drawn(page)
  // the same lines between the same cards, the same junctions: only their drawing differs
  expect(angled.map((line) => line.id)).toEqual(curved.map((line) => line.id))
  expect(await sceneCanvas(page).locator('.scene-fan').count()).toBe(junctions)
  for (const line of angled) {
    expect(sweeps(line.d), line.id).toBe(false)
    expect(widestCorner(line.d), line.id).toBeLessThanOrEqual(8.05)
  }
  expect(angled.some((line, index) => line.d !== curved[index]!.d)).toBe(true)

  // the choice is the Project's: Settings says the same, and a reload keeps it
  await expect
    .poll(async () => (await (await page.request.get('/api/project/state')).json()).edgeStyle)
    .toBe('orthogonal')
  await page.reload()
  await expect(lines(page)).toHaveAttribute('data-line-style', 'orthogonal')
  await lines(page).click()
  await expect(lines(page)).toHaveAttribute('data-line-style', 'curved')
})

test('a dragged card keeps its curved lines', async ({ page }) => {
  await openSchema(page)
  await expect(lines(page)).toHaveAttribute('data-line-style', 'curved')
  const before = await drawn(page)
  await drag(page, 'class.Team', 120, 90)
  const after = await drawn(page)
  expect(after.map((line) => line.id)).toEqual(before.map((line) => line.id))
  expect(after.some((line, index) => line.d !== before[index]!.d)).toBe(true)
  expect(after.filter((line) => sweeps(line.d)).length).toBeGreaterThan(after.length / 2)
})

test('inheritance lines wear their own hue, and every arrowhead reads at its end', async ({
  page,
}) => {
  await openSchema(page)
  // an "is a" line is dashed, and purple at rest: more blue than green, and not the grey of a
  // line that only joins two cards
  const inherits = sceneCanvas(page).locator('g.scene-link[data-inherits]:not([data-hidden])')
  await expect(inherits.first()).toBeVisible()
  const hue = (selector: string) =>
    inherits
      .first()
      .locator(selector)
      .evaluate((element) => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        const context = canvas.getContext('2d')!
        context.fillStyle = getComputedStyle(element).stroke
        context.fillRect(0, 0, 1, 1)
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
      })
  for (const part of ['.scene-link-stroke', '.scene-link-arrow']) {
    const [red, green, blue] = (await hue(part)) as [number, number, number]
    expect(blue - green, part).toBeGreaterThan(25)
    expect(red - green, part).toBeGreaterThan(10)
  }
  await expect(inherits.first().locator('.scene-link-stroke')).toHaveAttribute(
    'data-dashed',
    'true',
  )

  // an arrowhead is as long as it is easy to see, on every directed line
  const heads = await sceneCanvas(page)
    .locator('g.scene-link:not([data-hidden]) .scene-link-arrow')
    .evaluateAll((arrows) =>
      arrows.map((arrow) => {
        const box = (arrow as SVGPathElement).getBBox()
        return Math.max(box.width, box.height)
      }),
    )
  expect(heads.length).toBeGreaterThan(3)
  for (const head of heads) expect(head).toBeGreaterThanOrEqual(8.9)
})

test('zoomed far out, a card keeps its icon, grown with its name', async ({ page }) => {
  await openSchema(page)
  const canvas = sceneCanvas(page)
  const header = canvas.locator('.scene-box[data-box-id="class.Team"] .scene-box-header')
  const near = await header.locator('svg').first().boundingBox()
  for (let step = 0; step < 6; step += 1) {
    if ((await canvas.getAttribute('data-tier')) === 'far') break
    await page.getByRole('button', { name: 'Zoom out' }).click()
  }
  await expect(canvas).toHaveAttribute('data-tier', 'far')
  // the icon is still drawn before the name, and both are larger than the zoom alone would leave
  // them: the header is scaled up inside its card
  await expect(header.locator('svg').first()).toBeVisible()
  const zoom = Number(
    await header.evaluate((element) => (element as HTMLElement).style.zoom || '1'),
  )
  expect(zoom).toBeGreaterThan(1)
  const far = await header.locator('svg').first().boundingBox()
  const scale = await canvas
    .locator('.scene-world')
    .evaluate((world) => new DOMMatrix(getComputedStyle(world).transform).a)
  expect(far!.width / scale).toBeGreaterThan(16 * 1.05)
  expect(near!.width).toBeGreaterThan(0)
})
