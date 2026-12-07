import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildSourceSpans } from './spans'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function domainOf(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-spans-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

test('a constant spans where its values are written, however the core map names it', () => {
  const root = domainOf({
    'schema/constants/model.ts': `import { core } from '@astrale-os/sdk/schema'

/** The model every chat starts on. */
export const flagship = core.node(Model, {
  name: 'Flagship',
})
`,
    'schema/constants/roles.ts': `import { core } from '@astrale-os/sdk/schema'

const role = (name: string) => core.node(Role, { name })

export const roles = {
  reader: role('reader'),
  maintainer: role('maintainer'),
}
`,
    'schema/schema.ts': `import { defineSchema } from '@astrale-os/sdk/schema'

import { flagship } from './constants/model'
import { roles } from './constants/roles'

const house = core.node(Company, { name: 'House' })

export const schema = defineSchema('docs.example.dev', {
  name: 'Docs',
  classes: {},
  core: {
    nodes: {
      ...roles,
      'flag-ship': flagship,
      house,
      lost: elsewhere,
    },
  },
})
`,
  })
  const spans = buildSourceSpans({ ir: null, domainRoot: root, schemaDir: join(root, 'schema') })
  expect(spans['constant.flag-ship']).toEqual({
    file: 'schema/constants/model.ts',
    startLine: 4,
    endLine: 6,
    doc: 'The model every chat starts on.',
  })
  expect(spans['constant.reader']).toMatchObject({
    file: 'schema/constants/roles.ts',
    startLine: 6,
    endLine: 6,
  })
  expect(spans['constant.maintainer']).toMatchObject({ startLine: 7 })
  expect(spans['constant.house']).toMatchObject({ file: 'schema/schema.ts', startLine: 6 })
  // a value it cannot follow: the map's own entry
  expect(spans['constant.lost']).toMatchObject({ file: 'schema/schema.ts', startLine: 16 })
})
