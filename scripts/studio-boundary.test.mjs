import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, posix, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ts } from 'ts-morph'

/**
 * Studio is leaving this repository. Its server will reach the CLI only through the host the CLI
 * hands it and the CLI's public commands, never through the CLI's modules. Until then, every
 * module Studio imports from outside `studio/` is listed here, as `<Studio file> -> <target>`.
 * The list only shrinks: a new edge fails, and so does an edge that is gone.
 */
const STUDIO_EDGES = [
  'studio/e2e/registry-adapter.ts -> src/admin/registry',
  'studio/e2e/registry-adapter.ts -> src/connection',
  'studio/server/instances/active.ts -> src/admin/instance',
  'studio/server/instances/active.ts -> src/commands/studio-views',
  'studio/server/instances/active.ts -> src/lib/admin/ownership',
  'studio/server/instances/active.ts -> src/lib/instance/bookmarks',
  'studio/server/instances/live-session.test.ts -> src/connection/target',
  'studio/server/instances/live-session.ts -> src/connection',
  'studio/server/instances/live-session.ts -> src/connection/session',
  'studio/server/instances/live-session.ts -> src/connection/target',
  'studio/server/instances/live-session.ts -> src/lib/ca-fetch',
  'studio/server/instances/live.test.ts -> src/connection',
  'studio/server/instances/live.test.ts -> src/connection/target',
  'studio/server/instances/live.ts -> src/connection/session',
  'studio/server/instances/live.ts -> src/connection/target',
  'studio/server/instances/live.ts -> src/lib/config',
  'studio/server/instances/root.test.ts -> src/identity',
  'studio/server/instances/root.test.ts -> src/lib/meta',
  'studio/server/instances/root.ts -> src/identity',
  'studio/server/instances/root.ts -> src/lib/meta',
  'studio/server/introspect/behavior/read.ts -> src/admin/registry/deployment',
  'studio/server/source/release.ts -> src/admin/registry/deployment',
  'studio/server/source/release.ts -> src/admin/registry/model',
  'studio/server/views/session.ts -> src/commands/studio-views',
  'studio/server/views/session.ts -> src/lib/admin/ownership',
  'studio/server/views/session.ts -> src/lib/view/resolve',
  'studio/server/workspace/create.test.ts -> src/lib/scaffolder',
  'studio/server/workspace/create.ts -> src/lib/scaffolder',
  'studio/server/workspace/runtime.test.ts -> package.json',
  'studio/server/workspace/runtime.ts -> package.json',
  'studio/server/workspace/versions/context.ts -> src/admin/registry/deployment',
  'studio/server/workspace/versions/decoding.ts -> src/admin/registry/order',
  'studio/server/workspace/versions/registry/cli-session.test.ts -> src/admin/contract',
  'studio/server/workspace/versions/registry/cli-session.test.ts -> src/admin/registry',
  'studio/server/workspace/versions/registry/cli-session.test.ts -> src/connection',
  'studio/server/workspace/versions/registry/cli-session.ts -> src/admin/registry',
  'studio/server/workspace/versions/registry/cli-session.ts -> src/connection',
  'studio/server/workspace/versions/registry/decode.ts -> src/admin/contract',
  'studio/server/workspace/versions/relation.ts -> src/admin/registry/order',
]

const repository = fileURLToPath(new URL('..', import.meta.url))

/** Each module a Studio source under `root` imports from outside `studio/`, sorted. */
function studioEdges(root) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', 'studio'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((path) => /\.(?:[cm]?[jt]sx?)$/u.test(path) && !path.startsWith('studio/client/dist/'))
    .filter((path) => existsSync(resolve(root, path)))
  const edges = new Set()
  for (const file of files) {
    for (const specifier of importsOf(readFileSync(resolve(root, file), 'utf8'))) {
      if (!specifier.startsWith('.')) continue
      const target = posix.normalize(posix.join(posix.dirname(file), specifier))
      if (!target.startsWith('studio/')) edges.add(`${file} -> ${target}`)
    }
  }
  return [...edges].sort()
}

/** Static and dynamic imports, re-exports, `require` and Bun's `mock.module` of one source. */
function importsOf(text) {
  const specifiers = ts.preProcessFile(text, true, true).importedFiles.map((file) => file.fileName)
  for (const match of text.matchAll(/\bmock\.module\s*\(\s*(['"`])([^'"`\n]+)\1/gu))
    specifiers.push(match[2])
  return specifiers
}

describe('Studio boundary', () => {
  it('imports from outside studio/ only the edges still listed', () => {
    const edges = studioEdges(repository)
    assert.deepEqual(
      edges.filter((edge) => !STUDIO_EDGES.includes(edge)),
      [],
      'Studio must not import more CLI code: reach the CLI through its host or its commands',
    )
    assert.deepEqual(
      STUDIO_EDGES.filter((edge) => !edges.includes(edge)),
      [],
      'these edges are gone: remove them from STUDIO_EDGES',
    )
  })

  it('finds every kind of import that leaves studio/', () => {
    const root = mkdtempSync(resolve(tmpdir(), 'cli-studio-boundary-'))
    try {
      const file = resolve(root, 'studio/server/module.test.ts')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(
        file,
        [
          "import type { A } from '../../src/a'",
          "export { b } from '../../src/b'",
          "import '../../src/c'",
          "const d = await import('../../src/d')",
          "const e = require('../../src/e')",
          "mock.module('../../src/f', () => ({}))",
          "import pkg from '../../package.json'",
          "import { inside } from './inside'",
          "import { sdk } from '@astrale-os/sdk'",
          "const generated = `import { g } from '../../src/g'`",
          "// import { h } from '../../src/h'",
        ].join('\n'),
      )
      execFileSync('git', ['init', '--quiet', root])
      assert.deepEqual(
        studioEdges(root).map((edge) => edge.split(' -> ')[1]),
        ['package.json', 'src/a', 'src/b', 'src/c', 'src/d', 'src/e', 'src/f'],
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
