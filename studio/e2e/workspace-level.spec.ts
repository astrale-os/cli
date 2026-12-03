import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { SchemaRevision } from '../shared/contracts/schema'
import type {
  ChangeReport,
  CompatibilityMatrix,
  CompatibilityVerdict,
  ProjectRead,
  Remote,
} from '../shared/contracts/versions'

import { autoArrange, bareOffset, drag, layoutWrite, placeOf } from './arrange'
import { readProjectAgain } from './registry'
import {
  expect,
  FIXTURE_ID,
  indexRail,
  indexRow,
  PEER_ID,
  sceneBox,
  sceneCanvas,
  test,
  type Page,
} from './test'

/**
 * The Project level (the `workspace` level in code) reads the Domains of the Project as cards,
 * what they depend on as links, what asks for action as one row per cause, the selected Domain as
 * sentences, and the registry. This Studio's astrale home is fresh and signed in to nothing, so
 * every registry fact answers "signed out" — a state the page must state, not hide.
 *
 * Publish is guarded twice over here: the E2E server runs with `ASTRALE_STUDIO_PUBLISH=off`,
 * so the Studio refuses every Publish before anything runs, and the look the dialog confirms
 * is a stub the server never issued. Only the refusal is ever reached.
 */

const crumb = (page: Page) => page.getByTestId('level-workspace')

async function openWorkspace(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await crumb(page).click()
  await expect(page.getByTestId('workspace-level')).toBeVisible()
}

test('the Project draws its Domains and what they depend on; the Index lists them in two groups', async ({
  page,
}) => {
  await openWorkspace(page)
  const crm = sceneBox(page, `domain:${FIXTURE_ID}`)
  await expect(crm).toContainText('Crm')
  await expect(crm).toContainText('0.0.0')
  // a state is a dot and a word; its sentence is the badge's title
  await expect(crm.locator('.scene-box-badge[data-dot]').first()).toHaveText('signed out')
  await expect(sceneBox(page, `domain:${PEER_ID}`)).toContainText('Ops')
  // a Domain depended on but not held is drawn too, outside the Project
  await expect(sceneBox(page, 'origin:kernel.astrale.ai')).toContainText('Kernel')
  await expect(sceneBox(page, 'origin:payments.studio-demo.astrale.ai')).toContainText('Payments')
  for (const alias of ['kernel', 'payments'])
    await expect(
      sceneCanvas(page).locator(`g.scene-link[data-select-id="dependency:${FIXTURE_ID}:${alias}"]`),
    ).toBeVisible()
  // at rest no line says its name; a selected Domain's lines do
  await expect(sceneCanvas(page).locator('.scene-label')).toHaveCount(0)
  await crm.click()
  await expect(sceneCanvas(page).locator('.scene-label').first()).toBeVisible()
  await page.keyboard.press('Escape')

  // the Index: the Project's Domains first, the ones outside it quieter, and no line
  const rail = indexRail(page)
  await expect(rail.locator('[data-index-row]')).toHaveText([
    /This Project\s*2/,
    /Crm/,
    /Ops/,
    /Outside this Project\s*2/,
    /Kernel/,
    /Payments/,
  ])
  await expect(indexRow(page, `domain:${FIXTURE_ID}`)).not.toHaveAttribute('data-index-quiet')
  await expect(indexRow(page, 'origin:kernel.astrale.ai')).toHaveAttribute('data-index-quiet')
  await expect(rail.locator('[data-index-row^="dependency:"]')).toHaveCount(0)
})

test('the Project panel asks for action in one row per cause, said in full once opened', async ({
  page,
}) => {
  await openWorkspace(page)
  const workspace = page.locator('[data-workspace-page="workspace"]')
  // signed out: one quiet row for every Domain it leaves unjudged, its words behind a click
  const signedOut = workspace.locator('[data-workspace-ask="session:signed-out"]')
  await expect(signedOut.getByRole('button')).toHaveText(/2 Domains\s*signed out/)
  await expect(signedOut.locator('[data-workspace-ask-state]')).toHaveAttribute(
    'data-workspace-ask-state',
    'muted',
  )
  await expect(signedOut.locator('[data-workspace-ask-detail]')).toHaveCount(0)
  await signedOut.getByRole('button', { name: /2 Domains/ }).click()
  await expect(signedOut.getByRole('button', { name: /2 Domains/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  const detail = signedOut.locator('[data-workspace-ask-detail]')
  await expect(detail).toContainText('Not signed in')
  await expect(detail.locator('[data-remote-command]')).toHaveText('astrale setup')
  // each Domain it concerns is selected on the map at a click
  await detail.locator(`[data-workspace-ask-domain="${FIXTURE_ID}"]`).click()
  await expect(page.locator('[data-workspace-page="domain"]')).toHaveAttribute(
    'data-domain-name',
    'Crm',
  )
  await page.keyboard.press('Escape')

  // the registry is read on demand: folded, its state on its row
  const registry = workspace.getByRole('button', { name: /^registry/i })
  await expect(registry).toHaveAttribute('aria-expanded', 'false')
  await expect(registry).toContainText('signed out')
  await registry.click()
  await expect(workspace.locator('[data-remote-status="signed-out"]').first()).toContainText(
    'Not signed in',
  )
})

test('each Domain is drawn by its own icon, on the map and in the Index', async ({ page }) => {
  // neither fixture Domain declares an icon: Ops is given one, as its local facts would carry it
  const art =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#2563eb"/></svg>'
  await page.route('**/api/project', async (route) => {
    const read = (await (await route.fetch()).json()) as ProjectRead
    for (const domain of read.domains)
      if (domain.domainId === PEER_ID && 'value' in domain.local) domain.local.value.icon = art
    await route.fulfill({ json: read })
  })
  await openWorkspace(page)
  const icon = (id: string) => sceneBox(page, id).locator('[data-domain-icon]')
  await expect(icon(`domain:${PEER_ID}`)).toHaveAttribute('data-domain-icon', 'declared')
  await expect(icon(`domain:${PEER_ID}`)).toHaveAttribute('src', /^data:image\/svg\+xml/)
  // a Domain that declares none keeps a filler of the same size; the Kernel wears its own mark
  await expect(icon(`domain:${FIXTURE_ID}`)).toHaveAttribute('data-domain-icon', 'none')
  await expect(icon('origin:kernel.astrale.ai')).toHaveAttribute('data-domain-icon', 'kernel')
  await expect(
    indexRow(page, `domain:${PEER_ID}`).locator('[data-domain-icon="declared"]'),
  ).toHaveCount(1)
  await expect(
    indexRow(page, `domain:${FIXTURE_ID}`).locator('[data-domain-icon="none"]'),
  ).toHaveCount(1)
  // a read still in flight when the test ends is no failure of it
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('the Project map keeps its arrangement on this machine, for a reload and another browser', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const ops = `domain:${PEER_ID}`
  const crm = `domain:${FIXTURE_ID}`
  await openWorkspace(page)
  await expect(sceneBox(page, ops)).toBeVisible()
  // nothing placed yet: there is nothing to forget
  await expect(autoArrange(page)).toBeDisabled()
  // The map is read once its cards say all they will, and are laid out for it: what a card says
  // sets its width, and so where the cards beside it stand. Here every Domain's changes end
  // unjudged.
  for (const id of [crm, ops]) await expect(sceneBox(page, id)).toContainText('unjudged')
  await expect(sceneCanvas(page)).not.toHaveAttribute('data-laying-out', /.*/)
  const arranged = await placeOf(page, ops, crm)

  // the drop is written to the Project's record, under the map's lens, and to no Domain
  const placedWrite = layoutWrite(page, 'set')
  const { dx, dy } = await bareOffset(page, ops)
  await drag(page, ops, dx, dy)
  const placedResponse = await placedWrite
  expect(new URL(placedResponse.url()).pathname).toBe('/api/workspace/layout')
  expect(placedResponse.request().postDataJSON()?.lens).toBe('map')
  const dropped = await placeOf(page, ops, crm)
  expect(dropped).not.toEqual(arranged)
  await expect(autoArrange(page)).toBeEnabled()
  const written = async () =>
    (
      (await (await request.get('/api/workspace/layout')).json()) as {
        lenses?: Record<string, Record<string, unknown>>
      }
    ).lenses ?? {}
  expect(Object.keys(await written())).toEqual(['map'])
  for (const domain of [FIXTURE_ID, PEER_ID]) {
    const layout = (await (
      await request.get(`/api/domain/${encodeURIComponent(domain)}/layout`)
    ).json()) as { lenses?: Record<string, unknown> }
    expect(layout.lenses ?? {}).toEqual({})
  }

  // a reload finds it where it was left (the level is not kept: the page opens on the Schema)
  await openWorkspace(page)
  await expect.poll(() => placeOf(page, ops, crm)).toEqual(dropped)

  // so does another browser
  const other = await browser.newContext({ baseURL })
  try {
    const second = await other.newPage()
    await openWorkspace(second)
    await expect.poll(() => placeOf(second, ops, crm)).toEqual(dropped)
  } finally {
    await other.close()
  }

  // Auto-arrange forgets the placement, on screen and on disk; its Undo restores both
  const forgotten = layoutWrite(page, 'reset')
  await autoArrange(page).click()
  await expect(page.getByText('The Project map is arranged automatically again')).toBeVisible()
  await expect.poll(() => placeOf(page, ops, crm)).toEqual(arranged)
  expect((await forgotten).ok()).toBe(true)
  expect((await written()).map).toBeUndefined()
  const restored = layoutWrite(page, 'set')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => placeOf(page, ops, crm)).toEqual(dropped)
  expect((await restored).ok()).toBe(true)
  await openWorkspace(page)
  await expect.poll(() => placeOf(page, ops, crm)).toEqual(dropped)
})

test('a Domain reads as its standing, its changes, where it publishes, and its dependencies', async ({
  page,
}) => {
  await openWorkspace(page)
  await sceneBox(page, `domain:${FIXTURE_ID}`).click()
  const domain = page.locator('[data-workspace-page="domain"]')
  await expect(domain).toHaveAttribute('data-domain-name', 'Crm')
  for (const section of ['standing', 'changes', 'publish', 'dependencies'])
    await expect(domain.locator(`[data-workspace-section="${section}"]`)).toBeVisible()
  // where it stands against the registry cannot be told signed out
  await expect(domain.locator('[data-relation="undetermined"]')).toBeVisible()
  await expect(domain.locator('[data-workspace-section="publish"]')).toContainText(
    'Publishes to development.',
  )
  const dependencies = domain.locator('[data-workspace-section="dependencies"]')
  await expect(dependencies).toContainText('Kernel')
  await expect(dependencies).toContainText('Payments')

  // a selected dependency link reads as its own page: clicked on its line, wherever it bends
  const middle = await sceneCanvas(page)
    .locator(`g.scene-link[data-select-id="dependency:${FIXTURE_ID}:payments"] .scene-link-hit`)
    .evaluate((el) => {
      const path = el as SVGPathElement
      const at = path.getPointAtLength(path.getTotalLength() / 2)
      const m = path.getScreenCTM()!
      return { x: at.x * m.a + at.y * m.c + m.e, y: at.x * m.b + at.y * m.d + m.f }
    })
  await page.mouse.click(middle.x, middle.y)
  await expect(page.locator('[data-workspace-page="dependency"]')).toBeVisible()
})

test('the Kernel has no Publications: the registry is never asked about it, and its pages say so', async ({
  page,
  request,
}) => {
  // the server's answer holds no registry read of the Kernel, and one of every other dependency
  const indexes = async () => {
    const read = (await (await request.get('/api/project')).json()) as ProjectRead
    const dependencies = read.domains.find((domain) => domain.domainId === FIXTURE_ID)?.dependencies
    if (dependencies?.state !== 'known') return dependencies?.state
    return Object.fromEntries(
      dependencies.value.dependencies.map((dependency) => [
        dependency.origin,
        dependency.index?.status ?? null,
      ]),
    )
  }
  await expect
    .poll(indexes)
    .toEqual({ 'kernel.astrale.ai': null, 'payments.studio-demo.astrale.ai': 'signed-out' })
  await openWorkspace(page)
  // signed out, every registry fact says so: the Kernel's card says none, it has none to read
  const kernel = sceneBox(page, 'origin:kernel.astrale.ai')
  await expect(sceneBox(page, 'origin:payments.studio-demo.astrale.ai')).toContainText('signed out')
  await expect(kernel).not.toContainText('signed out')

  await kernel.click()
  const origin = page.locator('[data-workspace-page="origin"]')
  await expect(origin).toHaveAttribute('data-origin', 'kernel.astrale.ai')
  await expect(origin.locator('[data-kernel-unpublished]')).toContainText(
    'The Kernel has no Publications: its Schema ships with the SDK a Domain is built with.',
  )
  await expect(origin.locator('[data-workspace-section="publications"]')).toHaveCount(0)
  await expect(origin.locator('[data-remote-status]')).toHaveCount(0)
  await expect(origin.locator('[data-workspace-section="used-by"]')).toContainText('Crm')

  // its link reads the revision built against, and judges no version
  await sceneBox(page, `domain:${FIXTURE_ID}`).click()
  await page
    .locator('[data-workspace-section="dependencies"] [data-dependency="kernel.astrale.ai"] button')
    .first()
    .click()
  const dependency = page.locator('[data-workspace-page="dependency"]')
  await expect(dependency.locator('[data-workspace-section="built-against"]')).toContainText(
    /Crm is built against Kernel Schema revision [0-9a-f]{8}\./,
  )
  await expect(dependency.locator('[data-workspace-section="verdicts"]')).toHaveCount(0)
  await expect(dependency.locator('[data-remote-status]')).toHaveCount(0)
})

test('a dependency warns only of versions above the one built against, in the warning hue', async ({
  page,
}) => {
  // Crm built against Payments 0.1.0: 0.2.0, newer, breaks; 0.0.9, which it is past, breaks too
  const sha = (seed: string) => `sha256:${seed.repeat(64).slice(0, 64)}` as SchemaRevision
  const verdict = (version: string, compatible: boolean): Remote<CompatibilityVerdict> => ({
    status: 'ok',
    readAt: new Date().toISOString(),
    value: {
      dependent: { domainId: FIXTURE_ID, origin: 'crm.studio-demo.astrale.ai', revision: sha('c') },
      target: {
        kind: 'publication',
        origin: 'payments.studio-demo.astrale.ai',
        version,
        revision: sha(version.slice(-1)),
      },
      sameRevisionAs: [],
      compatible,
      equivalent: version === '0.1.0',
      unsatisfied: [],
      evidence: { structure: 'sha256:structure', meaning: 'sha256:meaning' },
      scope: { capabilities: 'not-judged', held: false },
      judgedBy: { sdk: '0.0.0' },
      judgedAt: new Date().toISOString(),
    },
  })
  const matrix: CompatibilityMatrix = {
    domainId: FIXTURE_ID,
    origin: 'crm.studio-demo.astrale.ai',
    revision: sha('c'),
    dependencies: [
      {
        origin: 'payments.studio-demo.astrale.ai',
        builtAgainst: sha('0'),
        publications: {
          status: 'ok',
          readAt: new Date().toISOString(),
          value: [
            {
              version: '0.2.0',
              yanked: false,
              revision: sha('2'),
              verdict: verdict('0.2.0', false),
            },
            {
              version: '0.1.0',
              yanked: false,
              revision: sha('0'),
              verdict: verdict('0.1.0', true),
            },
            {
              version: '0.0.9',
              yanked: false,
              revision: sha('9'),
              verdict: verdict('0.0.9', false),
            },
          ],
        },
        local: null,
      },
    ],
  }
  // Crm's alone: Ops is read as it is, so the cause is Crm's alone too
  await page.route(`**/api/domain/${FIXTURE_ID}/versions/compatibility*`, (route) =>
    route.fulfill({ json: matrix }),
  )
  await openWorkspace(page)
  await sceneBox(page, `domain:${FIXTURE_ID}`).click()
  const link = sceneCanvas(page).locator(
    `g.scene-link[data-select-id="dependency:${FIXTURE_ID}:payments"]`,
  )
  await expect(sceneCanvas(page).locator('.scene-label', { hasText: 'newer' })).toHaveText(
    /breaks on 1 of 1 newer$/,
  )
  // at rest the line keeps the warning's own hue, an amber: more green than blue, and not a red
  const [red, green, blue] = await link.locator('.scene-link-stroke').evaluate((stroke) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d')!
    context.fillStyle = getComputedStyle(stroke).stroke
    context.fillRect(0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data]
  })
  expect(red).toBeGreaterThan(green!)
  expect(green! - blue!).toBeGreaterThan(25)

  await page.keyboard.press('Escape')
  // one row for the cause, its state in a few words; its sentence once opened
  const ask = page.locator(
    '[data-workspace-page="workspace"] [data-workspace-ask="breaks:payments.studio-demo.astrale.ai:"]',
  )
  await expect(ask.getByRole('button')).toHaveText(/Crm\s*breaks on 1 newer Payments/)
  await ask.getByRole('button').click()
  await expect(ask.locator('[data-workspace-ask-detail]')).toContainText(
    'Does not hold against 1 newer version of Payments.',
  )

  // on the link's page every version is still read; the one below is marked as past
  await sceneBox(page, `domain:${FIXTURE_ID}`).click()
  await page
    .locator(
      '[data-workspace-section="dependencies"] [data-dependency="payments.studio-demo.astrale.ai"] button',
    )
    .first()
    .click()
  const verdicts = page.locator(
    '[data-workspace-page="dependency"] [data-workspace-section="verdicts"]',
  )
  await expect(verdicts).toContainText('0.2.0 breaks it.')
  await expect(verdicts).toContainText('Crm is past 0.0.9, which no longer holds.')
  await expect(verdicts.locator('[data-verdict-row="0.0.9"]')).toContainText('past')
  await expect(verdicts.locator('[data-verdict-row="0.2.0"]')).not.toContainText('past')
})

/** The look the dialog takes, stubbed: accepted, nothing to compare. The server never issued it. */
async function stubLook(page: Page, revision: string) {
  await page.route('**/api/domain/*/versions/changes*', (route) => {
    const remote: Remote<ChangeReport> = {
      status: 'ok',
      readAt: new Date().toISOString(),
      value: {
        look: 'e2e-look-never-issued',
        origin: 'crm.studio-demo.astrale.ai',
        declared: '0.0.0',
        published: false,
        registry: 'unregistered',
        accepted: true,
        changes: [],
        revision: revision as ChangeReport['revision'],
        judgedAt: new Date().toISOString(),
        notes: [],
      },
    }
    return route.fulfill({ json: remote })
  })
}

test("the bar's refresh reads again where a Domain stands, its changes and its dependencies", async ({
  page,
}) => {
  // where every Domain stands and its dependencies are the Project read
  const paths = ['/api/project', `/api/domain/${encodeURIComponent(FIXTURE_ID)}/versions/changes`]
  const answered = new Map<string, number>()
  page.on('requestfinished', (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && paths.includes(path))
      answered.set(path, (answered.get(path) ?? 0) + 1)
  })
  const counts = () => paths.map((path) => answered.get(path) ?? 0)

  await openWorkspace(page)
  await sceneBox(page, `domain:${FIXTURE_ID}`).click()
  const domain = page.locator('[data-workspace-page="domain"]')
  await expect(domain.locator('[data-relation="undetermined"]')).toBeVisible()
  // every fact is read once, then held
  await expect.poll(() => counts().every((count) => count >= 1)).toBe(true)
  const before = counts()

  await page.getByRole('button', { name: 'Refresh domains' }).click()
  await expect(page.getByText('Domains refreshed')).toBeVisible()
  await expect
    .poll(() => counts().every((count, index) => count > before[index]!), { timeout: 30_000 })
    .toBe(true)
  await expect(domain.locator('[data-relation="undetermined"]')).toBeVisible()
})

test('Publish asks for every guard, then the Studio refuses it before anything runs', async ({
  page,
  request,
}) => {
  // A working tree with a file git does not track is no clean commit, wherever the suite runs:
  // publishing it as it is must be acknowledged.
  const untracked = join(import.meta.dirname, `.publish-spec-${process.pid}.tmp`)
  writeFileSync(untracked, '')
  try {
    // The Studio watches no untracked file: as after any change made outside it, the Project is
    // read again rather than served from a read an earlier spec made within its freshness.
    await readProjectAgain(request)
    const bundle = (await (
      await request.get(`/api/domain/${encodeURIComponent(FIXTURE_ID)}/bundle`)
    ).json()) as { schemaRevision: string }
    await stubLook(page, bundle.schemaRevision)
    const publishes: string[] = []
    page.on('request', (sent) => {
      if (sent.url().includes('/versions/publish')) publishes.push(sent.method())
    })

    await openWorkspace(page)
    await sceneBox(page, `domain:${FIXTURE_ID}`).click()
    await page.locator('[data-workspace-page="domain"] [data-action="publish"]').click()
    const dialog = page.locator('[data-publish-dialog="review"]')
    await expect(dialog).toBeVisible()

    // nothing is ready until every guard is answered, and each missing one is named
    const confirm = dialog.locator('[data-action="confirm-publish"]')
    await expect(confirm).toBeDisabled()
    await expect(dialog).toContainText('Choose an Environment.')
    await expect(dialog).toContainText('Type 0.0.0 to confirm.')

    await dialog.getByRole('radio', { name: /development/ }).check()
    await expect(dialog).not.toContainText('Choose an Environment.')
    await expect(confirm).toBeDisabled()
    const dirty = dialog.getByRole('checkbox', { name: /--allow-dirty/ })
    await expect(dirty).toBeVisible()
    await dirty.check()

    const typed = dialog.getByLabel('Type 0.0.0 to confirm')
    await typed.fill('0.0.1')
    await expect(confirm).toBeDisabled()
    await typed.fill('0.0.0')
    await expect(confirm).toBeEnabled()
    await expect(confirm).toHaveText('Publish 0.0.0 to development')
    expect(publishes).toEqual([])

    await confirm.click()
    const refused = page.locator('[data-publish-result="refused"]')
    await expect(refused).toBeVisible()
    await expect(refused).toHaveAttribute('data-refusal', 'publish-disabled')
    await expect(refused).toContainText('Nothing ran: the Studio refused before publishing.')
    expect(publishes).toEqual(['POST'])
  } finally {
    rmSync(untracked, { force: true })
  }
})
