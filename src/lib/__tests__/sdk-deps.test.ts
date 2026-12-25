import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  applySdkUpdate,
  findSdkOutdated,
  foreignPackageManager,
  inDomainProject,
  parseSdkOutdated,
  pnpmRoot,
} from '../sdk-deps'

describe('parseSdkOutdated', () => {
  test('keeps only deps with a strictly newer latest; uses wanted when current is absent', () => {
    const json = JSON.stringify({
      '@astrale-os/sdk': { current: '0.1.5', wanted: '0.1.5', latest: '0.1.9' }, // behind
      '@astrale-os/sdk/schema': { current: '0.1.2', wanted: '0.1.2', latest: '0.1.2' }, // current
      '@astrale-os/shell': { wanted: '0.1.0', latest: '0.1.1' }, // no `current` (not installed)
    })
    expect(parseSdkOutdated(json)).toEqual([
      { pkg: '@astrale-os/sdk', current: '0.1.5', latest: '0.1.9' },
      { pkg: '@astrale-os/shell', current: '0.1.0', latest: '0.1.1' },
    ])
  })

  test('empty / non-JSON / no-latest input yields no upgrades (never throws)', () => {
    expect(parseSdkOutdated('')).toEqual([])
    expect(parseSdkOutdated('{}')).toEqual([])
    expect(parseSdkOutdated('not json')).toEqual([])
    expect(parseSdkOutdated(JSON.stringify({ '@astrale-os/sdk': { current: '0.1.9' } }))).toEqual(
      [],
    )
  })
})

describe('project detection', () => {
  let tmp: string
  afterEach(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true })
  })

  test('a Domain project has astrale.config.ts; a foreign lockfile names its package manager', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'sdk-deps-'))
    expect(inDomainProject(tmp)).toBe(false)
    // A fresh project is pnpm's, ours.
    expect(foreignPackageManager(tmp)).toBeNull()
    await writeFile(join(tmp, 'astrale.config.ts'), 'export default {}\n')
    expect(inDomainProject(tmp)).toBe(true)
    await writeFile(join(tmp, 'yarn.lock'), '')
    expect(foreignPackageManager(tmp)).toBe('yarn')
    await rm(join(tmp, 'yarn.lock'))
    await writeFile(join(tmp, 'package-lock.json'), '{}')
    expect(foreignPackageManager(tmp)).toBe('npm')
    // pnpm-lock wins even alongside another lockfile.
    await writeFile(join(tmp, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n")
    expect(foreignPackageManager(tmp)).toBeNull()
  })
})

/**
 * A `pnpm` that, like pnpm 12, records the pnpm a project's `packageManager` names in its
 * lockfile, writing one where there is none, on any command, unless told not to manage its own
 * version. It answers `outdated` from the lockfile it finds, at its workspace's root, as pnpm does.
 */
async function fakePnpm(bin: string): Promise<void> {
  const path = join(bin, 'pnpm')
  await writeFile(
    path,
    `#!/bin/sh
echo "$@" >> "${bin}/called"
d="$PWD"
while [ "$d" != / ]; do [ -f "$d/pnpm-workspace.yaml" ] && cd "$d" && break; d="$(dirname "$d")"; done
if [ "$npm_config_manage_package_manager_versions" != "false" ]; then
  printf -- "---\\nlockfileVersion: '9.0'\\nimporters:\\n  .:\\n    packageManagerDependencies:\\n      pnpm: {specifier: 12.1.0, version: 12.1.0}\\n" > pnpm-lock.yaml.next
  [ -f pnpm-lock.yaml ] && cat pnpm-lock.yaml >> pnpm-lock.yaml.next
  mv pnpm-lock.yaml.next pnpm-lock.yaml
fi
[ -f pnpm-lock.yaml ] || { echo ' ERR_PNPM_OUTDATED_NO_LOCKFILE  No lockfile in directory' >&2; exit 1; }
case "$1 $2" in
  "list --json") cat "${bin}/list.json"; exit ;;
  "view @astrale-os/sdk") echo '{"latest":"0.6.0-beta.108","beta":"0.6.0-beta.130"}'; exit ;;
  "view @astrale-os/shell-react") echo '{"latest":"0.6.0-beta.23","beta":"0.6.0-beta.25"}'; exit ;;
  "view @astrale-os/sdk@0.6.0-beta.130") echo '{"zod":"4.6.7"}'; exit ;;
  update\\ *) exit ;;
esac
echo '{"@astrale-os/sdk":{"current":"0.1.0","wanted":"0.1.0","latest":"0.4.19"}}'
exit 1
`,
  )
  await chmod(path, 0o755)
}

/** Every file under `folder`, with its contents. */
async function contents(folder: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files[path.slice(folder.length + 1)] = await readFile(path, 'utf8')
  }
  return files
}

const MANIFEST = JSON.stringify({
  name: 'issues',
  packageManager: 'pnpm@12.1.0',
  dependencies: { '@astrale-os/sdk': '0.1.0' },
})

describe('the SDK check writes nothing in the project', () => {
  let tmp: string
  let path: string | undefined
  afterEach(async () => {
    if (path !== undefined) process.env.PATH = path
    path = undefined
    if (tmp) await rm(tmp, { recursive: true, force: true })
  })

  async function setUp(): Promise<{ bin: string; project: string }> {
    tmp = await mkdtemp(join(tmpdir(), 'sdk-check-'))
    const bin = join(tmp, 'bin')
    const project = join(tmp, 'project')
    await mkdir(bin)
    await mkdir(project)
    await fakePnpm(bin)
    path = process.env.PATH
    process.env.PATH = `${bin}:${path}`
    return { bin, project }
  }

  test('a new project, with no lockfile yet, is not asked about: nothing is pinned', async () => {
    const { bin, project } = await setUp()
    await writeFile(join(project, 'package.json'), MANIFEST)
    await writeFile(join(project, 'astrale.config.ts'), 'export default {}\n')
    const before = await contents(project)

    expect(await findSdkOutdated(project)).toEqual([])
    expect(await contents(project)).toEqual(before)
    expect(existsSync(join(bin, 'called'))).toBe(false)
  })

  test('a pinned project is compared, and its lockfile is left as it was', async () => {
    const { bin, project } = await setUp()
    await writeFile(join(project, 'package.json'), MANIFEST)
    await writeFile(join(project, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n")
    const before = await contents(project)

    expect(await findSdkOutdated(project)).toEqual([
      { pkg: '@astrale-os/sdk', current: '0.1.0', latest: '0.4.19' },
    ])
    expect(await contents(project)).toEqual(before)
    expect((await readFile(join(bin, 'called'), 'utf8')).split('\n')).toContain(
      'outdated --format json @astrale-os/*',
    )
  })

  test('a project ahead of `latest` follows `beta`, all its packages and zod together', async () => {
    const { bin, project } = await setUp()
    const installed = (sdk: string) =>
      writeFile(
        join(bin, 'list.json'),
        JSON.stringify([
          {
            dependencies: { '@astrale-os/sdk': { version: sdk }, zod: { version: '4.6.6' } },
            devDependencies: {
              '@astrale-os/shell-react': { version: '0.6.0-beta.23' },
              '@astrale-os/ui': { version: 'link:../ui' },
            },
          },
        ]),
      )
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({
        dependencies: { '@astrale-os/sdk': '0.6.0-beta.115', zod: '4.6.6' },
        devDependencies: { '@astrale-os/shell-react': '^0.6.0-beta.23' },
      }),
    )
    await writeFile(join(project, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n")
    await installed('0.6.0-beta.115')

    const outdated = await findSdkOutdated(project)
    expect(outdated).toEqual([
      { pkg: '@astrale-os/sdk', current: '0.6.0-beta.115', latest: '0.6.0-beta.130' },
      { pkg: '@astrale-os/shell-react', current: '0.6.0-beta.23', latest: '0.6.0-beta.25' },
      { pkg: 'zod', current: '4.6.6', latest: '4.6.7' },
    ])
    expect(await applySdkUpdate(outdated, project)).toBe(true)
    expect(await readFile(join(bin, 'called'), 'utf8')).toEndWith(
      'update --lockfile-only @astrale-os/sdk@0.6.0-beta.130 @astrale-os/shell-react@^0.6.0-beta.25 zod@4.6.7\n',
    )

    // One still on `latest` or behind it takes what pnpm answers.
    await installed('0.6.0-beta.108')
    expect(await findSdkOutdated(project)).toEqual([
      { pkg: '@astrale-os/sdk', current: '0.1.0', latest: '0.4.19' },
    ])
  })

  test("a Domain in a pnpm workspace is compared against the workspace's lockfile", async () => {
    const { bin, project } = await setUp()
    const domain = join(project, 'issues')
    await mkdir(domain)
    await writeFile(join(project, 'pnpm-workspace.yaml'), 'packages: [issues]\n')
    await writeFile(join(domain, 'package.json'), MANIFEST)
    expect(pnpmRoot(domain)).toBe(project)
    expect(await findSdkOutdated(domain)).toEqual([])
    expect(existsSync(join(bin, 'called'))).toBe(false)

    await writeFile(join(project, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n")
    const before = await contents(project)
    expect(await findSdkOutdated(domain)).toHaveLength(1)
    expect(await contents(project)).toEqual(before)
  })
})
