import type { ProjectRepositories } from '@shared/contracts/repositories'

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import { workspaceKey } from '../server/state/home'
import { studioRoot } from './dist'
import { fixture } from './studio-env'
import {
  expect,
  FIXTURE_ID,
  liveOn,
  PEER_ID,
  sceneBox,
  test,
  type Locator,
  type Page,
} from './test'

/**
 * The Project's repositories, in the bar. The Studio keeps each current with its main branch by
 * itself, so the normal case says nothing at all; when keeping one current takes the person, one
 * quiet mark says the worst of what it takes in a word, and opens on the repositories involved,
 * with Update only when a fast-forward brings them current. "Keep up to date" is a Project
 * setting. Live reads the instance: no mark there.
 *
 * The suite's fixture sits inside this repository, which it does not own: the Studio keeps no
 * repository of it, and every state below but the last is the Studio's answer stood in for. The
 * last opens a Project of real repositories made for it, behind their remote.
 *
 * With `STUDIO_E2E_SHOTS` set to a folder, each state is saved there, in the light and the dark.
 */

const SHOTS = process.env.STUDIO_E2E_SHOTS
/** The fixture's second Domain, the one the real Project below holds. */
const PEER_ORIGIN = 'ops.studio-demo.astrale.ai'
const THEMES = ['light', 'dark'] as const

const signal = (page: Page): Locator => page.getByTestId('repositories-signal')
const popover = (page: Page): Locator => page.getByTestId('repositories-popover')

/** The bar's right end, and what hangs under it: the mark, its tooltip, its popover. */
async function shot(page: Page, name: string, height = 96): Promise<void> {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  const width = page.viewportSize()!.width
  await page.screenshot({
    path: join(SHOTS, `${name}.png`),
    clip: { x: width - 560, y: 0, width: 560, height },
    animations: 'disabled',
  })
}

/** Every answer of the Studio's repositories stood in for by `standing`. */
async function standIn(page: Page, standing: ProjectRepositories): Promise<void> {
  await page.route('**/api/project/repositories', (route) => route.fulfill({ json: standing }))
}

async function openProject(page: Page, theme: (typeof THEMES)[number] = 'light'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme })
  await page.goto('/project')
  await expect(page.getByTestId('project-level')).toBeVisible({ timeout: 60_000 })
  await expect(sceneBox(page, `domain:${FIXTURE_ID}`)).toBeVisible({ timeout: 60_000 })
}

const one = (need: ProjectRepositories['repositories'][number]): ProjectRepositories => ({
  keepUpToDate: need.need !== 'behind',
  repositories: [need],
})

const NEEDS = [
  {
    name: 'local-changes',
    standing: one({ name: 'app', need: 'local-changes' }),
    word: 'Local changes',
  },
  { name: 'diverged', standing: one({ name: 'app', need: 'diverged' }), word: 'Diverged' },
  {
    name: 'other-branch',
    standing: one({ name: 'app', need: 'other-branch', branch: 'feature' }),
    word: 'On feature',
  },
  { name: 'detached', standing: one({ name: 'app', need: 'other-branch' }), word: 'Detached' },
  { name: 'offline', standing: one({ name: 'app', need: 'offline' }), word: 'Offline' },
  { name: 'behind', standing: one({ name: 'app', need: 'behind' }), word: 'Behind' },
] as const

test('current: nothing in the bar, whether the Project holds repositories or not', async ({
  page,
  request,
}) => {
  // the fixture's folder sits in a repository it does not own: the Studio keeps none of it
  const read = (await (
    await request.get('/api/project/repositories')
  ).json()) as ProjectRepositories
  expect(read).toEqual({ keepUpToDate: true, repositories: [] })
  for (const theme of THEMES) {
    await openProject(page, theme)
    await expect(signal(page)).toHaveCount(0)
    await shot(page, `quiet-${theme}`)
  }
  // repositories each kept current say nothing either
  await standIn(page, { keepUpToDate: true, repositories: [{ name: 'app' }, { name: 'lib' }] })
  await openProject(page)
  await expect(signal(page)).toHaveCount(0)
})

test('each need: one quiet mark, its one word in the tooltip', async ({ page }) => {
  // the page opens once for each need in each theme
  test.slow()
  for (const need of NEEDS) {
    await page.unrouteAll()
    await standIn(page, need.standing)
    for (const theme of THEMES) {
      await openProject(page, theme)
      await expect(signal(page)).toHaveCount(1)
      await expect(signal(page)).toHaveAttribute('aria-label', need.word)
      // no prose in the bar: the mark is a glyph
      await expect(signal(page)).toHaveText('')
      await signal(page).hover()
      await expect(page.getByRole('tooltip')).toHaveText(need.word)
      await shot(page, `${need.name}-${theme}`)
    }
  }
})

test('the popover: the repositories involved, worst first, Update only when a fast-forward does it', async ({
  page,
}) => {
  const several: ProjectRepositories = {
    keepUpToDate: false,
    repositories: [
      { name: 'web' },
      { name: 'app', need: 'behind' },
      { name: 'lib', need: 'local-changes' },
      { name: 'docs', need: 'offline' },
    ],
  }
  for (const theme of THEMES) {
    await page.unrouteAll()
    let updated = false
    await page.route('**/api/project/repositories', async (route) => {
      const action = route.request().postDataJSON()?.action
      if (action === 'update') updated = true
      await route.fulfill({
        json: updated
          ? {
              ...several,
              repositories: [
                { name: 'web' },
                { name: 'app' },
                { name: 'lib', need: 'local-changes' },
                { name: 'docs', need: 'offline' },
              ],
            }
          : several,
      })
    })
    await openProject(page, theme)
    // one mark for the Project, its worst need
    await expect(signal(page)).toHaveCount(1)
    await expect(signal(page)).toHaveAttribute('aria-label', 'Local changes')
    await signal(page).click()
    const rows = popover(page).getByTestId('repository-row')
    await expect(rows).toHaveText([/^lib\s*Local changes$/, /^app\s*Behind$/, /^docs\s*Offline$/])
    // a current one is not listed, and nothing names a commit
    await expect(popover(page)).not.toContainText('web')
    await expect(popover(page)).not.toContainText(/[0-9a-f]{7,}/)
    const update = popover(page).getByRole('button', { name: 'Update' })
    await expect(update).toBeVisible()
    await shot(page, `popover-${theme}`, 280)

    const asked = page.waitForRequest(
      (request) => request.method() === 'POST' && request.postDataJSON()?.action === 'update',
    )
    await update.click()
    await asked
    // what Update could do is done: the rest stays as it is, and Update goes
    await expect(rows).toHaveText([/^lib\s*Local changes$/, /^docs\s*Offline$/])
    await expect(update).toHaveCount(0)
  }
})

test('no Update where a fast-forward cannot do it', async ({ page }) => {
  await standIn(page, {
    keepUpToDate: true,
    repositories: [
      { name: 'app', need: 'diverged' },
      { name: 'lib', need: 'other-branch', branch: 'feature' },
    ],
  })
  await openProject(page)
  await expect(signal(page)).toHaveAttribute('aria-label', 'Diverged')
  await signal(page).click()
  await expect(popover(page).getByTestId('repository-row')).toHaveText([
    /^app\s*Diverged$/,
    /^lib\s*On feature$/,
  ])
  await expect(popover(page).getByRole('button')).toHaveCount(0)
})

test('Live reads the instance: no mark there', async ({ page }) => {
  await standIn(page, one({ name: 'app', need: 'diverged' }))
  await liveOn(page)
  await page.goto('/project')
  await expect(page.getByTestId('project-level')).toBeVisible({ timeout: 60_000 })
  await expect(signal(page)).toHaveCount(0)
})

test('back on the page, the Studio is asked to look again', async ({ page }) => {
  await openProject(page)
  const asked = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === '/api/project/repositories' &&
      request.method() === 'POST' &&
      request.postDataJSON()?.action === 'sync',
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await asked
})

test('"Keep up to date" is a Project setting, on until turned off', async ({ page, request }) => {
  const keep = async () =>
    ((await (await request.get('/api/project/repositories')).json()) as ProjectRepositories)
      .keepUpToDate
  try {
    for (const theme of THEMES) {
      await openProject(page, theme)
      await page.getByRole('button', { name: 'Settings' }).click()
      const toggle = page.getByRole('switch', { name: 'Keep up to date' })
      await expect(toggle).toBeVisible()
      await expect(toggle).toBeChecked()
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true })
        await page
          .getByTestId('project-settings')
          .screenshot({ path: join(SHOTS, `settings-${theme}.png`), animations: 'disabled' })
      }
      await page.keyboard.press('Escape')
    }
    await page.getByRole('button', { name: 'Settings' }).click()
    const toggle = page.getByRole('switch', { name: 'Keep up to date' })
    // the switch says the new value at once; the Studio has it once the save lands
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect.poll(keep).toBe(false)
    await expect(toggle).toBeEnabled()
    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect.poll(keep).toBe(true)
  } finally {
    await request.post('/api/project/repositories', {
      data: { action: 'settings', keepUpToDate: true },
    })
  }
})

/* A Project of real repositories, behind their remote. */

/** git in `cwd`, as a person runs it: with a name, unsigned, never asking. */
const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Studio',
      '-c',
      'user.email=studio@example.dev',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim()

test('a real Project behind its remote: said Behind with "Keep up to date" off, brought current by Update', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000)
  const results = resolve(studioRoot, 'test-results')
  mkdirSync(results, { recursive: true })
  const base = mkdtempSync(join(results, 'repositories-'))
  const project = join(base, 'project')
  const clone = join(project, 'app')
  const domainId = workspaceKey(join(clone, 'peer'))
  const domainIds = async () =>
    ((await (await request.get('/api/project/domains')).json()) as { id: string }[])
      .map((domain) => domain.id)
      .sort()
  try {
    // the remote, and the person's clone of it holding a Domain, inside the Project's folder
    const seed = join(base, 'seed')
    mkdirSync(seed)
    git(seed, 'init', '-q', '-b', 'main')
    cpSync(join(fixture, 'peer'), join(seed, 'peer'), { recursive: true })
    git(seed, 'add', '-A')
    git(seed, 'commit', '-q', '-m', 'a Domain')
    git(base, 'clone', '-q', '--bare', seed, 'remote.git')
    mkdirSync(project)
    git(project, 'clone', '-q', join(base, 'remote.git'), 'app')
    // a colleague moves main on: the person's clone is behind once fetched
    git(base, 'clone', '-q', join(base, 'remote.git'), 'colleague')
    const colleague = join(base, 'colleague')
    writeFileSync(join(colleague, 'peer', 'NOTES.md'), 'From a colleague.\n')
    git(colleague, 'add', '-A')
    git(colleague, 'commit', '-q', '-m', 'notes')
    git(colleague, 'push', '-q', 'origin', 'main')
    const pushed = git(colleague, 'rev-parse', 'HEAD')

    // "Keep up to date" off for this Project, as the Studio keeps it: on this machine
    const state = join(results, 'astrale-home', 'studio', 'workspaces', workspaceKey(project))
    mkdirSync(state, { recursive: true })
    writeFileSync(join(state, 'repositories.json'), '{"keepUpToDate":false}\n')

    const opened = await request.post('/api/project/open', { data: { path: project } })
    expect((await opened.json()).ok).toBe(true)
    await expect.poll(domainIds).toEqual([domainId])
    await page.goto('/project')
    await expect(sceneBox(page, `domain:${domainId}`)).toBeVisible({ timeout: 90_000 })

    // fetched when the Project opened, and left where it was: off, it waits for the person
    await expect(signal(page)).toHaveAttribute('aria-label', 'Behind', { timeout: 60_000 })
    expect(git(clone, 'rev-parse', 'HEAD')).not.toBe(pushed)
    expect(existsSync(join(clone, 'peer', 'NOTES.md'))).toBe(false)

    // the same Domain on its own canvas, in a second page: there, its frame is what glows
    const canvas = await page.context().newPage()
    await canvas.goto(`/domain/${encodeURIComponent(domainId)}`)
    const frame = canvas.locator(`.scene-area[data-area-id="area.${PEER_ORIGIN}"]`)
    await expect(frame).toBeVisible({ timeout: 60_000 })

    await signal(page).click()
    await expect(popover(page).getByTestId('repository-row')).toHaveText([/^app\s*Behind$/])
    await popover(page).getByRole('button', { name: 'Update' }).click()
    // the Domain's card glows once as its code moves under the person, its frame on its own
    // canvas too, and the bar goes quiet in both
    await expect(sceneBox(page, `domain:${domainId}`)).toHaveAttribute('data-refreshed')
    await expect(frame).toHaveAttribute('data-refreshed')
    await expect(signal(page)).toHaveCount(0)
    await expect(signal(canvas)).toHaveCount(0)
    await canvas.close()
    expect(git(clone, 'rev-parse', 'HEAD')).toBe(pushed)
    expect(git(clone, 'branch', '--show-current')).toBe('main')
    expect(existsSync(join(clone, 'peer', 'NOTES.md'))).toBe(true)
    await expect(sceneBox(page, `domain:${domainId}`)).not.toHaveAttribute('data-refreshed')
  } finally {
    // the suite's folder again, whatever happened above, with its Domains read anew
    await request.post('/api/project/open', { data: { path: fixture } })
    await expect.poll(domainIds, { timeout: 60_000 }).toEqual([FIXTURE_ID, PEER_ID].sort())
    await expect
      .poll(
        async () =>
          (await request.get(`/api/domain/${encodeURIComponent(FIXTURE_ID)}/bundle`)).ok(),
        { timeout: 60_000 },
      )
      .toBe(true)
    if (resolve(base).startsWith(results + sep)) rmSync(base, { recursive: true, force: true })
  }
})
