import { expect, FIXTURE_ID, openSchema, PEER_ID, test, type Page } from './test'

/**
 * The header's top-left, one meaning per element. Home, under the Astrale symbol, opens the
 * Workspace overview. The folder crumb names the repository read: opened, a menu with its path to
 * copy and reveal, Open Folder… and the folders read lately. The checkout crumb wears the git mark and says what is checked out:
 * opened, the branch, what is uncommitted and the repository's working trees. The fixture stands
 * inside this repository, in `studio/e2e/fixture`.
 */

const home = (page: Page) => page.getByTestId('level-workspace')
const folderCrumb = (page: Page) => page.getByTestId('folder-crumb')
const folder = (page: Page) => page.getByTestId('folder-popover')
const checkoutCrumb = (page: Page) => page.getByTestId('checkout-crumb')
const checkout = (page: Page) => page.getByTestId('checkout-popover')

test('home, the folder and the checkout each read as themselves', async ({
  page,
  request,
  context,
}) => {
  const read = await (await request.get('/api/workspace/repository')).json()
  expect(read.git).not.toBeNull()
  expect(read.git.within).toBe('studio/e2e/fixture')
  expect(read.root.endsWith('/studio/e2e/fixture')).toBe(true)

  await openSchema(page)
  // home is the Astrale symbol; it is lit only on the overview it opens
  await expect(home(page)).toHaveAttribute('aria-label', 'Workspace overview')
  await expect(home(page)).not.toHaveAttribute('aria-current', 'page')
  await expect(home(page).locator('svg')).toHaveCount(1)
  // the tab says what is read, in which checkout, of which repository
  await expect(page).toHaveTitle(/^crm\.studio-demo\.astrale\.ai( · .+)? — .+$/)

  // the checkout wears the git mark: lit, a repository; the suite writes its own state under
  // the folder, so something may be uncommitted
  await expect(checkoutCrumb(page)).toHaveAttribute('data-repository', /^(clean|changed)$/)
  await expect(checkoutCrumb(page).locator('[data-repository-mark]')).toHaveCount(1)
  await expect(checkoutCrumb(page)).toHaveAttribute('aria-label', /^Checked out: /)
  await checkoutCrumb(page).click()
  await expect(checkout(page).locator('[data-repository-facts="git"]')).toBeVisible()
  await expect(checkout(page).locator('[data-repository-branch]')).toHaveCount(1)
  await expect(checkout(page).locator('[data-repository-changed]')).toHaveCount(1)
  // a repository is never offered to be made again
  await expect(checkout(page).locator('[data-action="init-repository"]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // the folder: its name and its path on one line, copied whole, shown in the file manager
  await folderCrumb(page).click()
  const path = folder(page).locator('[data-repository-root]')
  await expect(path).toHaveAttribute('data-repository-root', read.root)
  await expect(path).toHaveAttribute('title', read.root)
  await expect(path).toContainText('e2e/fixture')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await folder(page).locator('[data-action="copy-path"]').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(read.root)
  await expect(folder(page).locator('[data-action="reveal-folder"]')).toHaveCount(1)
  await expect(folder(page).locator('[data-action="open-folder"]')).toHaveText('Open Folder…')
  // no path is asked for until the system's dialog turns out to be missing
  await expect(folder(page).getByLabel('The folder to open')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // home opens the overview, which reads the same folder
  await home(page).click()
  await expect(home(page)).toHaveAttribute('aria-current', 'page')
  await expect(
    page.locator('[data-workspace-section="folder"] [data-repository-root]'),
  ).toHaveAttribute('data-repository-root', read.root)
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
  // the folder is called by its own name; the checkout says there is none, its mark struck through
  await expect(folderCrumb(page).locator('[data-folder-name]')).toHaveText('shop')
  await expect(checkoutCrumb(page).locator('[data-repository-mark="none"]')).toHaveCount(1)
  await expect(checkoutCrumb(page)).toHaveAttribute('data-repository', 'none')
  await expect(checkoutCrumb(page)).toHaveAttribute('aria-label', 'Not a git repository')

  await checkoutCrumb(page).click()
  await expect(checkout(page).locator('[data-repository-absent="not-a-repository"]')).toBeVisible()
  await checkout(page).locator('[data-action="init-repository"]').click()
  expect(asked).toEqual({ action: 'init' })

  // the folder reads as a repository at once: a branch with no commit yet
  await expect(checkoutCrumb(page)).toHaveAttribute('data-repository', 'changed')
  await expect(checkout(page).locator('[data-repository-branch]')).toHaveText('main')
  await expect(checkout(page)).toContainText('no commit yet')
  await expect(checkout(page).locator('[data-repository-changed]')).toHaveText('1 uncommitted file')
  await expect(checkout(page).locator('[data-action="init-repository"]')).toHaveCount(0)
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
    await folderCrumb(page).click()
    // Open Folder… asks through the system's dialog; this server offers none (a browser test
    // opens no dialog on the machine it runs on), so the path is typed
    await folder(page).locator('[data-action="open-folder"]').click()
    const input = folder(page).getByLabel('The folder to open')

    // a path that leads nowhere is refused, in place, and nothing changes
    await input.fill(`${here}/nowhere`)
    await input.press('Enter')
    await expect(folder(page).locator('[data-open-error]')).toHaveText(
      `Nothing is at ${here}/nowhere.`,
    )
    expect(await domainIds()).toEqual([FIXTURE_ID, PEER_ID].sort())

    // a folder chosen in the dialog (stood in for) is opened: one Domain's folder, as a
    // Workspace of its own
    await page.route('**/api/workspace/pick', (route) =>
      route.fulfill({ json: { status: 'picked', path: `${here}/peer` } }),
    )
    await folder(page).locator('[data-action="open-folder"]').click()
    await expect(page).toHaveURL(/\/workspace$/)
    await expect.poll(domainIds).toEqual([PEER_ID])
    await expect(home(page)).toHaveAttribute('aria-current', 'page')
    await folderCrumb(page).click()
    await expect(folder(page).locator('[data-repository-root]')).toHaveAttribute(
      'data-repository-root',
      `${here}/peer`,
    )
    // the folder left leads the recent ones
    const back = folder(page).locator('[data-recent-folder]').first()
    await expect(back).toHaveAttribute('data-recent-folder', here)
    await expect(back).toContainText('fixture')
    // the Studio's own state is the folder's: a page that read the other folder saves nothing here
    const opened = await stateOf()
    expect(opened.workspace).not.toBe(left)
    const stale = await request.post('/api/workspace/state', {
      data: { action: 'update', workspace: left, state: { ...opened, readerDomainId: 'stale' } },
    })
    expect(stale.status()).toBe(409)
    expect((await stateOf()).readerDomainId).toBe(opened.readerDomainId)

    // one click on it and the Studio reads the first folder again
    await back.click()
    await expect.poll(domainIds).toEqual([FIXTURE_ID, PEER_ID].sort())
    await expect(folder(page)).toHaveCount(0)
    await folderCrumb(page).click()
    await expect(folder(page).locator('[data-repository-root]')).toHaveAttribute(
      'data-repository-root',
      here,
    )
    await expect(folder(page).locator(`[data-recent-folder="${here}/peer"]`)).toHaveCount(1)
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
