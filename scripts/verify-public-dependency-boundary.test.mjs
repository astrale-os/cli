import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseAllDocuments } from 'yaml'

const repository = fileURLToPath(new URL('..', import.meta.url))
const checker = resolve(repository, 'scripts/verify-public-dependency-boundary.mjs')
const peerPath = 'studio/e2e/fixture/peer/package.json'
const studioPath = 'studio/package.json'
/** The archives vendored in the repository, which the real lock pins. */
const vendored = readdirSync(resolve(repository, 'studio/vendor'))
  .filter((name) => name.endsWith('.tgz'))
  .map((name) => `studio/vendor/${name}`)

/** Real repository policy and lock inputs; no dependency installation or linked packages. */
function fixture({ track = true } = {}) {
  const directory = mkdtempSync(resolve(tmpdir(), 'cli-public-dependency-boundary-'))
  try {
    for (const path of [
      'package.json',
      'studio/package.json',
      'studio/e2e/fixture/package.json',
      peerPath,
      '.npmrc',
      'studio/.npmrc',
      '.bun-version',
      'pnpm-workspace.yaml',
      'pnpm-lock.yaml',
      'scripts/build.ts',
      // Preserve the actual compiler-API owner that justifies Studio's TypeScript profile.
      'studio/shared/layout.test.ts',
      ...vendored,
    ]) {
      const target = resolve(directory, path)
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(resolve(repository, path), target)
    }
    execFileSync('git', ['init', '--quiet', directory], { stdio: 'pipe' })
    execFileSync(
      'git',
      ['add', 'scripts/build.ts', 'studio/shared/layout.test.ts', ...(track ? vendored : [])],
      { cwd: directory, stdio: 'pipe' },
    )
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

function withFixture(run, options) {
  const directory = fixture(options)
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

function changePeer(directory, update) {
  changeManifest(directory, peerPath, update)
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
  it('admits the real four-manifest registry cohort and qualification lock', () => {
    withFixture((directory) => {
      assert.match(verify(directory), /verified CLI public dependency closure/u)
    })
  })

  it('refuses a peer fixture that retains another SDK publication', () => {
    withFixture((directory) => {
      changePeer(directory, (manifest) => {
        manifest.dependencies['@astrale-os/sdk'] = '0.0.0'
      })
      refusal(directory, /Studio peer fixture must qualify the current exact SDK publication/u)
    })
  })

  it('refuses a peer fixture that retains another Cloudflare adapter publication', () => {
    withFixture((directory) => {
      changePeer(directory, (manifest) => {
        manifest.dependencies['@astrale-os/adapter-cloudflare'] = '0.0.0'
      })
      refusal(directory, /fixtures must qualify the same exact Cloudflare adapter publication/u)
    })
  })

  it('refuses a Studio that qualifies another Shell publication than the CLI runs', () => {
    withFixture((directory) => {
      changeManifest(directory, 'studio/package.json', (manifest) => {
        manifest.dependencies['@astrale-os/shell'] = '0.0.0'
      })
      refusal(
        directory,
        /CLI and Studio must qualify the same exact @astrale-os\/shell publication/u,
      )
    })
  })

  it('refuses a peer fixture that resolves an SDK through a local archive', () => {
    withFixture((directory) => {
      changePeer(directory, (manifest) => {
        manifest.dependencies['@astrale-os/sdk'] = 'file:./sdk.tgz'
      })
      refusal(
        directory,
        /peer\/package\.json dependencies\.@astrale-os\/sdk must resolve through a registry package version/u,
      )
    })
  })

  it('admits a vendored package only from its archive in studio/vendor, as the lock pins it', () => {
    assert.ok(vendored.length > 0, 'the real repository vendors an archive')
    withFixture((directory) => {
      writeFileSync(resolve(directory, vendored[0]), 'other bytes')
      refusal(directory, /@astrale-os\/visual@file:studio\/vendor\/.+ must pin the bytes of/u)
    })
    withFixture(
      (directory) =>
        refusal(directory, /studio\/vendor\/.+\.tgz must be tracked in this repository/u),
      { track: false },
    )
    withFixture((directory) => {
      changeManifest(directory, studioPath, (manifest) => {
        manifest.dependencies['@astrale-os/visual'] = 'file:../visual/astrale-os-visual-0.1.0.tgz'
      })
      refusal(
        directory,
        /studio\/package\.json dependencies\.@astrale-os\/visual must resolve through a registry package version/u,
      )
    })
  })

  it('admits a workspace package only where it is named, as workspace:*', () => {
    withFixture((directory) => {
      changeManifest(directory, 'package.json', (manifest) => {
        manifest.dependencies['@astrale-os/studio'] = 'workspace:^'
      })
      refusal(
        directory,
        /package\.json dependencies\.@astrale-os\/studio must resolve through a registry package version/u,
      )
    })
    withFixture((directory) => {
      changeManifest(directory, 'package.json', (manifest) => {
        manifest.devDependencies['@astrale-os/sdk'] = 'workspace:*'
      })
      refusal(
        directory,
        /package\.json devDependencies\.@astrale-os\/sdk must resolve through a registry package version/u,
      )
    })
    withFixture((directory) => {
      changePeer(directory, (manifest) => {
        manifest.dependencies['@astrale-os/studio'] = 'workspace:*'
      })
      refusal(
        directory,
        /peer\/package\.json dependencies\.@astrale-os\/studio must resolve through a registry package version/u,
      )
    })
  })

  it('refuses a package vendored without being named as one', () => {
    withFixture((directory) => {
      changeManifest(directory, studioPath, (manifest) => {
        manifest.dependencies['@astrale-os/sdk'] = 'file:vendor/astrale-os-sdk-0.6.0.tgz'
      })
      refusal(
        directory,
        /studio\/package\.json dependencies\.@astrale-os\/sdk must resolve through a registry package version/u,
      )
    })
  })

  it('refuses a peer importer whose lock specifier differs from its declared SDK', () => {
    withFixture((directory) => {
      const path = resolve(directory, 'pnpm-lock.yaml')
      const documents = parseAllDocuments(readFileSync(path, 'utf8'))
      const qualification = documents.find((document) =>
        document.hasIn(['importers', 'studio/e2e/fixture/peer']),
      )
      assert.ok(qualification)
      qualification.setIn(
        ['importers', 'studio/e2e/fixture/peer', 'dependencies', '@astrale-os/sdk', 'specifier'],
        '0.0.0',
      )
      writeFileSync(path, documents.map((document) => document.toString()).join('\n---\n'))
      refusal(
        directory,
        /importer studio\/e2e\/fixture\/peer must retain dependencies\.@astrale-os\/sdk/u,
      )
    })
  })
})
