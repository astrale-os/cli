import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, posix, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ts } from 'ts-morph'

/**
 * Studio is leaving this repository, and each side reaches the other only through what it
 * publishes. Studio's server reaches the CLI through the host the CLI hands it (`studio/host`) and
 * the CLI's public commands: a Studio source imports nothing outside `studio/`. The CLI reaches
 * Studio through its package entries (`@astrale-os/studio/<entry>`): a source outside `studio/`
 * imports no path inside it.
 */
const repository = fileURLToPath(new URL('..', import.meta.url))

const inStudio = (path) => path.startsWith('studio/')

/** Each `file -> module` a source under `root` imports by a relative path, sorted. */
function relativeImports(root) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((path) => /\.(?:[cm]?[jt]sx?)$/u.test(path) && !path.startsWith('studio/client/dist/'))
    .filter((path) => existsSync(resolve(root, path)))
  const edges = []
  for (const file of files) {
    for (const specifier of importsOf(readFileSync(resolve(root, file), 'utf8'))) {
      if (!specifier.startsWith('.')) continue
      edges.push([file, posix.normalize(posix.join(posix.dirname(file), specifier))])
    }
  }
  return edges
}

/** Each module a Studio source under `root` imports from outside `studio/`. */
const studioEdges = (root) =>
  crossings(relativeImports(root).filter(([file, target]) => inStudio(file) && !inStudio(target)))

/** Each Studio path a source outside `studio/` under `root` imports. */
const cliEdges = (root) =>
  crossings(relativeImports(root).filter(([file, target]) => !inStudio(file) && inStudio(target)))

const crossings = (edges) =>
  [...new Set(edges.map(([file, target]) => `${file} -> ${target}`))].sort()

/** Static and dynamic imports, re-exports, `require` and Bun's `mock.module` of one source. */
function importsOf(text) {
  const specifiers = ts.preProcessFile(text, true, true).importedFiles.map((file) => file.fileName)
  for (const match of text.matchAll(/\bmock\.module\s*\(\s*(['"`])([^'"`\n]+)\1/gu))
    specifiers.push(match[2])
  return specifiers
}

/** A throwaway repository holding `files`, by path. */
function withRepository(files, check) {
  const root = mkdtempSync(resolve(tmpdir(), 'cli-studio-boundary-'))
  try {
    for (const [path, lines] of Object.entries(files)) {
      const file = resolve(root, path)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, lines.join('\n'))
    }
    execFileSync('git', ['init', '--quiet', root])
    check(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('Studio boundary', () => {
  it('imports nothing from outside studio/', () => {
    assert.deepEqual(
      studioEdges(repository),
      [],
      'Studio must not import CLI code: reach the CLI through its host or its commands',
    )
  })

  it('is imported from outside studio/ only through its package entries', () => {
    assert.deepEqual(
      cliEdges(repository),
      [],
      'The CLI must not import a Studio path: import @astrale-os/studio/<entry>',
    )
  })

  it("is tested by the CLI's tests, until it is released from a repository of its own", () => {
    const scripts = (path) => JSON.parse(readFileSync(resolve(repository, path), 'utf8')).scripts
    // `./src`, not `src`: Bun reads a bare `src` as a filter, which also runs `studio/client/src`.
    assert.equal(
      scripts('package.json').test,
      'pnpm run assets:ensure && node scripts/qualification/source-boundary.mjs --target && bun test --isolate ./src && pnpm --dir studio test && node --test scripts/*.test.mjs',
    )
    assert.equal(scripts('package.json')['test:studio'], 'pnpm --dir studio test')
    assert.equal(
      scripts('studio/package.json').test,
      'bun scripts/pin-agent-binaries.ts --check && bun test --isolate client/src server shared && node --test scripts/*.test.mjs',
    )
  })

  it('finds every kind of import that leaves studio/', () => {
    withRepository(
      {
        'studio/server/module.test.ts': [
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
        ],
      },
      (root) =>
        assert.deepEqual(
          studioEdges(root).map((edge) => edge.split(' -> ')[1]),
          ['package.json', 'src/a', 'src/b', 'src/c', 'src/d', 'src/e', 'src/f'],
        ),
    )
  })

  it('finds every kind of import that enters studio/ from outside it', () => {
    withRepository(
      {
        'src/commands/module.test.ts': [
          "import type { A } from '../../studio/host'",
          "export { b } from '../../studio/server/b'",
          "const c = await import('../../studio/shared/c')",
          "mock.module('../../studio/server/d', () => ({}))",
          "import { e } from '@astrale-os/studio/launch'",
          "import { f } from '../lib/f'",
        ],
        'bin/run.ts': ["import pkg from '../studio/package.json'"],
        'studio/server/inside.ts': ["import { g } from '../shared/g'"],
      },
      (root) =>
        assert.deepEqual(
          cliEdges(root).map((edge) => edge.split(' -> ')[1]),
          [
            'studio/package.json',
            'studio/host',
            'studio/server/b',
            'studio/server/d',
            'studio/shared/c',
          ],
        ),
    )
  })
})
