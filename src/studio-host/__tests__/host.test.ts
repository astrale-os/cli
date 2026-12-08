import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The bookmarks are read under the home the process starts with: here, one of the test's own.
const priorHome = process.env.ASTRALE_HOME
const home = mkdtempSync(join(tmpdir(), 'cli-studio-host-'))
process.env.ASTRALE_HOME = home
const { cliStudioHost } = await import('..')
afterAll(() => {
  if (priorHome === undefined) delete process.env.ASTRALE_HOME
  else process.env.ASTRALE_HOME = priorHome
  rmSync(home, { recursive: true, force: true })
})

const bookmark = (instances: Record<string, { url: string; issuer?: string }>) =>
  writeFileSync(
    join(home, 'instances.json'),
    JSON.stringify({ version: 1, active: 'staging', instances }),
  )

test("Studio reads the CLI's bookmarks afresh: one another terminal adds is listed", async () => {
  bookmark({ staging: { url: 'https://staging.example' } })
  expect(await cliStudioHost.instances.bookmarks()).toEqual({
    active: 'staging',
    instances: { staging: { url: 'https://staging.example' } },
  })
  bookmark({
    staging: { url: 'https://staging.example' },
    team: { url: 'https://team.example', issuer: 'https://team.example' },
  })
  expect((await cliStudioHost.instances.bookmarks()).instances).toEqual({
    staging: { url: 'https://staging.example' },
    team: { url: 'https://team.example', issuer: 'https://team.example' },
  })
})
