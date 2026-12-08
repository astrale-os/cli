import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { SchemaIR, StudioSchemaBundle } from '../../shared/contracts/schema'

import { STUDIO_SCHEMA_PROJECTION_VERSION } from '../../shared/contracts/schema'
import {
  BASELINE_FORMAT_VERSION,
  captureBaseline,
  computeChanges,
  currentSchemaOf,
  hashAnatomyFiles,
  loadBaseline,
  seedBaseline,
} from './baseline'
import { writeJson, writeState } from './store'

const roots: string[] = []

afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-baseline-'))
  roots.push(root)
  return root
}

test('hashes the Domain definition and vertical authoring files, a config-selected nested definition included', () => {
  const root = folder()
  const anatomy = [
    'domain.ts',
    'functions/risk/index.ts',
    'package.json',
    'providers/mail/index.ts',
    'queries/risk/index.ts',
    'runtime.ts',
    'schema/index.ts',
    'ui/risk/screen.tsx',
    'views/risk/index.ts',
  ]
  for (const file of [...anatomy, 'README.md', 'domain/domain.ts', 'domain/schema/index.ts']) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), `${file}\n`)
  }
  expect(Object.keys(hashAnatomyFiles(root, 'schema')).sort()).toEqual(anatomy)
  expect(hashAnatomyFiles(root, 'domain/schema', join(root, 'domain/domain.ts'))).toMatchObject({
    'domain/domain.ts': expect.any(String),
    'domain/schema/index.ts': expect.any(String),
  })
})

const schema = (domain: string): SchemaIR => ({
  format: 'astrale.dsl',
  version: 'v1',
  domain,
  classes: {},
  importsByKey: {},
  importedClassesByKey: {},
  functions: {},
  views: {},
  policies: {},
  dependencies: [],
  core: { nodes: {}, edges: [] },
})

const canonicalRoot = {
  format: 'astrale.dsl',
  version: 'v1',
  origin: 'notes.example.dev',
} as const

test('a baseline persists versioned, with its revision and raw root; any missing, unparsable, malformed or future part invalidates it', () => {
  const root = folder()
  const revision = `sha256:${'d'.repeat(64)}` as const
  captureBaseline(
    root,
    { ir: schema('notes.example.dev'), root: canonicalRoot, revision },
    { source: 'hash' },
  )
  expect(loadBaseline(root)).toMatchObject({
    formatVersion: BASELINE_FORMAT_VERSION,
    revision,
    root: canonicalRoot,
    files: { source: 'hash' },
  })

  const meta = (formatVersion: number, projectionVersion: number) => ({
    formatVersion,
    projectionVersion,
    revision,
  })
  const V = BASELINE_FORMAT_VERSION
  const P = STUDIO_SCHEMA_PROJECTION_VERSION
  for (const [file, content] of [
    ['meta.json', { formatVersion: V, projectionVersion: P }],
    ['meta.json', meta(V + 1, P)],
    ['meta.json', meta(V, P + 1)],
    ['ir.json', { ...schema('notes.example.dev'), classes: { Broken: null } }],
    ['ir.json', { ...schema('notes.example.dev'), version: 'legacy' }],
    // a snapshot without a Schema is no baseline
    ['ir.json', 'null'],
    ['schema-root.json', { canonical: true }],
    ['files.json', { source: 42 }],
    ...['meta.json', 'ir.json', 'schema-root.json', 'files.json'].flatMap((name) => [
      [name, null],
      [name, '{'],
    ]),
  ] as const) {
    captureBaseline(root, { ir: schema('notes.example.dev'), root: canonicalRoot, revision }, {})
    expect(loadBaseline(root)).not.toBeNull()
    const path = `.cache/baseline/${file}`
    if (content === null) rmSync(join(root, '.domain-studio', path))
    else if (typeof content === 'string') writeState(root, path, content)
    else writeJson(root, path, content)
    expect(loadBaseline(root)).toBeNull()
  }
})

test('only a bundle that holds a Schema seeds the baseline, and the first one stays', () => {
  const root = folder()
  mkdirSync(join(root, 'schema'), { recursive: true })
  writeFileSync(join(root, 'schema/index.ts'), 'export const schema = {}\n')
  const handle = { root, schemaDirName: 'schema', domainFile: join(root, 'domain.ts') }
  const bundle = (ir: SchemaIR | null): StudioSchemaBundle => ({
    domainId: 'notes',
    renderFingerprint: 'sha-none',
    schemaMode: ir ? 'canonical-preview' : 'unavailable',
    ir,
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    error: ir ? null : { kind: 'source', message: 'schema failed to compile' },
    extractedAt: new Date().toISOString(),
  })

  seedBaseline(handle, bundle(null))
  seedBaseline(handle, null)
  expect(loadBaseline(root)).toBeNull()

  seedBaseline(handle, bundle(schema('first.example.dev')))
  seedBaseline(handle, bundle(schema('second.example.dev')))
  expect(loadBaseline(root)).toMatchObject({
    ir: { domain: 'first.example.dev' },
    files: { 'schema/index.ts': expect.any(String) },
  })
})

test('keeps the git diff the caller read, once a baseline is held', () => {
  const root = folder()
  const current = { state: 'read', ir: schema('notes.example.dev'), revision: null } as const
  const diff = 'diff --git a/schema/index.ts b/schema/index.ts'
  expect(computeChanges(root, current, {}, diff)).toEqual({
    schema: { state: 'unchanged' },
    fileChanges: [],
  })
  captureBaseline(root, { ir: schema('notes.example.dev'), root: null, revision: null }, {})
  expect(computeChanges(root, current, {}, diff).gitDiff).toBe(diff)
})

test('a current extraction that holds no Schema is unread, with its reason, never unchanged', () => {
  const root = folder()
  const reason = 'schema/index.ts(4,1): Cannot find name `Clas`.'
  const failed = { ir: null, error: { message: reason } } as StudioSchemaBundle
  const current = currentSchemaOf(failed)
  const unread = { state: 'unread', reason } as const
  expect(current).toEqual(unread)

  // no baseline yet: still unread, not "no changes"
  expect(computeChanges(root, current, {})).toEqual({ schema: unread, fileChanges: [] })

  // against a baseline: still unread
  captureBaseline(root, { ir: schema('notes.example.dev'), root: null, revision: null }, {})
  expect(computeChanges(root, current, {}).schema).toEqual(unread)
  expect(currentSchemaOf(null)).toEqual({
    state: 'unread',
    reason: 'The Domain is no longer in the workspace.',
  })
})

test('a read Schema that differs from the baseline is changed, with each change, unless both are the same admitted revision', () => {
  const root = folder()
  const revision = `sha256:${'c'.repeat(64)}` as const
  const read = (domain: string, at: typeof revision | null) =>
    computeChanges(root, { state: 'read', ir: schema(domain), revision: at }, {}).schema
  captureBaseline(
    root,
    {
      ir: schema('notes.example.dev'),
      root: { ...canonicalRoot, origin: 'notes.example.dev' },
      revision,
    },
    {},
  )
  expect(read('renamed.example.dev', null)).toEqual({
    state: 'changed',
    changes: [{ kind: 'schema-metadata-changed', target: 'renamed.example.dev' }],
  })
  // equal admitted revisions suppress projection-only churn
  expect(read('renamed.example.dev', revision)).toEqual({ state: 'unchanged' })
})
