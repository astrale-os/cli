import { expect, inspector, openSchema, sceneBox, sceneCanvas, test, type Page } from './test'

/**
 * The area that holds another Domain's Classes, outside the open Domain's, is furniture you move:
 * grab it by its name and drag it, and its Classes travel with it, keeping their places inside
 * it. What it lands on makes room. Moving it selects nothing. Where it is dropped is where it
 * stays, across a reload: `multi-domain.spec.ts`'s, for an area drawn whole.
 */

const FRAME = 'area.payments.studio-demo.astrale.ai'
const MEMBERS = [
  'class.payments.studio-demo.astrale.ai:class.PaymentProcessor',
  'class.payments.studio-demo.astrale.ai:class.Payout',
]

/** Where each card stands in the world. */
const worldOf = (page: Page, id: string) =>
  sceneBox(page, id).evaluate((el) => {
    const transform = new DOMMatrixReadOnly((el as HTMLElement).style.transform)
    return { x: Math.round(transform.m41), y: Math.round(transform.m42) }
  })

test('the area of another Domain drags as one by its name, what it lands on makes room, and nothing is selected', async ({
  page,
}) => {
  await openSchema(page)
  const frame = sceneCanvas(page).locator(`.scene-area[data-area-id="${FRAME}"]`)
  await expect(frame).toBeVisible()
  await expect(frame).toHaveAttribute('data-reached', 'true')
  const before = await Promise.all(MEMBERS.map((id) => worldOf(page, id)))

  const label = (await frame.locator('.scene-area-label').boundingBox())!
  const grab = { x: label.x + 5, y: label.y + label.height / 2 }
  // towards the middle of the canvas, so the drop stays on it
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x - 80, grab.y + 40, { steps: 8 })
  await page.mouse.up()

  // every member moved by the same amount, so the frame kept its inside
  const after = await Promise.all(MEMBERS.map((id) => worldOf(page, id)))
  const shift = { x: after[0]!.x - before[0]!.x, y: after[0]!.y - before[0]!.y }
  expect(Math.abs(shift.x) + Math.abs(shift.y)).toBeGreaterThan(40)
  for (const [index, moved] of after.entries()) {
    expect(Math.abs(moved.x - before[index]!.x - shift.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(moved.y - before[index]!.y - shift.y)).toBeLessThanOrEqual(1)
  }
  // what it was dropped near made room: no card of the Schema sits inside the frame
  await expect
    .poll(() =>
      frame.evaluate((region, members) => {
        const r = region.getBoundingClientRect()
        return [...document.querySelectorAll<HTMLElement>('.scene-box[data-box-id]')]
          .filter((box) => !members.includes(box.dataset.boxId!))
          .filter((box) => {
            const b = box.getBoundingClientRect()
            return b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top
          })
          .map((box) => box.dataset.boxId)
      }, MEMBERS),
    )
    .toEqual([])
  await expect(inspector(page)).toHaveCount(0)
})
