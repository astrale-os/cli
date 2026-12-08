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

const studio = fileURLToPath(new URL('..', import.meta.url))
const checker = resolve(studio, 'scripts/verify-dependencies.mjs')
/** Until Studio has a repository of its own, the workspace that holds it holds the lock. */
const workspace = resolve(studio, '..')
const peerPath = 'e2e/fixture/peer/package.json'
/** The archives vendored in Studio, which the real lock pins. */
const vendored = readdirSync(resolve(studio, 'vendor'))
  .filter((name) => name.endsWith('.tgz'))
  .map((name) => `vendor/${name}`)

/**
 * Real Studio policy and lock inputs, laid out as the workspace holds them; no dependency
 * installation or linked packages.
 */
function fixture({ track = true } = {}) {
  const directory = mkdtempSync(resolve(tmpdir(), 'studio-dependencies-'))
  const copy = (from, to) => {
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
  }
  try {
    copy(resolve(workspace, 'pnpm-lock.yaml'), resolve(directory, 'pnpm-lock.yaml'))
    for (const path of [
      'package.json',
      'e2e/fixture/package.json',
      peerPath,
      '.npmrc',
      // Preserve the actual compiler-API owner that justifies Studio's TypeScript profile.
      'shared/layout.test.ts',
      ...vendored,
    ]) {
      copy(resolve(studio, path), resolve(directory, 'studio', path))
    }
    execFileSync('git', ['init', '--quiet', directory], { stdio: 'pipe' })
    execFileSync(
      'git',
      [
        'add',
        'studio/shared/layout.test.ts',
        ...(track ? vendored.map((path) => `studio/${path}`) : []),
      ],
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
    cwd: resolve(directory, 'studio'),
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
  const path = resolve(directory, 'studio', manifestPath)
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  update(manifest)
  writeFileSync(path, JSON.stringify(manifest, null, 2))
}

function changePeer(directory, update) {
  changeManifest(directory, peerPath, update)
}

/** Edit the lock document that holds Studio's importers. */
function changeLock(directory, update) {
  const path = resolve(directory, 'pnpm-lock.yaml')
  const documents = parseAllDocuments(readFileSync(path, 'utf8'))
  const qualification = documents.find((document) => document.hasIn(['importers', 'studio']))
  assert.ok(qualification)
  update(qualification)
  writeFileSync(path, documents.map((document) => document.toString()).join('\n---\n'))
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

describe('Studio dependency qualification', () => {
  it('admits the real Studio and fixture manifests, vendored archive and lock importers', () => {
    withFixture((directory) => {
      assert.match(verify(directory), /verified Studio dependencies/u)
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
      writeFileSync(resolve(directory, 'studio', vendored[0]), 'other bytes')
      refusal(directory, /@astrale-os\/visual@file:studio\/vendor\/.+ must pin the bytes of/u)
    })
    withFixture(
      (directory) =>
        refusal(directory, /studio\/vendor\/.+\.tgz must be tracked in this repository/u),
      { track: false },
    )
    withFixture((directory) => {
      changeManifest(directory, 'package.json', (manifest) => {
        manifest.dependencies['@astrale-os/visual'] = 'file:../visual/astrale-os-visual-0.1.0.tgz'
      })
      refusal(
        directory,
        /studio\/package\.json dependencies\.@astrale-os\/visual must resolve through a registry package version/u,
      )
    })
  })

  it('refuses an Astrale package the lock resolves from an archive Studio does not vendor', () => {
    withFixture((directory) => {
      changeLock(directory, (lock) => {
        lock.setIn(
          ['packages', '@astrale-os/other@file:studio/vendor/other.tgz'],
          lock.createNode({ resolution: { tarball: 'file:studio/vendor/other.tgz' } }),
        )
      })
      refusal(
        directory,
        /@astrale-os\/other@file:studio\/vendor\/other\.tgz must resolve from the public npm registry/u,
      )
    })
  })

  it('refuses a workspace package', () => {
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
      changeManifest(directory, 'package.json', (manifest) => {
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
      changeLock(directory, (lock) => {
        lock.setIn(
          ['importers', 'studio/e2e/fixture/peer', 'dependencies', '@astrale-os/sdk', 'specifier'],
          '0.0.0',
        )
      })
      refusal(
        directory,
        /importer studio\/e2e\/fixture\/peer must retain dependencies\.@astrale-os\/sdk/u,
      )
    })
  })
})
