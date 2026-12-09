import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, parseAllDocuments } from 'yaml'

const privatePackages = [
  '@astrale-os/kernel-ports',
  '@astrale-os/kernel-runtime',
  '@astrale-os/kernel-backend',
  '@astrale-os/kernel-host',
]
const typescriptApiPattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]typescript['"]/u
const dependencyFields = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
]
/**
 * Studio, published from its own repository: the CLI qualifies one exact version of it, which only a
 * reviewed bump moves (`studio-bump.yml`), never a range a fresh install resolves anew.
 */
const studio = '@astrale-os/studio'
const exactVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u
/**
 * Until Studio's first version is on npm, the CLI qualifies the package packed from Studio's main,
 * vendored here: the one archive admitted, which goes once that version is published.
 */
const prepublishedStudio = 'file:vendor/astrale-os-studio-0.1.0-beta.0.tgz'
const checkedFiles = ['package.json', '.npmrc', 'pnpm-workspace.yaml', 'pnpm-lock.yaml']

for (const path of checkedFiles) {
  const contents = await readFile(path, 'utf8')
  for (const privatePackage of privatePackages) {
    assert.equal(
      contents.includes(privatePackage),
      false,
      `${path} exposes the private package ${privatePackage}`,
    )
  }
}

const npmrc = await readFile('.npmrc', 'utf8')
assert.doesNotMatch(npmrc, /_authToken|NODE_AUTH_TOKEN|NPM_TOKEN/u, '.npmrc stores auth')
assert.match(
  npmrc,
  /@astrale-os:registry=https:\/\/registry\.npmjs\.org\//u,
  '.npmrc must route public Astrale packages to npmjs',
)

const cliManifest = JSON.parse(await readFile('package.json', 'utf8'))
for (const field of dependencyFields) {
  for (const [name, specifier] of Object.entries(cliManifest[field] ?? {})) {
    if (name === studio && specifier === prepublishedStudio) continue
    assert.doesNotMatch(
      specifier,
      /^(?:file|link|workspace):/,
      `package.json ${field}.${name} must resolve through a registry package version`,
    )
    assert.doesNotMatch(
      specifier,
      /\.tgz(?:$|[?#])/u,
      `package.json ${field}.${name} must not resolve through a vendored package archive`,
    )
  }
}

const studioSpecifier = cliManifest.dependencies?.[studio] ?? ''
assert.ok(
  studioSpecifier === prepublishedStudio || exactVersion.test(studioSpecifier),
  `package.json dependencies.${studio} must pin one exact published version`,
)

const workspaceConfig = parse(await readFile('pnpm-workspace.yaml', 'utf8'))
assert.equal(
  workspaceConfig.linkWorkspacePackages,
  false,
  'standalone CLI qualification must not link workspace packages',
)
assert.equal(
  workspaceConfig.preferWorkspacePackages,
  false,
  'standalone CLI qualification must not prefer workspace packages',
)
assert.equal(
  workspaceConfig.hoistWorkspacePackages,
  false,
  'standalone CLI qualification must not hoist workspace packages',
)
assert.equal(
  workspaceConfig.sharedWorkspaceLockfile,
  true,
  'CLI, Studio, and the browser fixture must share one exact qualification lock',
)
assert.equal(
  workspaceConfig.strictPeerDependencies,
  true,
  'CLI qualification must reject incompatible peer closures',
)
assert.equal(
  workspaceConfig.blockExoticSubdeps,
  true,
  'CLI qualification must reject exotic transitive dependency sources',
)
assert.equal(
  workspaceConfig.lockfileIncludeTarballUrl,
  true,
  'CLI qualification lock must expose exact registry tarball origins',
)
assert.equal(workspaceConfig.minimumReleaseAge, 10080, 'CLI must quarantine releases for 7 days')
assert.equal(
  workspaceConfig.minimumReleaseAgeStrict,
  true,
  'CLI release-age quarantine must fail closed',
)
assert.equal(
  workspaceConfig.minimumReleaseAgeIgnoreMissingTime,
  false,
  'CLI release-age quarantine must reject missing publication times',
)
assert.equal(workspaceConfig.trustLockfile, false, 'CLI must verify lock entries against policy')
assert.deepEqual(
  workspaceConfig.minimumReleaseAgeExclude,
  [
    '@astrale-os/*',
    '@astrale-domains/*',
    '@astrale/*',
    '@jsr/astrale__*',
    'create-astrale-domain',
    // Studio's agent stack: the ACP adapters and the agent CLI builds they pin.
    '@agentclientprotocol/*',
    '@anthropic-ai/claude-agent-sdk',
    '@anthropic-ai/claude-agent-sdk-*',
    '@openai/codex',
  ],
  'CLI must use only the approved release-age exceptions',
)
assert.equal(
  workspaceConfig.overrides,
  undefined,
  'published CLI qualification must not use dependency version overrides',
)

assert.equal(
  (await readFile('.bun-version', 'utf8')).trim(),
  '1.4.4',
  'CLI must pin the local Bun 1.4 runtime',
)
assert.equal(cliManifest.packageManager, 'pnpm@12.1.0', 'CLI must pin the qualification pnpm')
assert.equal(cliManifest.private, true, 'standalone-only CLI package must remain private')
assert.equal(cliManifest.publishConfig, undefined, 'standalone-only CLI must not be publishable')
assert.equal(
  cliManifest.devDependencies?.typescript,
  '7.0.2',
  'CLI source without TypeScript compiler API imports must pin TypeScript 7.0.2',
)
assert.equal(
  cliManifest.devDependencies?.['bun-types'],
  '1.4.4',
  'CLI root must pin the Bun 1.4 type package',
)
assert.equal(
  cliManifest.devDependencies?.['@types/bun'],
  undefined,
  'CLI root must not install the legacy Bun type alias',
)
assert.equal(
  cliManifest.devDependencies?.['@typescript/native-preview'],
  '7.0.0-dev.20260707.2',
  // The shared agent setup still checks `tsgo --version`; type checks run `bun check`.
  'CLI root must pin the approved native-preview compiler',
)
assert.match(
  cliManifest.scripts?.typecheck ?? '',
  /\bbun check --no-script\b/u,
  'CLI root must typecheck with bun check',
)
assert.doesNotMatch(cliManifest.scripts?.typecheck ?? '', /\btsgo\b/u, 'CLI root must not use tsgo')
assert.doesNotMatch(cliManifest.scripts?.typecheck ?? '', /\btsc\b/u, 'CLI root must not use tsc')
assert.match(
  cliManifest.scripts?.typecheck ?? '',
  /pnpm --dir studio run typecheck/u,
  'CLI root must delegate Studio typechecking to the Studio package',
)
const cliTypeScriptFiles = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  .split('\n')
  .filter((path) => path.length > 0 && existsSync(path))
  .filter(
    (path) =>
      /\.(?:[cm]?[jt]sx?|mjs|cjs)$/u.test(path) &&
      !path.startsWith('studio/') &&
      !path.startsWith('dist/'),
  )
const cliCompilerApiImports = []
for (const path of cliTypeScriptFiles) {
  if (typescriptApiPattern.test(await readFile(path, 'utf8'))) cliCompilerApiImports.push(path)
}
assert.deepEqual(
  cliCompilerApiImports,
  [],
  'CLI root TypeScript 7 profile must not import the TypeScript compiler API',
)
for (const lifecycle of ['preinstall', 'install', 'postinstall']) {
  assert.equal(
    cliManifest.scripts?.[lifecycle],
    undefined,
    `published CLI must not expose the repository-only ${lifecycle} lifecycle`,
  )
}
const cliKernelPackages = dependencyFields.flatMap((field) =>
  Object.keys(cliManifest[field] ?? {}).filter((name) => name.startsWith('@astrale-os/kernel-')),
)
assert.deepEqual(
  cliKernelPackages,
  [],
  'CLI manifest must consume Kernel semantics through the SDK facade',
)

// Studio's manifest as the CLI installs it: the published package, or a checkout linked in its place.
const studioManifest = createRequire(resolve('package.json'))(`${studio}/package.json`)
for (const facade of ['@astrale-os/sdk', '@astrale-os/shell']) {
  // the CLI declares a facade among its dependencies when the Studio server it compiles runs it
  assert.equal(
    studioManifest.dependencies?.[facade],
    cliManifest.dependencies?.[facade] ?? cliManifest.devDependencies?.[facade],
    `CLI and Studio must qualify the same exact ${facade} publication`,
  )
}

const lockDocuments = parseAllDocuments(await readFile('pnpm-lock.yaml', 'utf8'))
assert.deepEqual(
  lockDocuments.flatMap((document) => document.errors),
  [],
  'pnpm lock must contain only valid YAML documents',
)
const qualificationLocks = lockDocuments
  .map((document) => document.toJS())
  .filter((document) => document?.settings && document?.importers?.['.'])
assert.equal(
  qualificationLocks.length,
  1,
  'pnpm lock must contain one workspace qualification document',
)
const lock = qualificationLocks[0]
assert.equal(lock.settings?.autoInstallPeers, true, 'pnpm must auto-install SDK peer dependencies')
for (const [locator, snapshot] of Object.entries(lock.packages ?? {})) {
  if (!locator.startsWith('@astrale-os/') && !locator.startsWith('@astrale-domains/')) continue
  // Studio's check holds the archives it vendors.
  if (locator.includes('@file:studio/')) continue
  if (locator === `${studio}@${prepublishedStudio}`) continue
  assert.match(
    snapshot.resolution?.tarball ?? '',
    /^https:\/\/registry\.npmjs\.org\//u,
    `${locator} must resolve from the public npm registry`,
  )
}
const importer = lock.importers['.']
for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
  const expected = cliManifest[field] ?? {}
  const actual = importer[field] ?? {}
  assert.deepEqual(
    Object.keys(actual).sort(),
    Object.keys(expected).sort(),
    `pnpm lock importer . ${field} names must match its manifest`,
  )
  for (const [dependency, specifier] of Object.entries(expected)) {
    assert.equal(
      actual[dependency]?.specifier,
      specifier,
      `pnpm lock importer . must retain ${field}.${dependency}`,
    )
  }
}

for (const path of ['pnpm-workspace.yaml', 'pnpm-lock.yaml']) {
  const contents = await readFile(path, 'utf8')
  assert.equal(contents.includes('.cohort'), false, `${path} contains exact-source topology`)
  assert.equal(
    /vendor\/astrale-os-(?:sdk|shell)-[^\s]+\.tgz/.test(contents),
    false,
    `${path} resolves a vendored Astrale package archive`,
  )
}

// Until Studio has a repository of its own, this check, which CI runs, runs Studio's too.
execFileSync(
  process.execPath,
  [fileURLToPath(new URL('../studio/scripts/verify-dependencies.mjs', import.meta.url))],
  { cwd: 'studio', stdio: 'inherit' },
)

console.log('verified CLI public dependency closure excludes private Kernel packages')
