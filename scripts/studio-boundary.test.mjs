import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, posix, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ts } from 'ts-morph'

/**
 * Studio is leaving this repository. Its server reaches the CLI only through the host the CLI hands
 * it (`studio/host`) and the CLI's public commands, never through the CLI's modules: a Studio
 * source imports nothing outside `studio/`.
 */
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
  it('imports nothing from outside studio/', () => {
    assert.deepEqual(
      studioEdges(repository),
      [],
      'Studio must not import CLI code: reach the CLI through its host or its commands',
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
