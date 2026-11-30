import { drag } from './arrange'
import { expect, openSchema, sceneCanvas, test, type Page } from './test'

/**
 * Routed lines are drawn curved or with right angles, as the reader chooses, on every canvas of
 * the Workspace. The choice changes the drawing only: the same lines join the same cards, a trunk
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

/** The longest arm of a path's bends: a right angle's corner is 8 at most. */
const widestBend = (d: string) => {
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

/** How far each visible name stands from the line it names, on screen. */
const namesOffTheirLines = (page: Page) =>
  page.evaluate(() => {
    const strokes = new Map(
      [...document.querySelectorAll<SVGGElement>('g.scene-link:not([data-hidden])')].map((link) => [
        link.dataset.linkMark ?? '',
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
  // a curved line bends wide: far wider than a right angle's corner
  expect(Math.max(...curved.map((line) => widestBend(line.d)))).toBeGreaterThan(24)
  const junctions = await sceneCanvas(page).locator('.scene-fan').count()

  // zoomed in, names are drawn
  for (let step = 0; step < 3; step += 1)
    await page.getByRole('button', { name: 'Zoom in' }).click()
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
  for (const line of angled) expect(widestBend(line.d), line.id).toBeLessThanOrEqual(8.05)
  expect(angled.some((line, index) => line.d !== curved[index]!.d)).toBe(true)

  // the choice is the Workspace's: Settings says the same, and a reload keeps it
  await expect
    .poll(async () => (await (await page.request.get('/api/workspace/state')).json()).edgeStyle)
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
  expect(Math.max(...after.map((line) => widestBend(line.d)))).toBeGreaterThan(24)
})
