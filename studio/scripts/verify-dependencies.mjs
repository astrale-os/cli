/**
 * Studio's dependency rules: its manifests resolve every package from the public npm registry,
 * reach Kernel semantics only through the SDK and Shell facades, and match the lock. Run it from
 * the Studio package. Until Studio has a repository of its own, the CLI's
 * `scripts/verify-public-dependency-boundary.mjs` runs it.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { Project, SyntaxKind } from 'ts-morph'
import { parseAllDocuments } from 'yaml'

/**
 * Until Studio has a repository of its own, it is the `studio` package of the CLI's workspace. The
 * workspace holds the lock, whose importer ids are paths from the workspace root, as are the paths
 * these rules report.
 */
const LOCK = '../pnpm-lock.yaml'
const FROM_WORKSPACE = 'studio'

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
 * The one exception to registry resolution: a package Astrale does not publish yet, vendored in
 * this package as the archive its own source builds (vendor/README.md says from where). It is
 * named here, lies in vendor/, is tracked by git, and the lock pins its bytes.
 */
const vendoredPackages = [
  {
    manifest: 'package.json',
    name: '@astrale-os/visual',
    specifier: /^file:vendor\/astrale-os-visual-[0-9A-Za-z.+-]+\.tgz$/u,
  },
]
/** package name → its archive, from the Studio package */
const vendoredArchives = new Map()
const manifests = ['package.json', 'e2e/fixture/package.json', 'e2e/fixture/peer/package.json']

for (const path of [...manifests, '.npmrc']) {
  const contents = await readFile(path, 'utf8')
  for (const privatePackage of privatePackages) {
    assert.equal(
      contents.includes(privatePackage),
      false,
      `${fromWorkspace(path)} exposes the private package ${privatePackage}`,
    )
  }
}

const npmrc = await readFile('.npmrc', 'utf8')
assert.doesNotMatch(
  npmrc,
  /_authToken|NODE_AUTH_TOKEN|NPM_TOKEN/u,
  `${fromWorkspace('.npmrc')} stores auth`,
)
assert.match(
  npmrc,
  /@astrale-os:registry=https:\/\/registry\.npmjs\.org\//u,
  `${fromWorkspace('.npmrc')} must route public Astrale packages to npmjs`,
)

for (const path of manifests) {
  const manifest = JSON.parse(await readFile(path, 'utf8'))
  for (const field of dependencyFields) {
    for (const [name, specifier] of Object.entries(manifest[field] ?? {})) {
      const archive = vendoredArchive(path, name, specifier)
      if (archive !== undefined) {
        vendoredArchives.set(name, archive)
        continue
      }
      assert.doesNotMatch(
        specifier,
        /^(?:file|link|workspace):/,
        `${fromWorkspace(path)} ${field}.${name} must resolve through a registry package version`,
      )
      assert.doesNotMatch(
        specifier,
        /\.tgz(?:$|[?#])/u,
        `${fromWorkspace(path)} ${field}.${name} must not resolve through a vendored package archive`,
      )
    }
  }
}

for (const archive of vendoredArchives.values()) {
  assert.notEqual(
    execFileSync('git', ['ls-files', '--', archive], { encoding: 'utf8' }).trim(),
    '',
    `${fromWorkspace(archive)} must be tracked in this repository`,
  )
}

const studioManifest = JSON.parse(await readFile('package.json', 'utf8'))
assert.equal(
  studioManifest.devDependencies?.typescript,
  '~6.0.3',
  'Studio compiler API tests must use the approved TypeScript 6 range',
)
assert.equal(
  studioManifest.devDependencies?.['@typescript/native-preview'],
  '7.0.0-dev.20260707.2',
  // The shared agent setup still checks `tsgo --version`; type checks run `bun check`.
  'Studio must pin the approved native-preview compiler',
)
assert.match(
  studioManifest.scripts?.typecheck ?? '',
  /\bbun check --no-script\b/u,
  'Studio must typecheck with bun check',
)
assert.doesNotMatch(
  studioManifest.scripts?.typecheck ?? '',
  /\btsgo\b/u,
  'Studio must not typecheck with tsgo',
)
assert.doesNotMatch(
  studioManifest.scripts?.typecheck ?? '',
  /\btsc\b/u,
  'Studio must not typecheck with tsc',
)
const studioPackages = dependencyFields.flatMap((field) =>
  Object.entries(studioManifest[field] ?? {}),
)
assert.deepEqual(
  studioPackages.filter(
    ([name, specifier]) =>
      name.startsWith('@astrale-os/kernel-') ||
      (typeof specifier === 'string' && specifier.startsWith('npm:@astrale-os/kernel-')),
  ),
  [],
  'Studio manifests must consume Kernel semantics through SDK and Shell facades',
)
for (const facade of ['@astrale-os/sdk', '@astrale-os/shell']) {
  assert.equal(
    Object.hasOwn(studioManifest.dependencies ?? {}, facade),
    true,
    `${fromWorkspace('package.json')} dependencies must declare ${facade}`,
  )
}

const studioProject = new Project({
  skipAddingFilesFromTsConfig: true,
  skipFileDependencyResolution: true,
})
const studioFiles = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  .split('\n')
  // `ls-files` lists the index: a file deleted in the working tree but not yet
  // staged is still named here, and reading it would throw ENOENT.
  .filter((path) => path.length > 0 && existsSync(path))
  .filter((path) => /\.(?:ts|tsx)$/u.test(path) && !path.startsWith('client/dist/'))
const studioCompilerApiImports = []
for (const path of studioFiles) {
  const contents = await readFile(path, 'utf8')
  if (typescriptApiPattern.test(contents)) studioCompilerApiImports.push(path)
  studioProject.createSourceFile(path, contents, { overwrite: true })
}
assert.ok(
  studioCompilerApiImports.length > 0,
  'Studio TypeScript 6 profile must remain justified by a compiler API import',
)
const studioKernelReferences = studioProject.getSourceFiles().flatMap((sourceFile) =>
  [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.NoSubstitutionTemplateLiteral),
  ]
    .map((literal) => literal.getLiteralValue())
    .filter((specifier) => specifier.startsWith('@astrale-os/kernel-'))
    .map((specifier) => `${sourceFile.getFilePath()}: ${specifier}`),
)
assert.deepEqual(studioKernelReferences, [], 'Studio source references Kernel packages directly')

const fixtureManifest = JSON.parse(await readFile('e2e/fixture/package.json', 'utf8'))
const peerManifest = JSON.parse(await readFile('e2e/fixture/peer/package.json', 'utf8'))
assert.equal(
  fixtureManifest.dependencies?.['@astrale-os/sdk'],
  studioManifest.dependencies['@astrale-os/sdk'],
  'Studio browser fixture must qualify the current exact SDK publication',
)
assert.equal(
  peerManifest.dependencies?.['@astrale-os/sdk'],
  studioManifest.dependencies['@astrale-os/sdk'],
  'Studio peer fixture must qualify the current exact SDK publication',
)
assert.equal(
  peerManifest.dependencies?.['@astrale-os/adapter-cloudflare'],
  fixtureManifest.dependencies?.['@astrale-os/adapter-cloudflare'],
  'Studio browser and peer fixtures must qualify the same exact Cloudflare adapter publication',
)

const lockDocuments = parseAllDocuments(await readFile(LOCK, 'utf8'))
assert.deepEqual(
  lockDocuments.flatMap((document) => document.errors),
  [],
  'pnpm lock must contain only valid YAML documents',
)
const qualificationLocks = lockDocuments
  .map((document) => document.toJS())
  .filter((document) => document?.settings && document?.importers?.[FROM_WORKSPACE])
assert.equal(
  qualificationLocks.length,
  1,
  'pnpm lock must contain one workspace qualification document',
)
const lock = qualificationLocks[0]
for (const [locator, snapshot] of Object.entries(lock.packages ?? {})) {
  if (!locator.startsWith('@astrale-os/') && !locator.startsWith('@astrale-domains/')) continue
  // The CLI's check holds every other Astrale package to the public npm registry.
  if (!locator.includes(`@file:${FROM_WORKSPACE}/`)) continue
  const archive = vendoredArchiveOf(locator)
  assert.notEqual(archive, undefined, `${locator} must resolve from the public npm registry`)
  assert.equal(
    snapshot.resolution?.tarball,
    `file:${fromWorkspace(archive)}`,
    `${locator} must resolve from its vendored archive`,
  )
  assert.equal(
    snapshot.resolution?.integrity,
    await integrityOf(archive),
    `${locator} must pin the bytes of ${fromWorkspace(archive)}`,
  )
}
verifyImporter('.', studioManifest)
verifyImporter('e2e/fixture', fixtureManifest)
verifyImporter('e2e/fixture/peer', peerManifest)
const studioImporter = lock.importers?.[FROM_WORKSPACE]?.dependencies
const sdkResolution = studioImporter?.['@astrale-os/sdk']?.version
const shellResolution = studioImporter?.['@astrale-os/shell']?.version
assert.equal(typeof sdkResolution, 'string', 'Studio lock must resolve SDK')
assert.equal(typeof shellResolution, 'string', 'Studio lock must resolve Shell')
const sdkPackage = lock.packages?.[`@astrale-os/sdk@${packageVersion(sdkResolution)}`]
const shellPackage = lock.packages?.[`@astrale-os/shell@${packageVersion(shellResolution)}`]
assert.ok(sdkPackage, "pnpm lock must describe Studio's exact SDK package")
assert.ok(shellPackage, "pnpm lock must describe Studio's exact Shell package")
const requiredKernelPeers = new Set([...requiredPeers(sdkPackage), ...requiredPeers(shellPackage)])
for (const peer of requiredKernelPeers) {
  const sdkVersion = peerVersion(sdkResolution, peer)
  assert.notEqual(sdkVersion, null, `Studio SDK resolution omits required peer ${peer}`)
  assert.equal(
    peerVersion(shellResolution, peer),
    sdkVersion,
    `Studio SDK and Shell resolve different ${peer} versions`,
  )
}

console.log('verified Studio dependencies exclude private Kernel packages')

/** A path in the Studio package, as the workspace names it. */
function fromWorkspace(path) {
  return posix.join(FROM_WORKSPACE, path)
}

/** The archive a manifest's dependency names, when it is a vendored package's own. */
function vendoredArchive(manifest, name, specifier) {
  const vendored = vendoredPackages.find(
    (entry) => entry.manifest === manifest && entry.name === name,
  )
  if (vendored === undefined || !vendored.specifier.test(specifier)) return undefined
  return posix.join(posix.dirname(manifest), specifier.slice('file:'.length))
}

/** The vendored archive a lock package resolves from, when it is one the manifests name. */
function vendoredArchiveOf(locator) {
  for (const [name, archive] of vendoredArchives)
    if (locator === `${name}@file:${fromWorkspace(archive)}`) return archive
  return undefined
}

async function integrityOf(path) {
  return `sha512-${createHash('sha512')
    .update(await readFile(path))
    .digest('base64')}`
}

function peerVersion(resolution, peer) {
  const start = resolution.indexOf(`${peer}@`)
  if (start === -1) return null
  const version = resolution.slice(start + peer.length + 1)
  const end = version.search(/[()]/u)
  return end === -1 ? version : version.slice(0, end)
}

function packageVersion(resolution) {
  const end = resolution.indexOf('(')
  return end === -1 ? resolution : resolution.slice(0, end)
}

function requiredPeers(packageSnapshot) {
  return Object.keys(packageSnapshot.peerDependencies ?? {}).filter(
    (name) =>
      name.startsWith('@astrale-os/kernel-') &&
      packageSnapshot.peerDependenciesMeta?.[name]?.optional !== true,
  )
}

function verifyImporter(path, manifest) {
  const name = fromWorkspace(path)
  const importer = lock.importers?.[name]
  assert.ok(importer, `pnpm lock must contain importer ${name}`)
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const expected = manifest[field] ?? {}
    const actual = importer[field] ?? {}
    assert.deepEqual(
      Object.keys(actual).sort(),
      Object.keys(expected).sort(),
      `pnpm lock importer ${name} ${field} names must match its manifest`,
    )
    for (const [dependency, specifier] of Object.entries(expected)) {
      assert.equal(
        actual[dependency]?.specifier,
        specifier,
        `pnpm lock importer ${name} must retain ${field}.${dependency}`,
      )
    }
  }
}
