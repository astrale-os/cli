import { afterEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { installTestHost } from '../test-host'
import { annotateOrigin, createDomain } from './create'
import { initWorkspaceRoot, workspaceRoot } from './root'

const roots: string[] = []

afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

test('workspace creation annotates the schema definition behind a current barrel', () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-create-origin-'))
  roots.push(root)
  mkdirSync(join(root, 'schema', 'application'), { recursive: true })
  const barrel = join(root, 'schema', 'index.ts')
  const definition = join(root, 'schema', 'application', 'index.ts')
  writeFileSync(barrel, `export { schema } from './application/index.js'\n`)
  writeFileSync(
    definition,
    `export const ORIGIN = 'application.example.dev' as const
const input = { name: 'Test Domain', classes: {} } as const
export const schema = defineSchema(ORIGIN, input)
`,
  )

  annotateOrigin(root)
  annotateOrigin(root)

  expect(readFileSync(barrel, 'utf8')).not.toContain('ORIGIN —')
  const source = readFileSync(definition, 'utf8')
  expect(source).toContain('// ORIGIN —')
  expect(source.indexOf('// ORIGIN —')).toBeLessThan(source.indexOf('defineSchema(ORIGIN'))
  expect(source.match(/\/\/ ORIGIN —/g)).toHaveLength(1)
})

test('creation refuses a bad name or a taken folder, scaffolds with no instance, and reports a refusal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-create-'))
  roots.push(root)
  mkdirSync(join(root, 'taken'))
  // a runtime that records its argv and whether it was asked to be Bun, then refuses, so
  // nothing is fetched or scaffolded
  const runtime = join(root, 'bun')
  writeFileSync(
    runtime,
    `#!/bin/sh\nprintf '%s\\n' "$BUN_BE_BUN" "$@" > "${join(root, 'argv')}"\necho 'scaffold refused'\nexit 1\n`,
  )
  chmodSync(runtime, 0o755)
  const { scaffolder } = installTestHost({ scaffolder: 'create-astrale-domain@>=0.0.0-test' })
  const previous = workspaceRoot()
  initWorkspaceRoot(root)
  try {
    for (const name of ['../escape', '.hidden', 'Two words'])
      expect(await createDomain(name, runtime)).toMatchObject({ ok: false, output: '' })
    expect((await createDomain('taken', runtime)).error).toContain('already exists')

    expect(await createDomain('crm', runtime)).toMatchObject({
      ok: false,
      output: 'scaffold refused',
    })
    // the Studio's own Bun, the CLI's scaffolder, non-interactive, naming no instance
    expect(readFileSync(join(root, 'argv'), 'utf8').trim().split('\n')).toEqual([
      '1',
      'x',
      scaffolder,
      'crm',
      '--yes',
    ])
  } finally {
    initWorkspaceRoot(previous)
  }
})
