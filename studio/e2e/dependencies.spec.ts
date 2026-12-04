/**
 * A Domain whose dependencies are not installed opens on what it needs, never on a bundler's
 * error: the Project says how many Domains need an install, the Schema level says what is wrong in
 * place of the canvas, an install that fails says why and offers to try again, and one that
 * succeeds brings the canvas by itself. A new Domain, which no lockfile pins yet, installs the same
 * way, by the reader's click, which writes its lockfile: the Studio never does it on its own. The
 * install is a stand-in pnpm (`fake-pnpm.sh`).
 */
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { workspaceKey } from '../server/state/home'
import { type APIRequestContext, expect, FIXTURE_ID, PEER_ID, sceneBox, test } from './test'

const FIXTURE = resolve(import.meta.dirname, 'fixture')

/** The peer fixture's own packages, pinned as a lockfile of the Domain's own. */
const LOCKFILE = readFileSync(join(import.meta.dirname, 'fake-pnpm-lock.yaml'), 'utf8')

/** A Project of one Domain, `notes`, in a folder of its own outside this repository. */
interface Project {
  path: string
  notes: string
}

/**
 * A Project of one Domain, the peer fixture's sources, with nothing installed: pinned by a
 * lockfile whose first install fails, or as Create leaves a new one, a pnpm workspace of its own
 * that no lockfile pins yet. It sits outside this repository, whose own packages would otherwise
 * provide the Domain's.
 */
function writeProject({ lockfile }: { lockfile: boolean }): Project {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'studio-e2e-dependencies-')))
  const notes = join(path, 'notes')
  cpSync(join(FIXTURE, 'peer'), notes, {
    recursive: true,
    filter: (source) => !/[/\\](node_modules|\.domain-studio)([/\\]|$)/u.test(source),
  })
  if (lockfile) {
    writeFileSync(join(notes, 'pnpm-lock.yaml'), LOCKFILE)
    // the first install fails
    writeFileSync(join(notes, 'FAIL_INSTALL'), '')
  } else {
    writeFileSync(join(notes, 'pnpm-workspace.yaml'), "packages:\n  - 'frontend'\n")
  }
  return { path, notes }
}

const domainIds = async (request: APIRequestContext) =>
  ((await (await request.get('/api/project/domains')).json()) as { id: string }[])
    .map((domain) => domain.id)
    .sort()

/** Open the Project, its one Domain read. */
async function openProject(request: APIRequestContext, project: Project) {
  const opened = await request.post('/api/project/open', { data: { path: project.path } })
  expect(await opened.json()).toMatchObject({ ok: true })
  await expect.poll(() => domainIds(request)).toEqual([workspaceKey(project.notes)])
}

/** The suite's folder again, whatever happened, with its Domains read anew. */
async function reopenFixture(request: APIRequestContext, project: Project) {
  await request.post('/api/project/open', { data: { path: FIXTURE } })
  await expect.poll(() => domainIds(request)).toEqual([FIXTURE_ID, PEER_ID].sort())
  await expect
    .poll(
      async () => (await request.get(`/api/domain/${encodeURIComponent(FIXTURE_ID)}/bundle`)).ok(),
      { timeout: 60_000 },
    )
    .toBe(true)
  rmSync(project.path, { recursive: true, force: true })
}

test('a Domain with nothing installed opens on one Install, and its canvas follows by itself', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  const project = writeProject({ lockfile: true })
  try {
    await openProject(request, project)

    // the Project says it, once, by the Domain's folder, with one action for all
    await page.goto('/')
    await page.getByTestId('level-workspace').click()
    const banner = page.getByTestId('install-banner')
    await expect(banner.locator('[data-install-cause="install"]')).toHaveText(
      /notes\s*not installed/,
    )
    await expect(banner.getByRole('button', { name: 'Install' })).toBeVisible()
    // its card says it in a word or two
    await expect(page.locator('[data-badge="install needed"]')).toBeVisible()

    // the Domain says what is wrong in place of its canvas
    await page.goto('/')
    const setup = page.getByTestId('dependency-setup')
    await expect(setup).toHaveAttribute('data-dependency-view', 'install')
    await expect(setup).toContainText('Dependencies not installed')
    await expect(setup).toContainText('pnpm install --frozen-lockfile')
    await expect(page.getByText('No matching export')).toHaveCount(0)

    // an install that fails says pnpm's own reason, and how to run it by hand
    await setup.locator('[data-action="install-dependencies"]').click()
    await expect(setup).toHaveAttribute('data-dependency-view', 'failed', { timeout: 15_000 })
    await expect(setup.locator('[data-install-failure]')).toContainText('ERR_PNPM_FETCH_404')
    await expect(setup).toContainText(`cd ${project.notes} && pnpm install --frozen-lockfile`)

    // the next one succeeds, and the canvas loads without another click
    rmSync(join(project.notes, 'FAIL_INSTALL'))
    await setup.getByRole('button', { name: 'Try again' }).click()
    await expect(sceneBox(page, 'class.Company')).toBeVisible({ timeout: 60_000 })
    await expect(setup).toHaveCount(0)
    await page.getByTestId('level-workspace').click()
    await expect(page.getByTestId('install-banner')).toHaveCount(0)
  } finally {
    await reopenFixture(request, project)
  }
})

test('a new Domain, no lockfile yet, installs by one click, which writes its lockfile', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  const project = writeProject({ lockfile: false })
  const lockfile = join(project.notes, 'pnpm-lock.yaml')
  try {
    await openProject(request, project)
    // the Studio never installs it on its own: an install of every Domain that needs one leaves it
    const all = await request.post('/api/project/install', { data: {} })
    expect(await all.json()).toEqual({ runs: [], skipped: [] })
    expect(existsSync(lockfile)).toBe(false)

    // the Project says it quietly, with the one action, which says it writes the lockfile
    await page.goto('/')
    await page.getByTestId('level-workspace').click()
    const banner = page.getByTestId('install-banner')
    const cause = banner.locator('[data-install-cause="unpinned"]')
    await expect(cause).toHaveText(/notes\s*not installed/)
    await expect(cause.locator('[data-tone]')).toHaveAttribute('data-tone', 'muted')
    await expect(banner.locator('[data-writes-lockfile]')).toHaveText('Writes pnpm-lock.yaml')
    await expect(banner.getByRole('button', { name: 'Install' })).toBeVisible()
    await expect(page.locator('[data-badge="install needed"]')).toBeVisible()

    // the Domain offers the same Install in place of its canvas; the command waits, folded
    await page.goto('/')
    const setup = page.getByTestId('dependency-setup')
    await expect(setup).toHaveAttribute('data-dependency-view', 'unpinned')
    await expect(setup.getByRole('heading')).toHaveText(/Dependencies\s*not installed/)
    await expect(setup.getByRole('heading').locator('[data-tone]')).toHaveAttribute(
      'data-tone',
      'muted',
    )
    await expect(setup.locator('[data-writes-lockfile]')).toContainText('Writes pnpm-lock.yaml in')
    const command = setup.locator('[data-dependency-command]')
    await expect(command).toBeHidden()
    await setup.getByText('Run it yourself').click()
    await expect(command).toHaveText(`cd ${project.notes} && pnpm install`)

    // one click installs, writes the lockfile, and the canvas follows by itself
    await setup.getByRole('button', { name: 'Install' }).click()
    await expect(sceneBox(page, 'class.Company')).toBeVisible({ timeout: 60_000 })
    await expect(setup).toHaveCount(0)
    expect(readFileSync(lockfile, 'utf8')).toBe(LOCKFILE)
    await page.getByTestId('level-workspace').click()
    await expect(page.getByTestId('install-banner')).toHaveCount(0)
  } finally {
    await reopenFixture(request, project)
  }
})
