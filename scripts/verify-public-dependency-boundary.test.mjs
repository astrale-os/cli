import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseAllDocuments } from 'yaml'

const repository = fileURLToPath(new URL('..', import.meta.url))
const checker = resolve(repository, 'scripts/verify-public-dependency-boundary.mjs')
/** The Domain the compiled CLI starts Studio on in CI. */
const studioFixture = 'scripts/qualification/studio-fixture/package.json'

/** Studio's manifest as the CLI installs it, which the check reads through the package. */
const installedStudio = 'node_modules/@astrale-os/studio/package.json'

/** Real repository policy and lock inputs, and Studio's installed manifest; no installation. */
function fixture() {
  const directory = mkdtempSync(resolve(tmpdir(), 'cli-public-dependency-boundary-'))
  try {
    for (const path of [
      'package.json',
      studioFixture,
      '.npmrc',
      '.bun-version',
      'pnpm-workspace.yaml',
      'pnpm-lock.yaml',
      'scripts/build.ts',
      installedStudio,
    ]) {
      const target = resolve(directory, path)
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(resolve(repository, path), target)
    }
    execFileSync('git', ['init', '--quiet', directory], { stdio: 'pipe' })
    execFileSync('git', ['add', 'scripts/build.ts'], { cwd: directory, stdio: 'pipe' })
    return directory
  } catch (cause) {
    rmSync(directory, { recursive: true, force: true })
    throw cause
  }
}

function verify(directory) {
  return execFileSync(process.execPath, [checker], {
    cwd: directory,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
  })
}

function withFixture(run) {
  const directory = fixture()
  try {
    run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function changeManifest(directory, manifestPath, update) {
  const path = resolve(directory, manifestPath)
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  update(manifest)
  writeFileSync(path, JSON.stringify(manifest, null, 2))
}

function refusal(directory, reason) {
  assert.throws(
    () => verify(directory),
    (cause) => {
      assert.match(String(cause.stderr), reason)
      return true
    },
  )
}

describe('CLI public dependency qualification', () => {
  it('admits the real registry cohort and qualification lock', () => {
    withFixture((directory) => {
      assert.match(verify(directory), /verified CLI public dependency closure/u)
    })
  })

  it('refuses a Studio fixture on another SDK publication than the CLI qualifies', () => {
    withFixture((directory) => {
      changeManifest(directory, studioFixture, (manifest) => {
        manifest.dependencies['@astrale-os/sdk'] = '0.0.0'
      })
      refusal(directory, /the Studio fixture must build on the exact @astrale-os\/sdk/u)
    })
  })

  it('refuses a Studio that qualifies another Shell publication than the CLI runs', () => {
    withFixture((directory) => {
      changeManifest(directory, installedStudio, (manifest) => {
        manifest.dependencies['@astrale-os/shell'] = '0.0.0'
      })
      refusal(
        directory,
        /CLI and Studio must qualify the same exact @astrale-os\/shell publication/u,
      )
    })
  })

  it('refuses an Astrale package the lock resolves from an archive', () => {
    withFixture((directory) => {
      const path = resolve(directory, 'pnpm-lock.yaml')
      const documents = parseAllDocuments(readFileSync(path, 'utf8'))
      const qualification = documents.find((document) =>
        document.hasIn(['importers', '.', 'dependencies']),
      )
      assert.ok(qualification)
      qualification.setIn(
        ['packages', '@astrale-os/other@file:vendor/other.tgz'],
        qualification.createNode({ resolution: { tarball: 'file:vendor/other.tgz' } }),
      )
      writeFileSync(path, documents.map((document) => document.toString()).join('\n---\n'))
      refusal(
        directory,
        /@astrale-os\/other@file:vendor\/other\.tgz must resolve from the public npm registry/u,
      )
    })
  })

  it('pins Studio at one exact published version', () => {
    for (const [specifier, reason] of [
      [
        '^0.1.0',
        /package\.json dependencies\.@astrale-os\/studio must pin one exact published version/u,
      ],
      [
        'workspace:*',
        /dependencies\.@astrale-os\/studio must resolve through a registry package version/u,
      ],
      [
        'file:vendor/other.tgz',
        /dependencies\.@astrale-os\/studio must resolve through a registry/u,
      ],
    ]) {
      withFixture((directory) => {
        changeManifest(directory, 'package.json', (manifest) => {
          manifest.dependencies['@astrale-os/studio'] = specifier
        })
        refusal(directory, reason)
      })
    }
    withFixture((directory) => {
      changeManifest(directory, 'package.json', (manifest) => {
        manifest.devDependencies['@astrale-os/sdk'] = 'workspace:*'
      })
      refusal(
        directory,
        /package\.json devDependencies\.@astrale-os\/sdk must resolve through a registry package version/u,
      )
    })
  })
})
