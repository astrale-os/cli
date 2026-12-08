import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { STUDIO_CLI_DESCRIPTOR_ENV } from '../cli'
import { installTestHost } from '../test-host'
import { initWorkspaceRoot, workspaceRoot } from './root'
import { getStudioRuntime, initStudioRuntime } from './runtime'

const host = installTestHost({ cliVersion: '1.0.0-beta.7' })

const before = {
  descriptor: process.env[STUDIO_CLI_DESCRIPTOR_ENV],
  dev: process.env.DOMAIN_STUDIO_DEV,
  harness: process.env.DOMAIN_STUDIO_HARNESS,
  telemetry: process.env.ASTRALE_TELEMETRY_NO_TRIGGER,
  workspace: workspaceRoot(),
}
const roots: string[] = []

afterEach(() => {
  for (const [key, value] of Object.entries({
    [STUDIO_CLI_DESCRIPTOR_ENV]: before.descriptor,
    DOMAIN_STUDIO_DEV: before.dev,
    DOMAIN_STUDIO_HARNESS: before.harness,
    ASTRALE_TELEMETRY_NO_TRIGGER: before.telemetry,
  })) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  initWorkspaceRoot(before.workspace)
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

function launchPath(): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-running-version-'))
  roots.push(root)
  const entry = join(root, 'cli.ts')
  initWorkspaceRoot(root)
  initStudioRuntime(join(root, 'astrale.config.ts'), 4399)
  process.env[STUDIO_CLI_DESCRIPTOR_ENV] = JSON.stringify({
    version: 1,
    executable: process.execPath,
    args: [entry],
  })
  delete process.env.DOMAIN_STUDIO_DEV
  delete process.env.DOMAIN_STUDIO_HARNESS
  return entry
}

/** A fake CLI that answers `--version` and counts its runs in `<entry>.runs`. */
function replaceCli(entry: string, version: string, exitCode = 0): void {
  writeFileSync(
    `${entry}.next`,
    `require('node:fs').appendFileSync(${JSON.stringify(`${entry}.runs`)}, 'run\\n');\nif (JSON.stringify(process.argv.slice(2)) !== '["--version"]') process.exit(91);\nif (process.env.ASTRALE_TELEMETRY_NO_TRIGGER !== '1') process.exit(92);\nconsole.log(${JSON.stringify(version)}); process.exit(${exitCode})\n`,
  )
  renameSync(`${entry}.next`, entry)
}

const runsOf = (entry: string) =>
  existsSync(`${entry}.runs`) ? readFileSync(`${entry}.runs`, 'utf8').split('\n').length - 1 : 0

test('a replaced CLI changes the installed version, never the running one or the restart mode', async () => {
  const entry = launchPath()
  replaceCli(entry, host.cliVersion)
  // the probe suppresses telemetry triggers in its child process only
  process.env.ASTRALE_TELEMETRY_NO_TRIGGER = '0'
  const first = await getStudioRuntime()
  expect(first).toMatchObject({
    runningVersion: host.cliVersion,
    installedVersion: host.cliVersion,
  })
  expect(process.env.ASTRALE_TELEMETRY_NO_TRIGGER).toBe('0')

  replaceCli(entry, '99.0.0-beta.1')
  process.env.DOMAIN_STUDIO_DEV = '1'
  process.env.DOMAIN_STUDIO_HARNESS = 'codex'
  const next = await getStudioRuntime()
  expect(next).toMatchObject({ runningVersion: host.cliVersion, installedVersion: '99.0.0-beta.1' })
  expect(next.restartCommand).toEqual([
    process.execPath,
    entry,
    'studio',
    join(workspaceRoot(), 'astrale.config.ts'),
    '--port',
    '4399',
    '--dev',
    '--harness',
    'codex',
  ])
})

test('an unreadable or malformed installation cannot claim that Studio is current', async () => {
  const entry = launchPath()
  for (const [text, code] of [
    ['99.0.0', 1],
    ['not a version', 0],
    ['', 0],
  ] as const) {
    replaceCli(entry, text, code)
    await expect(getStudioRuntime()).rejects.toThrow()
  }
})

test('an unchanged installation answers without starting the CLI; a replaced entry or package is read again', async () => {
  const entry = launchPath()
  const manifest = join(entry, '..', 'package.json')
  writeFileSync(manifest, '{"version":"1.0.0"}')
  replaceCli(entry, '1.0.0')
  expect((await getStudioRuntime()).installedVersion).toBe('1.0.0')
  expect((await getStudioRuntime()).installedVersion).toBe('1.0.0')
  expect(runsOf(entry)).toBe(1)

  replaceCli(entry, '1.1.0')
  expect((await getStudioRuntime()).installedVersion).toBe('1.1.0')
  expect(runsOf(entry)).toBe(2)

  // a source checkout reads its version from the package.json above its entry
  writeFileSync(`${manifest}.next`, '{"version":"1.2.0"}')
  renameSync(`${manifest}.next`, manifest)
  await getStudioRuntime()
  expect(runsOf(entry)).toBe(3)
})
