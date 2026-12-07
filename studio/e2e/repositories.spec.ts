import type {
  ProjectRepositories,
  RepositoryBranches,
  RepositoryStanding,
} from '@shared/contracts/repositories'

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import { workspaceKey } from '../server/state/home'
import { studioRoot } from './dist'
import { fixture } from './studio-env'
import {
  chatInfo,
  expect,
  FIXTURE_ID,
  liveOn,
  PEER_ID,
  sceneBox,
  stubAgent,
  test,
  type Locator,
  type Page,
} from './test'

/**
 * The Project's repositories, in the bar. Each says the branch it is on and how it stands against
 * its remote's default branch, always: one quiet label says the worst of them (the branch, then a
 * tick, an arrow and a count, or a word) and opens on them. There, each one's branch can be
 * switched on a clean tree, Update fast-forwards what a fast-forward brings current, and Resolve
 * with agent has the Studio's agent merge what only a merge does. Live reads the instance: no
 * label there.
 *
 * The suite's fixture sits inside this repository, which it does not own: the Studio keeps no
 * repository of it, and every state below but the last is the Studio's answer stood in for. The
 * agent is always stood in for: no turn of a real agent ever starts here. The last opens a
 * Project of real repositories made for it, behind their remote.
 *
 * With `STUDIO_E2E_SHOTS` set to a folder, each state is saved there, in the light and the dark.
 */

const SHOTS = process.env.STUDIO_E2E_SHOTS
/** The fixture's second Domain, the one the real Project below holds. */
const PEER_ORIGIN = 'ops.studio-demo.astrale.ai'
const THEMES = ['light', 'dark'] as const

const label = (page: Page): Locator => page.getByTestId('repositories-label')
const popover = (page: Page): Locator => page.getByTestId('repositories-popover')
const rows = (page: Page): Locator => popover(page).getByTestId('repository-row')
const branchItems = (page: Page): Locator => popover(page).getByTestId('branch-item')
const search = (page: Page): Locator => popover(page).getByTestId('branch-search')

/** The bar's right end, and what hangs under it: the label, its tooltip, its popover. */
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

/** One repository's branches stood in for. */
async function branchesStandIn(page: Page, branches: RepositoryBranches): Promise<void> {
  await page.route('**/api/project/repositories/branches?*', (route) =>
    route.fulfill({ json: branches }),
  )
}

async function openProject(page: Page, theme: (typeof THEMES)[number] = 'light'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme })
  await page.goto('/project')
  await expect(page.getByTestId('project-level')).toBeVisible({ timeout: 60_000 })
  await expect(sceneBox(page, `domain:${FIXTURE_ID}`)).toBeVisible({ timeout: 60_000 })
}

/** The page regains focus: the Studio is asked to look again, and answers. */
async function refocus(page: Page): Promise<void> {
  const asked = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/project/repositories' &&
      response.request().method() === 'POST' &&
      response.request().postDataJSON()?.action === 'sync',
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await asked
}

const app = (over: Partial<RepositoryStanding> = {}): RepositoryStanding => ({
  name: 'app',
  branch: 'main',
  ...over,
})
const one = (standing: RepositoryStanding, keepUpToDate = true): ProjectRepositories => ({
  keepUpToDate,
  repositories: [standing],
})

const STATES = [
  {
    name: 'current',
    standing: one(app({ state: 'current' })),
    text: /^main$/,
    words: 'main, up to date',
  },
  {
    name: 'behind',
    standing: one(app({ state: 'behind', behind: 3, need: 'behind' }), false),
    text: /^main\s*3$/,
    words: 'main, 3 behind',
  },
  {
    name: 'diverged',
    standing: one(
      app({
        branch: 'feature/login',
        state: 'diverged',
        behind: 2,
        ahead: 1,
        need: 'other-branch',
        resolvable: true,
      }),
    ),
    text: /^feature\/login\s*diverged$/,
    words: 'feature/login, diverged',
  },
  {
    name: 'local-changes',
    standing: one(app({ state: 'local-changes', behind: 1, need: 'local-changes' })),
    text: /^main\s*local changes$/,
    words: 'main, local changes',
  },
  {
    name: 'offline',
    standing: one(app({ state: 'offline', need: 'offline' })),
    text: /^main$/,
    words: 'main, offline',
  },
  {
    name: 'detached',
    standing: one({ name: 'app', state: 'behind', behind: 1, need: 'other-branch' }),
    text: /^detached\s*1$/,
    words: 'detached, 1 behind',
  },
] as const

test('no repository in the Project: no label', async ({ page, request }) => {
  // the fixture's folder sits in a repository it does not own: the Studio keeps none of it
  const read = (await (
    await request.get('/api/project/repositories')
  ).json()) as ProjectRepositories
  expect(read).toEqual({ keepUpToDate: true, repositories: [] })
  await openProject(page)
  await expect(label(page)).toHaveCount(0)
})

test('each state: the branch, then a tick, an arrow and a count, or a word', async ({ page }) => {
  // the page opens once for each state in each theme
  test.slow()
  for (const state of STATES) {
    await page.unrouteAll()
    await standIn(page, state.standing)
    for (const theme of THEMES) {
      await openProject(page, theme)
      await expect(label(page)).toHaveCount(1)
      await expect(label(page)).toHaveText(state.text)
      await expect(label(page)).toHaveAttribute('aria-label', state.words)
      await expect(label(page)).toHaveAttribute(
        'data-state',
        state.standing.repositories[0]!.state!,
      )
      // never a commit
      await expect(label(page)).not.toContainText(/[0-9a-f]{7,}/)
      await label(page).hover()
      await expect(page.getByRole('tooltip')).toHaveText(state.words)
      await shot(page, `label-${state.name}-${theme}`)
    }
  }
})

test('several repositories: the worst says the Project; each in a row, opened on its own', async ({
  page,
}) => {
  const several: ProjectRepositories = {
    keepUpToDate: false,
    repositories: [
      app({ name: 'web', state: 'current' }),
      app({ state: 'behind', behind: 2, need: 'behind' }),
      app({
        name: 'lib',
        state: 'local-changes',
        behind: 1,
        need: 'local-changes',
        resolvable: true,
      }),
      app({ name: 'docs', state: 'offline', need: 'offline' }),
      app({
        name: 'kit',
        branch: 'feature',
        state: 'diverged',
        behind: 4,
        ahead: 2,
        need: 'other-branch',
        resolvable: true,
      }),
    ],
  }
  await branchesStandIn(page, { current: 'main', local: ['main'], remote: [] })
  for (const theme of THEMES) {
    let updated = false
    await page.route('**/api/project/repositories', async (route) => {
      if (route.request().postDataJSON()?.action === 'update') updated = true
      await route.fulfill({
        json: updated
          ? {
              ...several,
              repositories: several.repositories.map((repository) =>
                repository.name === 'app' ? app({ state: 'current' }) : repository,
              ),
            }
          : several,
      })
    })
    await openProject(page, theme)
    await expect(label(page)).toHaveText(/^feature\s*diverged$/)
    await expect(label(page)).toHaveAttribute('aria-label', 'kit: feature, diverged')
    await label(page).click()
    await expect(rows(page)).toHaveText([
      /^kit\s*feature\s*diverged$/,
      /^lib\s*main\s*local changes$/,
      /^app\s*main\s*2$/,
      /^docs\s*main$/,
      /^web\s*main$/,
    ])
    await expect(popover(page)).not.toContainText(/[0-9a-f]{7,}/)
    const update = popover(page).getByRole('button', { name: 'Update' })
    await expect(update).toBeVisible()
    await shot(page, `several-${theme}`, 320)

    // one opened: its branch, how it stands, what can be done; back to them all
    await rows(page).filter({ hasText: 'kit' }).click()
    const details = popover(page).getByTestId('repository-details')
    await expect(details).toHaveAttribute('data-name', 'kit')
    await expect(details.getByTestId('repository-standing')).toHaveText(
      /^feature\s*diverged\s*4\s*2$/,
    )
    await expect(details.getByRole('button', { name: 'Resolve with agent' })).toBeVisible()
    await expect(details.getByRole('button', { name: 'Update' })).toHaveCount(0)
    await shot(page, `several-one-${theme}`, 360)
    await popover(page).getByRole('button', { name: 'Repositories' }).click()
    await expect(rows(page)).toHaveCount(5)

    const asked = page.waitForRequest(
      (request) => request.method() === 'POST' && request.postDataJSON()?.action === 'update',
    )
    await update.click()
    await asked
    // what Update could do is done: the rest stays as it is, and Update goes
    await expect(rows(page).filter({ hasText: /^app/ })).toHaveText(/^app\s*main$/)
    await expect(update).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.unroute('**/api/project/repositories')
  }
})

test('its branch: switched from its list, searched by typing, refused in a word', async ({
  page,
}) => {
  const LONG = 'fix/upgrade-the-integrations-to-the-new-provider-catalog'
  const many: RepositoryBranches = {
    current: 'main',
    local: [
      'main',
      'feature/login',
      'feature/billing',
      'fix/typo',
      'release/2026-12',
      'spike/canvas',
      'docs/readme',
      'chore/deps',
      LONG,
    ],
    remote: ['feature/search', 'feature/export', 'hotfix/login'],
  }
  for (const theme of THEMES) {
    let branch = 'main'
    let refuse = false
    let blocked: RepositoryBranches['blocked']
    await page.route('**/api/project/repositories', async (route) => {
      const body = route.request().postDataJSON()
      if (body?.action === 'switch') {
        if (refuse)
          return route.fulfill({ status: 409, json: { error: 'Refused', refusal: 'refused' } })
        branch = body.branch
      }
      return route.fulfill({ json: one(app({ branch, state: 'current' })) })
    })
    await page.route('**/api/project/repositories/branches?*', (route) =>
      route.fulfill({
        json: { ...many, current: branch, ...(blocked ? { blocked } : {}) },
      }),
    )
    await openProject(page, theme)
    await label(page).click()
    const branches = popover(page).getByTestId('repository-branches')
    await expect(branches.getByText('Local', { exact: true })).toBeVisible()
    await expect(branches.getByText('Remote', { exact: true })).toBeVisible()
    await expect(branchItems(page)).toHaveCount(12)
    const current = branchItems(page).filter({ hasText: /^main$/ })
    await expect(current).toHaveAttribute('data-checked', 'true')
    // the keys start on the branch it is on: an Enter there switches nothing
    await expect(current).toHaveAttribute('data-selected', 'true')
    // the search shows at once, empty, and holds the keys
    const field = search(page).getByRole('combobox')
    await expect(field).toHaveAttribute('placeholder', 'Search branches')
    await expect(field).toHaveValue('')
    await expect(field).toBeFocused()
    // the list stops on a whole row: a heading and eight branches, the ninth below its edge
    const list = (await popover(page).locator('[cmdk-list]').boundingBox())!
    const eighth = (await branchItems(page).nth(7).boundingBox())!
    expect(eighth.y + eighth.height).toBeCloseTo(list.y + list.height, 0)
    // a long name loses its middle, never its end, and says itself whole on hover
    const long = branchItems(page).filter({ hasText: LONG })
    await expect(long).toHaveAttribute('title', LONG)
    const row = (await long.boundingBox())!
    const end = (await long.getByText('-catalog', { exact: true }).boundingBox())!
    expect(end.x + end.width).toBeLessThanOrEqual(row.x + row.width)
    await shot(page, `branches-${theme}`, 480)

    // typed: the list narrowed to what it finds
    await page.keyboard.type('login')
    await expect(field).toHaveValue('login')
    await expect(branchItems(page)).toHaveText(['feature/login', 'hotfix/login'])
    await shot(page, `branches-search-${theme}`, 300)
    // Escape empties the search and keeps the list open
    await page.keyboard.press('Escape')
    await expect(field).toHaveValue('')
    await expect(branchItems(page)).toHaveCount(12)

    // searched, then switched from the keys: the arrows move, Enter switches
    await page.keyboard.type('login')
    const asked = page.waitForRequest(
      (request) => request.method() === 'POST' && request.postDataJSON()?.action === 'switch',
    )
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    expect((await asked).postDataJSON()).toEqual({
      action: 'switch',
      repository: 'app',
      branch: 'hotfix/login',
    })
    await expect(label(page)).toHaveText(/^hotfix\/login$/)
    // the branch is switched: the search has served
    await expect(field).toHaveValue('')

    // git refused it: said in a word, nothing moved
    refuse = true
    await branchItems(page)
      .filter({ hasText: /^main$/ })
      .click()
    await expect(popover(page).getByTestId('switch-refusal')).toHaveText('Refused')
    await expect(label(page)).toHaveText(/^hotfix\/login$/)
    // typed after a click in the list, the keys still search it, never the Studio's shortcuts
    await page.keyboard.type('feat')
    await expect(field).toHaveValue('feat')
    await expect(page.getByText(/^Ask mode/)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(field).toHaveValue('')
    await expect(popover(page)).toBeVisible()

    // its own changes in the tree: no switch offered, and why, in a word
    blocked = 'local-changes'
    await page.keyboard.press('Escape')
    await refocus(page)
    await label(page).click()
    await expect(popover(page).getByTestId('branches-blocked')).toHaveText('Local changes')
    await expect(branchItems(page).first()).toHaveAttribute('aria-disabled', 'true')
    await shot(page, `branches-blocked-${theme}`, 480)
    await page.keyboard.press('Escape')
    await page.unrouteAll()
  }
})

test('Resolve with agent: its turn opens in front, the result said, the push left to the person', async ({
  page,
}) => {
  const CHAT = 'chat-resolve'
  const diverged = app({
    state: 'diverged',
    behind: 3,
    ahead: 1,
    need: 'diverged',
    resolvable: true,
  })
  const PHASES = {
    diverged,
    running: app({
      state: 'diverged',
      behind: 3,
      ahead: 1,
      need: 'diverged',
      resolution: { status: 'running', chatId: CHAT },
    }),
    resolved: app({
      state: 'current',
      ahead: 2,
      resolution: {
        status: 'resolved',
        chatId: CHAT,
        fileCount: 10,
        files: [
          'shop/schema.ts',
          'shop/views/orders.tsx',
          'shop/actions/checkout.ts',
          'shop/package.json',
          'shop/README.md',
          'billing/schema.ts',
          'billing/policies.ts',
          'billing/package.json',
        ],
        checks: 'passed',
        pushed: false,
      },
    }),
    unresolved: { ...diverged, resolution: { status: 'unresolved', chatId: CHAT } },
  } satisfies Record<string, RepositoryStanding>
  let phase: keyof typeof PHASES = 'diverged'
  let refuse = false
  await page.route('**/api/project/repositories', async (route) => {
    if (route.request().postDataJSON()?.action === 'resolve') {
      if (refuse)
        return route.fulfill({
          status: 409,
          json: { error: 'Agent working', refusal: 'agent-turn' },
        })
      phase = 'running'
    }
    return route.fulfill({ json: one(PHASES[phase]) })
  })
  await branchesStandIn(page, { current: 'main', local: ['main'], remote: [] })
  // the Studio's agent, stood in for: the chat its turn runs in
  await stubAgent(page, { chats: [chatInfo(CHAT, 'Bring app up to date', 'running')] })

  for (const theme of THEMES) {
    phase = 'diverged'
    await openProject(page, theme)
    await label(page).click()
    const resolveButton = popover(page).getByRole('button', { name: 'Resolve with agent' })
    await expect(resolveButton).toBeVisible()
    await shot(page, `resolve-offered-${theme}`, 300)
    const asked = page.waitForRequest(
      (request) => request.method() === 'POST' && request.postDataJSON()?.action === 'resolve',
    )
    await resolveButton.click()
    expect((await asked).postDataJSON()).toEqual({ action: 'resolve', repository: 'app' })
    // the popover gives way to the agent's chat, in front; the label says it is at work
    await expect(popover(page)).toHaveCount(0)
    await expect(page.locator(`[data-chat-tab="${CHAT}"]`)).toBeVisible()
    await expect(label(page)).toHaveAttribute('data-resolving', 'true')
    await label(page).click()
    const resolution = popover(page).getByTestId('repository-resolution')
    await expect(resolution).toHaveAttribute('data-status', 'running')
    await expect(resolveButton).toHaveCount(0)
    await shot(page, `resolve-running-${theme}`, 300)
    await page.keyboard.press('Escape')

    // merged: what changed, the checks, and the push the person's
    phase = 'resolved'
    await refocus(page)
    await expect(label(page)).toHaveAttribute('data-state', 'current')
    await expect(label(page)).not.toHaveAttribute('data-resolving')
    await label(page).click()
    await expect(resolution).toHaveAttribute('data-status', 'resolved')
    await expect(resolution).toContainText('Merged')
    await expect(resolution.getByTestId('resolution-files')).toHaveText('10 files')
    await expect(resolution.getByTestId('resolution-checks')).toHaveText('Checks pass')
    await expect(resolution.getByTestId('resolution-push')).toHaveText('Push when ready')
    await expect(resolution).toContainText('shop/schema.ts')
    await expect(resolution).toContainText('+2')
    await expect(popover(page).getByRole('button', { name: 'Resolve with agent' })).toHaveCount(0)
    await shot(page, `resolve-merged-${theme}`, 420)
    const selected = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === '/api/agent/chats' &&
        request.postDataJSON()?.action === 'select',
    )
    await resolution.getByRole('button', { name: 'Open chat' }).click()
    expect((await selected).postDataJSON()).toEqual({ action: 'select', chatId: CHAT })
    await expect(popover(page)).toHaveCount(0)

    // not resolved: said, the repository as it stood, and it can be asked again
    phase = 'unresolved'
    await refocus(page)
    await expect(label(page)).toHaveAttribute('data-state', 'diverged')
    await label(page).click()
    await expect(resolution).toHaveAttribute('data-status', 'unresolved')
    await expect(resolution).toContainText('Not resolved')
    await expect(resolveButton).toBeVisible()
    await shot(page, `resolve-unresolved-${theme}`, 340)

    // refused: why, in a word
    refuse = true
    await resolveButton.click()
    await expect(popover(page).getByTestId('resolve-refusal')).toHaveText('Agent working')
    refuse = false
    await page.keyboard.press('Escape')
  }
})

test('Live reads the instance: no label there', async ({ page }) => {
  await standIn(page, one(app({ state: 'diverged', need: 'diverged' })))
  await liveOn(page)
  await page.goto('/project')
  await expect(page.getByTestId('project-level')).toBeVisible({ timeout: 60_000 })
  await expect(label(page)).toHaveCount(0)
})

test('back on the page, the Studio is asked to look again', async ({ page }) => {
  await openProject(page)
  await refocus(page)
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

test('a real Project behind its remote: Update brings it current, its branch switched on a clean tree only', async ({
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
    // a colleague moves main on, and pushes a branch of theirs: the person's clone is behind
    // once fetched, and the branch is on the remote alone
    git(base, 'clone', '-q', join(base, 'remote.git'), 'colleague')
    const colleague = join(base, 'colleague')
    git(colleague, 'checkout', '-q', '-b', 'topic')
    writeFileSync(join(colleague, 'TOPIC.md'), 'A topic of theirs.\n')
    git(colleague, 'add', '-A')
    git(colleague, 'commit', '-q', '-m', 'topic')
    git(colleague, 'push', '-q', 'origin', 'topic')
    git(colleague, 'checkout', '-q', 'main')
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
    await expect(label(page)).toHaveAttribute('aria-label', 'main, 1 behind', { timeout: 60_000 })
    expect(git(clone, 'rev-parse', 'HEAD')).not.toBe(pushed)
    expect(existsSync(join(clone, 'peer', 'NOTES.md'))).toBe(false)

    // the same Domain on its own canvas, in a second page: there, its frame is what glows
    const canvas = await page.context().newPage()
    await canvas.goto(`/domain/${encodeURIComponent(domainId)}`)
    const frame = canvas.locator(`.scene-area[data-area-id="area.${PEER_ORIGIN}"]`)
    await expect(frame).toBeVisible({ timeout: 60_000 })

    await label(page).click()
    await expect(popover(page).getByTestId('repository-details')).toHaveAttribute(
      'data-name',
      'app',
    )
    await popover(page).getByRole('button', { name: 'Update' }).click()
    // the Domain's card glows once as its code moves under the person, its frame on its own
    // canvas too, and the label says it is current in both
    await expect(sceneBox(page, `domain:${domainId}`)).toHaveAttribute('data-refreshed')
    await expect(frame).toHaveAttribute('data-refreshed')
    await expect(label(page)).toHaveAttribute('aria-label', 'main, up to date')
    await expect(label(canvas)).toHaveAttribute('aria-label', 'main, up to date')
    await canvas.close()
    expect(git(clone, 'rev-parse', 'HEAD')).toBe(pushed)
    expect(git(clone, 'branch', '--show-current')).toBe('main')
    expect(existsSync(join(clone, 'peer', 'NOTES.md'))).toBe(true)
    await expect(sceneBox(page, `domain:${domainId}`)).not.toHaveAttribute('data-refreshed')

    // the colleague's branch, on the remote alone: switched to, made its own, following theirs
    await expect(popover(page).getByRole('button', { name: 'Update' })).toHaveCount(0)
    await expect(branchItems(page)).toHaveText(['main', 'topic'])
    await branchItems(page).filter({ hasText: 'topic' }).click()
    await expect(label(page)).toHaveText(/^topic/)
    expect(git(clone, 'branch', '--show-current')).toBe('topic')
    expect(git(clone, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toBe('origin/topic')
    await page.keyboard.press('Escape')

    // a change of the person's in a tracked file: no switch runs, and why is said in a word
    writeFileSync(join(clone, 'TOPIC.md'), 'An edit of mine.\n')
    await label(page).click()
    await expect(popover(page).getByTestId('branches-blocked')).toHaveText('Local changes')
    await expect(branchItems(page).filter({ hasText: 'main' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    const refused = await request.post('/api/project/repositories', {
      data: { action: 'switch', repository: 'app', branch: 'main' },
    })
    expect(refused.status()).toBe(409)
    expect(await refused.json()).toEqual({ error: 'Local changes', refusal: 'local-changes' })
    expect(git(clone, 'branch', '--show-current')).toBe('topic')
    expect(git(clone, 'diff', '--name-only')).toBe('TOPIC.md')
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
