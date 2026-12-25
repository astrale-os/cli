import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

import { compareVersions } from '../admin/registry/order'
import { run } from './proc'

/**
 * `astrale update`, Axis C — keep a domain project's first-party `@astrale-os/*`
 * dependencies current. We DELEGATE to pnpm rather than reimplement a package
 * manager: `pnpm outdated` to detect, `pnpm update` to apply. pnpm owns
 * the hard, easy-to-get-wrong parts — registry/`.npmrc`/auth resolution, the
 * `minimumReleaseAge` supply-chain gate, workspace members, semver, and the
 * lockfile — so this stays a thin, robust shim (mirrors how the CLI delegates
 * skills to `npx skills`). Every call is best-effort: pnpm missing or any error
 * means "nothing to do", never a failed update.
 *
 * pnpm knows only the `latest` tag. A project scaffolded from `beta` is ahead of it, so for pnpm it is
 * never outdated: such a project follows the `beta` tag instead.
 */

/** The dependency pattern pnpm matches both subcommands against. */
const ASTRALE_DEP_PATTERN = '@astrale-os/*'

/**
 * pnpm 12 records the pnpm a project's `packageManager` names in its `pnpm-lock.yaml` on any
 * command, a read-only one included, and writes a lockfile where there is none. A check asks pnpm
 * to leave its own version alone, so it writes nothing in the project (pnpm 10 reads the
 * `npm_config_` form, pnpm 12 both).
 */
const READ_ONLY_PNPM_ENV = {
  npm_config_manage_package_manager_versions: 'false',
  pnpm_config_manage_package_manager_versions: 'false',
}

export type SdkOutdated = { pkg: string; current: string; latest: string }

/** Is the CLI running at the root of a scaffolded domain project? */
export function inDomainProject(cwd: string = process.cwd()): boolean {
  return existsSync(join(cwd, 'astrale.config.ts'))
}

/**
 * A non-pnpm lockfile means another package manager owns this project; we won't
 * run pnpm against it (that would write a stray `pnpm-lock.yaml`). Returns the
 * foreign PM name, or null when it's pnpm / fresh (Astrale projects are pnpm-first).
 */
export function foreignPackageManager(cwd: string = process.cwd()): 'npm' | 'yarn' | 'bun' | null {
  if (existsSync(join(cwd, 'pnpm-lock.yaml'))) return null
  if (existsSync(join(cwd, 'package-lock.json'))) return 'npm'
  if (existsSync(join(cwd, 'yarn.lock'))) return 'yarn'
  if (existsSync(join(cwd, 'bun.lockb')) || existsSync(join(cwd, 'bun.lock'))) return 'bun'
  return null
}

/** The folder pnpm keeps `cwd`'s lockfile in: its pnpm workspace's root, else `cwd` itself. */
export function pnpmRoot(cwd: string = process.cwd()): string {
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    if (existsSync(join(directory, 'pnpm-workspace.yaml'))) return directory
    if (dirname(directory) === directory) return resolve(cwd)
  }
}

type PnpmOutdatedEntry = { current?: string; wanted?: string; latest?: string }

/**
 * Parse `pnpm outdated --format json` into the deps that actually have a newer
 * release. pnpm only lists outdated packages and never proposes a downgrade, so
 * we just drop entries with no `latest` or where `latest` equals the current
 * version (it lists `wanted` when nothing is installed yet — use that as the
 * "current" we display). Pure (no I/O) so it's unit-testable without spawning.
 */
export function parseSdkOutdated(stdout: string): SdkOutdated[] {
  let parsed: Record<string, PnpmOutdatedEntry>
  try {
    parsed = JSON.parse(stdout || '{}') as Record<string, PnpmOutdatedEntry>
  } catch {
    return []
  }
  const out: SdkOutdated[] = []
  for (const [pkg, entry] of Object.entries(parsed)) {
    const current = entry.current ?? entry.wanted
    if (entry.latest && current && entry.latest !== current) {
      out.push({ pkg, current, latest: entry.latest })
    }
  }
  return out
}

type PnpmListed = Record<'dependencies' | 'devDependencies', Record<string, { version?: string }>>

/** The versions installed by the project's own manifest, by package. */
function parseInstalled(stdout: string): Map<string, string> {
  const [project] = JSON.parse(stdout) as Partial<PnpmListed>[]
  const listed = { ...project?.dependencies, ...project?.devDependencies }
  return new Map(
    Object.entries(listed).flatMap(([pkg, { version }]) =>
      // A linked checkout lists its path: nothing to compare.
      version !== undefined && /^\d/.test(version) ? [[pkg, version] as const] : [],
    ),
  )
}

/**
 * The newer `beta` releases of a project that follows `beta`: one with any first-party package ahead
 * of its `latest`. All of them move together, since an adapter release depends on one exact SDK, and
 * so does `zod`, which the project pins at the version its SDK peers. Undefined for any other project.
 */
async function findBetaOutdated(
  ask: (...args: string[]) => Promise<string>,
): Promise<SdkOutdated[] | undefined> {
  const listed = parseInstalled(
    await ask('list', '--json', '--depth', '0', ASTRALE_DEP_PATTERN, 'zod'),
  )
  const zod = listed.get('zod')
  listed.delete('zod')
  const tagged = await Promise.all(
    [...listed].map(async ([pkg, current]) => {
      const tags = JSON.parse(await ask('view', pkg, 'dist-tags', '--json')) as {
        latest?: string
        beta?: string
      }
      return { pkg, current, ...tags }
    }),
  )
  if (!tagged.some(({ current, latest }) => latest && compareVersions(current, latest) > 0)) {
    return undefined
  }
  const outdated = tagged.flatMap(({ pkg, current, beta }) =>
    beta && compareVersions(beta, current) > 0 ? [{ pkg, current, latest: beta }] : [],
  )
  const sdk = outdated.find(({ pkg }) => pkg === '@astrale-os/sdk')
  if (sdk === undefined || zod === undefined) return outdated
  const peers = JSON.parse(
    await ask('view', `${sdk.pkg}@${sdk.latest}`, 'peerDependencies', '--json'),
  ) as { zod?: string }
  if (peers.zod && /^\d/.test(peers.zod) && peers.zod !== zod) {
    outdated.push({ pkg: 'zod', current: zod, latest: peers.zod })
  }
  return outdated
}

/**
 * Ask pnpm which `@astrale-os/*` deps have a newer release. `pnpm outdated`
 * exits 1 when outdated deps exist — that's not an error, so we parse stdout
 * regardless of exit code. Returns [] when none, pnpm is absent, or anything fails.
 * A check writes nothing in the project: without a lockfile there is nothing to
 * compare (pnpm fails, after writing one), so pnpm is not asked.
 */
export async function findSdkOutdated(cwd: string = process.cwd()): Promise<SdkOutdated[]> {
  if (!existsSync(join(pnpmRoot(cwd), 'pnpm-lock.yaml'))) return []
  const ask = async (...args: string[]): Promise<string> =>
    (await run('pnpm', args, { cwd, env: { ...process.env, ...READ_ONLY_PNPM_ENV } })).stdout
  const [latest, beta] = await Promise.all([
    ask('outdated', '--format', 'json', ASTRALE_DEP_PATTERN).then(parseSdkOutdated, () => []),
    // pnpm absent, nothing installed yet, registry unreachable: `latest` alone answers.
    findBetaOutdated(ask).catch(() => undefined),
  ])
  return beta ?? latest
}

/**
 * Apply exactly the releases a check reported, via `pnpm update --lockfile-only` —
 * pnpm rewrites package.json (exact pins and ranges stay such) and the lockfile, honoring the registry + supply-chain age policy. `--lockfile-only` is
 * deliberate: it updates the manifest + lockfile WITHOUT running install/build
 * scripts, so an `astrale update` never executes a dependency's postinstall (pnpm
 * would otherwise exit non-zero on `ERR_PNPM_IGNORED_BUILDS`) or churns
 * node_modules — the user runs `pnpm install` to materialize, honoring their own
 * build approvals. Surfaces pnpm's output only on failure. Returns true on success.
 */
export async function applySdkUpdate(
  outdated: readonly SdkOutdated[],
  cwd: string = process.cwd(),
): Promise<boolean> {
  try {
    const { code, stdout, stderr } = await run('pnpm', await sdkUpdateArguments(outdated, cwd), {
      cwd,
    })
    if (code !== 0) process.stderr.write(stdout + stderr)
    return code === 0
  } catch {
    return false
  }
}

/** The pnpm arguments that move each dependency to its reported release, a `^` or `~` range kept. */
async function sdkUpdateArguments(
  outdated: readonly SdkOutdated[],
  cwd: string,
): Promise<string[]> {
  const manifest = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')) as Partial<
    Record<'dependencies' | 'devDependencies', Record<string, string>>
  >
  const declared = { ...manifest.dependencies, ...manifest.devDependencies }
  const targets = outdated.map(
    ({ pkg, latest }) => `${pkg}@${/^[~^]/.exec(declared[pkg] ?? '')?.[0] ?? ''}${latest}`,
  )
  return ['update', '--lockfile-only', ...targets]
}
