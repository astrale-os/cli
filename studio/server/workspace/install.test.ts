import { afterAll, afterEach, expect, mock, test } from 'bun:test'
import {
  chmodSync,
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

// a Domain installed is read again: here, only said to be
const cache = await import('../introspect/cache')
const rebuilt: string[] = []
mock.module('../introspect/cache', () => ({
  ...cache,
  invalidate: () => {},
  rebuildAndAnnounce: async (id: string) => {
    rebuilt.push(id)
  },
}))

const { installDomains, installer } = await import('./install')
const { registerDomain } = await import('../domain/registry')
const { dependencyState } = await import('../domain/dependencies')
const { PNPM_ENV } = await import('../domain/install')

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'studio-workspace-install-')))
const pnpmBefore = process.env[PNPM_ENV]
afterEach(() => {
  if (pnpmBefore === undefined) delete process.env[PNPM_ENV]
  else process.env[PNPM_ENV] = pnpmBefore
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** What a new Domain's first install pins: the SDK, at one version. */
const LOCKFILE = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@astrale-os/sdk':
        specifier: 1.0.0
        version: 1.0.0

packages:

  '@astrale-os/sdk@1.0.0':
    resolution: {integrity: sha512-unit}

snapshots:

  '@astrale-os/sdk@1.0.0': {}
`

/**
 * A `pnpm` that records how it was called. Frozen, it needs a lockfile, as pnpm does; otherwise
 * it writes one and installs what it pins, unless `LEAVE_UNPINNED` sits in the folder.
 */
function fakePnpm(): void {
  const path = join(dir, 'pnpm')
  writeFileSync(
    path,
    `#!/bin/sh
printf '%s\\n' "$@" > .called
case " $* " in *" --frozen-lockfile "*)
  [ -f pnpm-lock.yaml ] || { echo ' ERR_PNPM_NO_LOCKFILE  Cannot install with "frozen-lockfile" because pnpm-lock.yaml is absent' >&2; exit 1; } ;;
esac
[ -f LEAVE_UNPINNED ] && exit 0
cat > pnpm-lock.yaml <<'YAML'
${LOCKFILE}YAML
mkdir -p node_modules/@astrale-os/sdk node_modules/.pnpm
echo '{"name":"@astrale-os/sdk","version":"1.0.0"}' > node_modules/@astrale-os/sdk/package.json
cp pnpm-lock.yaml node_modules/.pnpm/lock.yaml
echo 'Done in 0.1s'
`,
  )
  chmodSync(path, 0o755)
  process.env[PNPM_ENV] = path
}

/** A new Domain as Create leaves it: its sources, no lockfile, nothing installed. */
function newDomain(name: string): { id: string; root: string } {
  const root = join(dir, name)
  cpSync(resolve(import.meta.dirname, '../../e2e/fixture/peer'), root, {
    recursive: true,
    filter: (source) => !/[/\\](node_modules|\.domain-studio)([/\\]|$)/u.test(source),
  })
  const handle = registerDomain(root)
  if (!handle) throw new Error(`${root} is not a Domain`)
  return { id: handle.id, root }
}

test('a Domain no lockfile pins is installed only when named with writeLockfile', async () => {
  fakePnpm()
  const { id, root } = newDomain('notes')
  expect(dependencyState(root)).toMatchObject({ status: 'no-lockfile', installed: false })

  // never on the Studio's own: not among every Domain that needs it, nor named without the ask
  expect(installDomains()).toEqual({ runs: [], skipped: [] })
  expect(installDomains([id])).toEqual({
    runs: [],
    skipped: [
      {
        domainId: id,
        reason:
          'No pnpm-lock.yaml pins its dependencies: Studio installs them only when asked to write one.',
      },
    ],
  })
  expect(existsSync(join(root, '.called'))).toBe(false)

  // asked, it runs the install that writes the lockfile, and the Domain reads as installed
  const { runs, skipped } = installDomains([id], { writeLockfile: true })
  expect(skipped).toEqual([])
  expect(runs).toHaveLength(1)
  expect(runs[0]).toMatchObject({ root, domainIds: [id], command: { argv: ['pnpm', 'install'] } })
  await installer.settled(root)
  expect(installer.run(root)).toMatchObject({ status: 'succeeded' })
  expect(readFileSync(join(root, '.called'), 'utf8')).toBe('install\n')
  expect(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')).toBe(LOCKFILE)
  expect(dependencyState(root).status).toBe('ok')
  expect(rebuilt).toContain(id)

  // from then on it is pinned, and installs frozen like any other
  rmSync(join(root, 'node_modules'), { recursive: true })
  expect(installDomains([id], { writeLockfile: true }).runs[0]?.command.argv).toEqual([
    'pnpm',
    'install',
    '--frozen-lockfile',
  ])
  await installer.settled(root)
  expect(dependencyState(root).status).toBe('ok')
})

test('an install that leaves the Domain without a lockfile fails, and says so', async () => {
  fakePnpm()
  const { id, root } = newDomain('issues')
  writeFileSync(join(root, 'LEAVE_UNPINNED'), '')
  installDomains([id], { writeLockfile: true })
  await installer.settled(root)
  expect(installer.run(root)).toMatchObject({
    status: 'failed',
    failure: { message: 'pnpm install finished, but no pnpm-lock.yaml pins the Domain yet.' },
  })
  expect(dependencyState(root)).toMatchObject({ status: 'no-lockfile', installed: false })
})
