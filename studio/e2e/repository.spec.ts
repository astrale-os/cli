import { expect, FIXTURE_ID, openSchema, PEER_ID, test, type Page } from './test'

/**
 * The header's first crumb names the folder the Studio reads, by its repository, with its git
 * mark and what is checked out. Beside the name, the branch opens the folder in full: its path
 * to copy, another folder to open, its branch and what is uncommitted, its working trees. The
 * fixture stands inside this repository, in `studio/e2e/fixture`.
 */

const crumb = (page: Page) => page.getByTestId('level-workspace')
const chip = (page: Page) => page.getByTestId('repository-chip')
const popover = (page: Page) => page.getByTestId('repository-popover')

test('the first crumb names the repository and its branch, and reads the folder when opened', async ({
  page,
  request,
  context,
}) => {
  const read = await (await request.get('/api/workspace/repository')).json()
  expect(read.git).not.toBeNull()
  expect(read.git.within).toBe('studio/e2e/fixture')
  expect(read.root.endsWith('/studio/e2e/fixture')).toBe(true)

  await openSchema(page)
  // the crumb wears the git mark: lit, a repository; the suite writes its own state under the
  // folder, so it may differ from HEAD
  await expect(crumb(page).locator('[data-repository-mark]')).toHaveAttribute(
    'data-repository-mark',
    /^(clean|changed)$/,
  )
  await expect(chip(page)).toHaveAttribute('data-repository', /^(clean|changed)$/)
  await expect(chip(page)).toHaveAttribute('aria-label', /, git repository, /)
  // the name still opens the Workspace level
  await crumb(page).click()
  await expect(crumb(page)).toHaveAttribute('aria-current', 'page')

  await chip(page).click()
  await expect(popover(page).locator('[data-repository-facts="git"]')).toBeVisible()
  // the path reads on one line and is copied whole
  const path = popover(page).locator('[data-repository-root]')
  await expect(path).toHaveAttribute('data-repository-root', read.root)
  await expect(path).toHaveAttribute('title', read.root)
  await expect(path).toContainText('e2e/fixture')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await popover(page).locator('[data-action="copy-path"]').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(read.root)

  await expect(popover(page).locator('[data-repository-branch]')).toHaveCount(1)
  await expect(popover(page).locator('[data-repository-changed]')).toHaveCount(1)
  // where the folder is in its repository is said only when it is not its top
  await expect(popover(page).locator('[data-repository-within]')).toHaveText('studio/e2e/fixture')
  // a repository is never offered to be made again
  await expect(popover(page).locator('[data-action="init-repository"]')).toHaveCount(0)

  // the Workspace page reads the same folder
  await page.keyboard.press('Escape')
  const folder = page.locator('[data-workspace-section="folder"]')
  await expect(folder.locator('[data-repository-root]')).toHaveAttribute(
    'data-repository-root',
    read.root,
  )
})

test('a folder that is no repository says so and offers to become one', async ({ page }) => {
  // The fixture is in a repository: the server's answers are stood in for, and nothing is written.
  const root = '/work/shop'
  const made = {
    root,
    display: root,
    git: { top: root, within: '', branch: 'main', changed: 1, worktrees: [] },
  }
  let asked: unknown
  let initialized = false
  await page.route('**/api/workspace/repository', async (route) => {
    if (route.request().method() === 'POST') {
      asked = route.request().postDataJSON()
      initialized = true
      await route.fulfill({ json: { ok: true, ignored: true, repository: made } })
      return
    }
    await route.fulfill({
      json: initialized ? made : { root, display: root, git: null, absent: 'not-a-repository' },
    })
  })

  await openSchema(page)
  // the folder is called by its own name, its mark struck through
  await expect(crumb(page)).toContainText('shop')
  await expect(crumb(page).locator('[data-repository-mark="none"]')).toHaveCount(1)
  await expect(chip(page)).toHaveAttribute('data-repository', 'none')
  await expect(chip(page)).toHaveAttribute('aria-label', 'shop is not a git repository')

  await chip(page).click()
  await expect(popover(page).locator('[data-repository-absent="not-a-repository"]')).toBeVisible()
  await popover(page).locator('[data-action="init-repository"]').click()
  expect(asked).toEqual({ action: 'init' })

  // the folder reads as a repository at once: a branch with no commit yet
  await expect(chip(page)).toHaveAttribute('data-repository', 'changed')
  await expect(popover(page).locator('[data-repository-branch]')).toHaveText('main')
  await expect(popover(page)).toContainText('no commit yet')
  await expect(popover(page).locator('[data-repository-changed]')).toHaveText('1 uncommitted file')
  await expect(popover(page).locator('[data-action="init-repository"]')).toHaveCount(0)
})

test('another folder is opened from the selector: the Studio reads its Domains from then on', async ({
  page,
  request,
}) => {
  const domainIds = async () =>
    ((await (await request.get('/api/workspace')).json()) as { id: string }[])
      .map((domain) => domain.id)
      .sort()
  const here: string = (await (await request.get('/api/workspace/repository')).json()).root
  expect(await domainIds()).toEqual([FIXTURE_ID, PEER_ID].sort())
  const stateOf = async () => (await request.get('/api/workspace/state')).json()
  const { workspace: left } = await stateOf()
  try {
    await openSchema(page)
    await chip(page).click()
    await popover(page).locator('[data-action="open-folder"]').click()
    const input = popover(page).getByLabel('The folder to open')

    // a path that leads nowhere is refused, in place, and nothing changes
    await input.fill(`${here}/nowhere`)
    await input.press('Enter')
    await expect(popover(page).locator('[data-open-error]')).toHaveText(
      `Nothing is at ${here}/nowhere.`,
    )
    expect(await domainIds()).toEqual([FIXTURE_ID, PEER_ID].sort())

    // one Domain's folder, opened as a Workspace of its own
    await input.fill(`${here}/peer`)
    await input.press('Enter')
    await expect(page).toHaveURL(/\/workspace$/)
    await expect.poll(domainIds).toEqual([PEER_ID])
    await expect(crumb(page)).toHaveAttribute('aria-current', 'page')
    await chip(page).click()
    await expect(popover(page).locator('[data-repository-root]')).toHaveAttribute(
      'data-repository-root',
      `${here}/peer`,
    )
    await expect(popover(page).locator('[data-repository-within]')).toHaveText(
      'studio/e2e/fixture/peer',
    )
    // the Studio's own state is the folder's: a page that read the other folder saves nothing here
    const opened = await stateOf()
    expect(opened.workspace).not.toBe(left)
    const stale = await request.post('/api/workspace/state', {
      data: { action: 'update', workspace: left, state: { ...opened, readerDomainId: 'stale' } },
    })
    expect(stale.status()).toBe(409)
    expect((await stateOf()).readerDomainId).toBe(opened.readerDomainId)

    // opened again from elsewhere, the first folder reaches this page too: it starts again there
    await request.post('/api/workspace/open', { data: { path: here } })
    await expect.poll(domainIds).toEqual([FIXTURE_ID, PEER_ID].sort())
    await chip(page).click()
    await expect(popover(page).locator('[data-repository-root]')).toHaveAttribute(
      'data-repository-root',
      here,
    )
  } finally {
    // the suite's folder again, whatever happened above, with its Domains read anew
    await request.post('/api/workspace/open', { data: { path: here } })
    await expect.poll(domainIds).toEqual([FIXTURE_ID, PEER_ID].sort())
    await expect
      .poll(
        async () =>
          (await request.get(`/api/domain/${encodeURIComponent(FIXTURE_ID)}/bundle`)).ok(),
        { timeout: 60_000 },
      )
      .toBe(true)
  }
  // and the folder comes back as it was: its own state, and its first Domain the one a page opens on
  expect((await stateOf()).workspace).toBe(left)
  await openSchema(page)
})
