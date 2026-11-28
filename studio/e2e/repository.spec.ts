import { expect, openSchema, test } from './test'

/**
 * The Studio says which folder it reads and whether that folder is a git repository, at every
 * level: a mark and what is checked out in the header; opened, the folder in full. The fixture
 * stands inside this repository, in `studio/e2e/fixture`.
 */

const chip = (page: import('@playwright/test').Page) => page.getByTestId('repository-chip')
const popover = (page: import('@playwright/test').Page) => page.getByTestId('repository-popover')

test('the header says the folder is a git repository, and reads it in full when opened', async ({
  page,
  request,
}) => {
  const read = await (await request.get('/api/workspace/repository')).json()
  expect(read.git).not.toBeNull()
  expect(read.git.within).toBe('studio/e2e/fixture')
  expect(read.root.endsWith('/studio/e2e/fixture')).toBe(true)

  await openSchema(page)
  // lit: a repository; the suite writes its own state under the folder, so it may differ from HEAD
  await expect(chip(page)).toHaveAttribute('data-repository', /^(clean|changed)$/)
  await expect(chip(page).locator('[data-repository-mark]')).toHaveCount(1)
  await expect(chip(page)).toHaveAttribute('aria-label', /^git repository, /)

  await chip(page).click()
  await expect(popover(page).locator('[data-repository-facts="git"]')).toBeVisible()
  await expect(popover(page).locator('[data-repository-root]')).toHaveText(read.root)
  await expect(popover(page)).toContainText('studio/e2e/fixture/ in ')
  await expect(popover(page).locator('[data-repository-changed]')).toHaveCount(1)
  // a repository is never offered to be made again
  await expect(popover(page).locator('[data-action="init-repository"]')).toHaveCount(0)

  // the Workspace page reads the same folder
  await page.keyboard.press('Escape')
  await page.goto('/workspace')
  const folder = page.locator('[data-workspace-section="folder"]')
  await expect(folder.locator('[data-repository-root]')).toHaveText(read.root)
  await expect(folder.locator('[data-repository-mark]')).toHaveAttribute(
    'data-repository-mark',
    /^(clean|changed)$/,
  )
})

test('a folder that is no repository says so and offers to become one', async ({ page }) => {
  // The fixture is in a repository: the server's answers are stood in for, and nothing is written.
  const root = '/work/shop'
  let asked: unknown
  let made = false
  await page.route('**/api/workspace/repository', async (route) => {
    if (route.request().method() === 'POST') {
      asked = route.request().postDataJSON()
      made = true
      await route.fulfill({
        json: {
          ok: true,
          ignored: true,
          repository: {
            root,
            git: { top: root, within: '', branch: 'main', changed: 1, worktrees: [] },
          },
        },
      })
      return
    }
    await route.fulfill({
      json: made
        ? { root, git: { top: root, within: '', branch: 'main', changed: 1, worktrees: [] } }
        : { root, git: null, absent: 'not-a-repository' },
    })
  })

  await openSchema(page)
  await expect(chip(page)).toHaveAttribute('data-repository', 'none')
  await expect(chip(page)).toHaveAttribute('aria-label', 'This folder is not a git repository')
  await expect(chip(page).locator('[data-repository-mark="none"]')).toHaveCount(1)

  await chip(page).click()
  await expect(popover(page).locator('[data-repository-absent="not-a-repository"]')).toBeVisible()
  await popover(page).locator('[data-action="init-repository"]').click()
  expect(asked).toEqual({ action: 'init' })

  // the folder reads as a repository at once: a branch with no commit yet
  await expect(chip(page)).toHaveAttribute('data-repository', 'changed')
  await expect(popover(page).locator('[data-repository-branch]')).toHaveText('main')
  await expect(popover(page)).toContainText('no commit yet')
  await expect(popover(page).locator('[data-repository-changed]')).toHaveText('1 file to commit')
  await expect(popover(page).locator('[data-action="init-repository"]')).toHaveCount(0)
})
