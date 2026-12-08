import { afterEach, expect, test } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  bundleInputs,
  decodeKeptDigests,
  keptDigestsOf,
  movedComponents,
  type BundleInputComponents,
  type BundleInputsOf,
  type KeptDigests,
  type Reading,
} from './inputs'

const workspaces: string[] = []
afterEach(() => {
  while (workspaces.length) rmSync(workspaces.pop()!, { recursive: true, force: true })
})

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function link(target: string, path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  symlinkSync(target, path, 'dir')
}

/**
 * A pnpm workspace: `notes` links `sibling`, which links `deep`; `notes` also has a package
 * installed in a store, and every kind of folder no reading of it takes a source from.
 */
function workspace() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'studio-inputs-')))
  workspaces.push(top)
  const notes = join(top, 'domains', 'notes')
  const sibling = join(top, 'domains', 'sibling')
  const deep = join(top, 'packages', 'deep')
  write(join(top, 'package.json'), '{"private":true}\n')
  write(join(top, 'tsconfig.base.json'), '{}\n')
  write(join(top, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n")
  write(join(top, 'node_modules', '.pnpm', 'lock.yaml'), "lockfileVersion: '9.0'\n")
  const store = join(top, 'node_modules', '.pnpm', 'left-pad@1.0.0', 'node_modules', 'left-pad')
  write(join(store, 'index.js'), 'export {}\n')

  for (const file of [
    'domain.ts',
    'schema/index.ts',
    'frontend/src/app.tsx',
    'actions/approve.ts',
    'vite.config.ts',
    'tests/datasets/demo.ts',
    'views/routes.ts',
    '.git/index',
    '.domain-studio/.cache/schema-bundle.json',
    '.astrale/logs/dev.log',
    'dist/index.js',
    'frontend/dist/index.js',
  ])
    write(join(notes, file), `// ${file}\n`)
  link(sibling, join(notes, 'node_modules', '@workspace', 'sibling'))
  link(store, join(notes, 'node_modules', 'left-pad'))
  // a link back up the tree is followed once, not forever
  link(join(notes, 'views'), join(notes, 'views', 'again'))

  for (const file of ['schema/index.ts', 'dist/index.js', '.git/index']) {
    write(join(sibling, file), `// ${file}\n`)
  }
  link(deep, join(sibling, 'node_modules', 'deep'))
  write(join(deep, 'index.ts'), 'export {}\n')

  const of: BundleInputsOf = {
    root: notes,
    domainFile: join(notes, 'domain.ts'),
    format: 'v1',
    studio: 'studio',
    extractor: 'extractor',
    installed: 'installed',
  }
  const read = (reading?: Reading) => bundleInputs(of, reading)
  return { top, notes, sibling, deep, store, of, read }
}

test('the inputs are read the same twice, and name the folders read outside the root', () => {
  const at = workspace()
  const first = at.read()
  expect(at.read()).toEqual(first)
  expect(first.linkedRoots).toEqual([at.sibling, at.deep].sort())
})

test('a change to any source a reading of the Domain can reach moves its component', () => {
  const at = workspace()
  const moves = (path: string, component: keyof BundleInputComponents) => {
    const before = at.read()
    write(path, `// changed ${Math.random()}\n`)
    const after = at.read()
    expect([path, movedComponents(before.components, after.components)]).toEqual([
      path,
      [component],
    ])
    expect(after.key).not.toBe(before.key)
  }
  // the SDK's analysis reads all of these; the fileset keyed before did not hold them
  for (const file of [
    'frontend/src/app.tsx',
    'actions/approve.ts',
    'vite.config.ts',
    'tests/datasets/demo.ts',
    'views/routes.ts',
    'catalogs/new.ts',
  ])
    moves(join(at.notes, file), 'sources')
  // a linked sibling, its build output, and what it links in turn
  moves(join(at.sibling, 'schema', 'index.ts'), 'linked')
  moves(join(at.sibling, 'dist', 'index.js'), 'linked')
  moves(join(at.deep, 'index.ts'), 'linked')
  // what module resolution reads above the root
  moves(join(at.top, 'package.json'), 'config')
  moves(join(at.top, 'tsconfig.base.json'), 'config')
  moves(join(at.top, 'pnpm-lock.yaml'), 'config')
  // what the install says it installed
  moves(join(at.top, 'node_modules', '.pnpm', 'lock.yaml'), 'installed')
})

test('installed packages, version control, Studio state and build output leave the key', () => {
  const at = workspace()
  const before = at.read()
  for (const file of [
    join(at.store, 'index.js'),
    join(at.notes, '.git', 'index'),
    join(at.notes, '.domain-studio', '.cache', 'schema-bundle.json'),
    join(at.notes, '.astrale', 'logs', 'dev.log'),
    join(at.notes, 'dist', 'index.js'),
    join(at.notes, 'frontend', 'dist', 'index.js'),
    join(at.sibling, '.git', 'index'),
  ])
    write(file, `// changed ${Math.random()}\n`)
  expect(at.read()).toEqual(before)
})

test('a file rewritten after its digest was kept is read again, whatever its mtime says', async () => {
  const at = workspace()
  const file = join(at.notes, 'frontend', 'src', 'app.tsx')
  write(file, 'a\n')
  // past the settling step, the digest is kept and the file is not read again unchanged
  await Bun.sleep(2_100)
  const before = at.read()
  expect(at.read()).toEqual(before)
  // the same size, and the mtime set back: only the change time tells
  const { atime, mtime } = statSync(file)
  writeFileSync(file, 'b\n')
  utimesSync(file, atime, mtime)
  expect(movedComponents(before.components, at.read().components)).toEqual(['sources'])
}, 10_000)

/** The inputs as a new process reads them, having taken `kept`: its key, and the files it read. */
function readInAnotherProcess(of: BundleInputsOf, kept: KeptDigests) {
  const reading = Bun.spawnSync([
    process.execPath,
    '-e',
    `const { bundleInputs, keepDigests } = await import(${JSON.stringify(join(import.meta.dirname, 'inputs.ts'))})
     keepDigests(${JSON.stringify(kept)})
     const reading = { files: [], read: 0 }
     const { key, components } = bundleInputs(${JSON.stringify(of)}, reading)
     console.log(JSON.stringify({ key, components, read: reading.read }))`,
  ])
  return JSON.parse(reading.stdout.toString()) as {
    key: string
    components: BundleInputComponents
    read: number
  }
}

test('a later process reads no unchanged file again, and a file rewritten since it was kept', async () => {
  const at = workspace()
  const file = join(at.notes, 'frontend', 'src', 'app.tsx')
  // past the settling step, every digest is kept
  await Bun.sleep(2_100)
  const reading: Reading = { files: [], read: 0 }
  const kept = at.read(reading)
  expect(reading.read).toBe(reading.files.length)
  const digests = keptDigestsOf(reading.files)
  expect(Object.keys(digests.files).sort()).toEqual([...new Set(reading.files)].sort())

  const later = readInAnotherProcess(at.of, digests)
  expect([later.key, later.read]).toEqual([kept.key, 0])

  // the same size, and the mtime set back: only the change time tells
  const { atime, mtime } = statSync(file)
  writeFileSync(file, '// frontend/src/app.tsy\n')
  utimesSync(file, atime, mtime)
  const rewritten = readInAnotherProcess(at.of, digests)
  expect(movedComponents(kept.components, rewritten.components)).toEqual(['sources'])
  expect(rewritten.read).toBe(1)
}, 20_000)

test('kept digests a file holds are taken only whole and well formed', () => {
  const digest = 'a'.repeat(64)
  const entry = ['1', '2', '3', '4', '5', digest]
  expect(decodeKeptDigests({ format: 1, files: { '/a': entry } })).toEqual({
    format: 1,
    files: { '/a': entry as never },
  })
  for (const broken of [
    null,
    { format: 2, files: {} },
    { format: 1 },
    { format: 1, files: { '/a': entry.slice(0, 5) } },
    { format: 1, files: { '/a': ['1', '2', '3', '4', '-5', digest] } },
    { format: 1, files: { '/a': ['1', '2', '3', '4', '5', 'not a digest'] } },
  ])
    expect(decodeKeptDigests(broken)).toBeNull()
})
