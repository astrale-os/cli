/**
 * A Domain whose dependencies are not installed opens on what it needs, never on a bundler's
 * error: the Project says how many Domains need an install, the Schema level says what is wrong in
 * place of the canvas, an install that fails says why and offers to try again, and one that
 * succeeds brings the canvas by itself. The install is a stand-in pnpm (`fake-pnpm.sh`).
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { workspaceKey } from '../server/state/home'
import { expect, FIXTURE_ID, PEER_ID, sceneBox, test } from './test'

const FIXTURE = resolve(import.meta.dirname, 'fixture')
const PROJECT = resolve(import.meta.dirname, '..', 'test-results', 'dependencies-project')
const NOTES = join(PROJECT, 'notes')

/** The peer fixture's own packages, pinned as a lockfile of the Domain's own. */
const LOCKFILE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      '@astrale-os/adapter-cloudflare':
        specifier: 0.5.0-beta.226
        version: 0.5.0-beta.226
      '@astrale-os/sdk':
        specifier: 0.6.0-beta.71
        version: 0.6.0-beta.71

packages:

  '@astrale-os/adapter-cloudflare@0.5.0-beta.226':
    resolution: {integrity: sha512-e2e}

  '@astrale-os/sdk@0.6.0-beta.71':
    resolution: {integrity: sha512-e2e}

snapshots:

  '@astrale-os/adapter-cloudflare@0.5.0-beta.226': {}

  '@astrale-os/sdk@0.6.0-beta.71': {}
`

/** A Project of one Domain, the peer fixture's sources, with nothing installed. */
function writeProject(): void {
  rmSync(PROJECT, { recursive: true, force: true })
  mkdirSync(PROJECT, { recursive: true })
  cpSync(join(FIXTURE, 'peer'), NOTES, {
    recursive: true,
    filter: (source) => !/[/\\](node_modules|\.domain-studio)([/\\]|$)/u.test(source),
  })
  writeFileSync(join(NOTES, 'pnpm-lock.yaml'), LOCKFILE)
  // the first install fails
  writeFileSync(join(NOTES, 'FAIL_INSTALL'), '')
}

test('a Domain with nothing installed opens on one Install, and its canvas follows by itself', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  writeProject()
  const domainIds = async () =>
    ((await (await request.get('/api/workspace')).json()) as { id: string }[])
      .map((domain) => domain.id)
      .sort()
  try {
    const opened = await request.post('/api/workspace/open', { data: { path: PROJECT } })
    expect(await opened.json()).toMatchObject({ ok: true })
    await expect.poll(domainIds).toEqual([workspaceKey(NOTES)])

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
    await expect(setup).toContainText(`cd ${NOTES} && pnpm install --frozen-lockfile`)

    // the next one succeeds, and the canvas loads without another click
    rmSync(join(NOTES, 'FAIL_INSTALL'))
    await setup.getByRole('button', { name: 'Try again' }).click()
    await expect(sceneBox(page, 'class.Company')).toBeVisible({ timeout: 60_000 })
    await expect(setup).toHaveCount(0)
    await page.getByTestId('level-workspace').click()
    await expect(page.getByTestId('install-banner')).toHaveCount(0)
  } finally {
    // the suite's folder again, whatever happened above, with its Domains read anew
    await request.post('/api/workspace/open', { data: { path: FIXTURE } })
    await expect.poll(domainIds).toEqual([FIXTURE_ID, PEER_ID].sort())
    await expect
      .poll(
        async () =>
          (await request.get(`/api/domain/${encodeURIComponent(FIXTURE_ID)}/bundle`)).ok(),
        { timeout: 60_000 },
      )
      .toBe(true)
    rmSync(PROJECT, { recursive: true, force: true })
  }
})
