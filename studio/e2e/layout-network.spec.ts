import { expect, openSchema, sceneCanvas, test, type Page } from './test'

/**
 * A Schema's relationships are a network, not a flow: Structure lays it out by what is linked to
 * what. Linked cards stand close, no two crowd each other, each Domain reached is one tidy column
 * or row beside the open Domain, and the same Schema is laid out the same way every time.
 */

interface Placed {
  id: string
  kind: string
  area: string | null
  x: number
  y: number
  width: number
  height: number
}

/** Every card and module the canvas draws, where it stands in the world. */
const placed = (page: Page): Promise<Placed[]> =>
  sceneCanvas(page)
    .locator('.scene-box')
    .evaluateAll((boxes) =>
      boxes.flatMap((box) => {
        const element = box as HTMLElement
        const at = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(element.style.transform)
        if (!at) return []
        return [
          {
            id: element.dataset.boxId ?? '',
            kind: element.dataset.boxKind ?? '',
            area: element.dataset.area ?? null,
            x: Number(at[1]),
            y: Number(at[2]),
            width: element.offsetWidth,
            height: element.offsetHeight,
          },
        ]
      }),
    )

/** Every Domain's frame, where it stands in the world. */
const frames = (page: Page) =>
  sceneCanvas(page)
    .locator('.scene-area')
    .evaluateAll((areas) =>
      areas.flatMap((area) => {
        const element = area as HTMLElement
        const at = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(element.style.transform)
        if (!at) return []
        return [
          {
            id: element.dataset.areaId ?? '',
            reached: element.dataset.reached === 'true',
            x: Number(at[1]),
            y: Number(at[2]),
            width: element.offsetWidth,
            height: element.offsetHeight,
          },
        ]
      }),
    )

const gapBetween = (a: Placed, b: Placed) =>
  Math.max(
    a.x - (b.x + b.width),
    b.x - (a.x + a.width),
    a.y - (b.y + b.height),
    b.y - (a.y + a.height),
  )

test('a Schema is laid out as a network: cards apart, each reached Domain a tidy column beside it', async ({
  page,
}) => {
  await openSchema(page)
  const cards = (await placed(page)).filter((box) => box.kind === 'node')
  expect(cards.length).toBeGreaterThan(8)
  // no two cards crowd each other, whatever frame each stands in
  for (const [index, a] of cards.entries())
    for (const b of cards.slice(index + 1))
      expect(gapBetween(a, b), `${a.id} ${b.id}`).toBeGreaterThan(16)

  const areas = await frames(page)
  const home = areas.find((area) => !area.reached)!
  const inside = (frame: (typeof areas)[number]) =>
    cards.filter(
      (card) =>
        card.x >= frame.x &&
        card.y >= frame.y &&
        card.x + card.width <= frame.x + frame.width &&
        card.y + card.height <= frame.y + frame.height,
    )
  for (const area of areas.filter((candidate) => candidate.reached)) {
    // a frame of its own, clear of the open Domain's
    const apart = Math.max(
      area.x - (home.x + home.width),
      home.x - (area.x + area.width),
      area.y - (home.y + home.height),
      home.y - (area.y + area.height),
    )
    expect(apart, area.id).toBeGreaterThan(60)
    // its Classes in one column, or one row
    const held = inside(area)
    expect(held.length, area.id).toBeGreaterThan(0)
    const column = new Set(held.map((card) => Math.round(card.x))).size === 1
    const row = new Set(held.map((card) => Math.round(card.y))).size === 1
    expect(column || row, area.id).toBe(true)
  }

  // the same Schema, read again, stands the same way
  await page.reload()
  await openSchema(page)
  const again = (await placed(page)).filter((box) => box.kind === 'node')
  expect(again.map(({ id, x, y }) => [id, Math.round(x), Math.round(y)])).toEqual(
    cards.map(({ id, x, y }) => [id, Math.round(x), Math.round(y)]),
  )
})
