import { afterEach, expect, test } from 'bun:test'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { scanWorkspace } from '../workspace/scan'
import {
  analyzeProjectConfig,
  declaredOrigin,
  getDomain,
  isDomainDir,
  registerDomain,
  resolveDomainEntry,
  resolveSchemaEntry,
  unregisterDomain,
} from './registry'

const roots: string[] = []
const domainIds: string[] = []

afterEach(() => {
  while (domainIds.length) unregisterDomain(domainIds.pop()!)
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

const PROJECT = `import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain })
`
const DOMAIN = `import { defineDomain } from '@astrale-os/sdk/domain'
import { schema } from './schema/index.js'
export default defineDomain({ schema, runtime: {} as never })
`

/** A Domain folder: the conventional project, with any file replaced or added. */
function domainDir(files: Record<string, string> = {}, parent?: string): string {
  const root = parent ?? mkdtempSync(join(tmpdir(), 'studio-registry-'))
  if (!parent) roots.push(root)
  const all = {
    'astrale.config.ts': PROJECT,
    'domain.ts': DOMAIN,
    'schema/index.ts': 'export const schema = {}\n',
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

function register(root: string) {
  const handle = registerDomain(root)
  if (handle) domainIds.push(handle.id)
  return handle
}

test('same-named projects keep separate, stable handles across rescans', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'studio-duplicate-domains-'))
  roots.push(workspace)
  const source = domainDir()
  const paths = [join(workspace, 'admin/domain'), join(workspace, 'ui/domain')]
  for (const path of paths) cpSync(source, path, { recursive: true })

  const initial = scanWorkspace(workspace)
  domainIds.push(...initial.map((handle) => handle.id))
  expect(new Set(initial.map((handle) => handle.id)).size).toBe(2)
  for (const handle of scanWorkspace(workspace)) {
    expect(handle).toBe(initial.find((entry) => entry.root === handle.root)!)
    expect(getDomain(handle.id)).toBe(handle)
  }
  // registration order does not decide identity
  for (const handle of initial) unregisterDomain(handle.id)
  for (const path of paths.toReversed())
    expect(registerDomain(path)?.id).toBe(initial.find((handle) => handle.root === path)?.id)
})

test('a handle is replaced when the Domain definition selects another Schema', () => {
  const root = domainDir()
  const first = register(root)!
  expect(registerDomain(root)).toBe(first)

  domainDir(
    {
      'model/replacement.ts': 'export const replacement = {}\n',
      'domain.ts': `import { defineDomain } from '@astrale-os/sdk/domain'
import { replacement } from './model/replacement.js'
export default defineDomain({ schema: replacement, runtime: {} as never })
`,
    },
    root,
  )
  expect(registerDomain(root)).toMatchObject({
    schemaIndex: join(root, 'model/replacement.ts'),
    schemaDirName: 'model',
  })
})

test('reads the Domain and Datasets of the default-exported Project only, through local bindings', () => {
  const root = domainDir({
    'domain.ts': 'export default {}\n',
    'domain/domain.ts': DOMAIN,
    'domain/schema/index.ts': 'export const schema = {}\n',
    'astrale.config.ts': `import { defineProject as project } from '@astrale-os/sdk/project'
import { dataset, tests } from '@astrale-os/sdk/testing'
import { domain as authored } from './domain/domain.js'
const unrelated = project({ tests: tests({ datasets: [dataset('./ignored.ts')] }) })
const selected = authored
export default project({
  domain: selected,
  // in order, once each; a reference computed at runtime is not a static one
  tests: tests({
    datasets: [
      dataset('./tests/demo.ts'),
      dataset(\`./tests/big.ts\`),
      dataset('./tests/demo.ts'),
      dataset(process.env.DYNAMIC ?? './tests/dynamic.ts'),
    ],
  }),
})
`,
  })
  expect(analyzeProjectConfig(root)).toEqual({
    domainFile: join(root, 'domain/domain.ts'),
    datasets: ['./tests/demo.ts', './tests/big.ts'],
    environments: { declared: false, environments: [], complete: true },
    sets: {},
    runtime: './runtime.ts',
  })
  expect(register(root)).toMatchObject({
    domainFile: join(root, 'domain/domain.ts'),
    schemaIndex: join(root, 'domain/schema/index.ts'),
  })
})

test('reads the declared Environments and their deployment adapters, never executing them', () => {
  const root = domainDir({
    'astrale.config.ts': `import * as adapters from '@astrale-os/adapter-astrale'
import { cloudflare as worker } from '@astrale-os/adapter-cloudflare'
import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
const platform = { name: 'astrale-platform' } as const
const production = { deployment: worker({ namespace: platform }) }
export default defineProject({
  domain,
  environments: {
    development: { deployment: adapters.services({ name: 'issues' }) },
    production,
    'pre-release': { deployment: makeDeployment() },
    [computed]: { deployment: worker({}) },
  },
})
`,
  })
  expect(analyzeProjectConfig(root).environments).toEqual({
    declared: true,
    environments: [
      {
        name: 'development',
        adapter: { module: '@astrale-os/adapter-astrale', export: 'services' },
      },
      {
        name: 'production',
        adapter: { module: '@astrale-os/adapter-cloudflare', export: 'cloudflare' },
      },
      { name: 'pre-release' },
    ],
    complete: false,
  })
  const spread = domainDir({
    'astrale.config.ts': PROJECT.replace(
      'defineProject({ domain })',
      'defineProject({ domain, environments: { ...shared } })',
    ),
  })
  expect(analyzeProjectConfig(spread).environments).toEqual({
    declared: true,
    environments: [],
    complete: false,
  })
})

test('reads what each Environment sets, by name only, as its adapter parameters write them', () => {
  const root = domainDir({
    'astrale.config.ts': `import { cloudflare } from '@astrale-os/adapter-cloudflare'
import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
const shared = { namespace: { name: 'astrale-platform' }, vars: { REGION: 'eu' } } as const
const vars = { REGION: 'us', 'SUPPORT_EMAIL': 'help@example.com' }
export default defineProject({
  domain,
  environments: {
    development: { deployment: cloudflare() },
    staging: { deployment: cloudflare({ ...shared, secrets: '.env.staging' }) },
    production: {
      deployment: cloudflare({
        secrets: \`.env.production\`,
        vars,
        wrangler: { services: [{ binding: 'ROUTER', service: 'r' }] },
      }),
    },
    preview: { deployment: cloudflare({ secrets: pick(), vars }) },
    demo: { deployment: cloudflare({ vars: load() }) },
  },
})
`,
  })
  expect(analyzeProjectConfig(root).sets).toEqual({
    development: { vars: [], bindings: [] },
    staging: { secretsFile: '.env.staging', vars: ['REGION'], bindings: [] },
    production: {
      secretsFile: '.env.production',
      vars: ['REGION', 'SUPPORT_EMAIL'],
      bindings: ['ROUTER'],
    },
    // a secrets file or vars Studio cannot read leave what the Environment sets unknown
    preview: null,
    demo: null,
  })
})

test('reads the runtime module the Project names, the conventional one by default', () => {
  const runtimeOf = (entrypoints: string) =>
    analyzeProjectConfig(
      domainDir({
        'astrale.config.ts': PROJECT.replace(
          'defineProject({ domain })',
          `defineProject({ domain${entrypoints} })`,
        ).replace('export default', "const runtime = './src/runtime.ts'\nexport default"),
      }),
    ).runtime
  expect(runtimeOf('')).toBe('./runtime.ts')
  expect(runtimeOf(', entrypoints: { client: "./client.ts" }')).toBe('./runtime.ts')
  expect(runtimeOf(", entrypoints: { runtime: './app/runtime.ts' }")).toBe('./app/runtime.ts')
  expect(runtimeOf(', entrypoints: { runtime }')).toBe('./src/runtime.ts')
  // a value the reading cannot tell names no runtime module
  expect(runtimeOf(', entrypoints: { runtime: pick() }')).toBeNull()
  expect(runtimeOf(', entrypoints: { ...shared }')).toBeNull()
  expect(runtimeOf(', entrypoints')).toBeNull()
})

test.each([
  [
    'no Project',
    { 'astrale.config.ts': "import domain from './domain.js'\nexport default domain" },
  ],
  [
    'a Project without a Domain',
    {
      'astrale.config.ts':
        "import { defineProject } from '@astrale-os/sdk/project'\nexport default defineProject({})",
    },
  ],
  [
    'a missing Domain module',
    { 'astrale.config.ts': PROJECT.replace('./domain.js', './missing.js') },
  ],
  [
    'a defineDomain the SDK does not export',
    { 'domain.ts': DOMAIN.replace('@astrale-os/sdk/domain', './local-sdk.js') },
  ],
  ['a Domain that selects no Schema', { 'domain.ts': 'export default {}\n' }],
])('refuses %s, whatever conventional files exist', (_, files) => {
  const root = domainDir(files)
  expect(isDomainDir(root)).toBe(false)
  expect(registerDomain(root)).toBeNull()
})

test('follows the Schema binding through namespaces, folders and package aliases', () => {
  const schemaOf = (files: Record<string, string>) => {
    const root = domainDir(files)
    return resolveSchemaEntry(root, join(root, 'domain.ts'))?.slice(root.length + 1)
  }
  expect(
    schemaOf({
      'model/definition.ts': 'export const selected = {}\n',
      'domain.ts': `import { defineDomain as compose } from '@astrale-os/sdk'
import * as definitions from './model/definition.js'
export default compose({ schema: definitions.selected, runtime: {} as never })
`,
    }),
  ).toBe('model/definition.ts')
  expect(schemaOf({ 'domain.ts': DOMAIN.replace('./schema/index.js', './schema') })).toBe(
    'schema/index.ts',
  )
  // a standalone executable cannot ask its own resolver for a Domain's `imports`
  for (const target of ['./schema/index.ts', './schema/index.js'])
    expect(
      schemaOf({
        'package.json': JSON.stringify({ imports: { '#schema': target } }),
        'domain.ts': DOMAIN.replace('./schema/index.js', '#schema'),
      }),
    ).toBe('schema/index.ts')

  // …but never to a module outside the Domain root
  const outside = domainDir({ 'schema.ts': 'export const schema = {}\n' })
  const nested = domainDir(
    {
      'domain/package.json': JSON.stringify({ imports: { '#schema': '../schema.ts' } }),
      'domain/astrale.config.ts': PROJECT,
      'domain/domain.ts': DOMAIN.replace('./schema/index.js', '#schema'),
    },
    outside,
  )
  expect(isDomainDir(join(nested, 'domain'))).toBe(false)
})

test('an edit is seen on the very next analysis, even at the same size and mtime', () => {
  const root = domainDir({ 'schemb/index.ts': 'export const schema = {}\n' })
  const domainFile = join(root, 'domain.ts')
  expect(resolveSchemaEntry(root, domainFile)).toBe(join(root, 'schema/index.ts'))

  const stamp = statSync(domainFile)
  writeFileSync(domainFile, DOMAIN.replace('./schema/', './schemb/'))
  utimesSync(domainFile, stamp.atime, stamp.mtime)
  expect(resolveSchemaEntry(root, domainFile)).toBe(join(root, 'schemb/index.ts'))

  // module resolution stays live while the parsed sources are reused
  rmSync(join(root, 'schemb/index.ts'))
  expect(isDomainDir(root)).toBe(false)
  rmSync(join(root, 'astrale.config.ts'))
  expect(resolveDomainEntry(root)).toBeNull()
})

test('reads the origin the Schema declares, through a local const and one re-export, else none', () => {
  const originOf = (files: Record<string, string>) => {
    const root = domainDir(files)
    return declaredOrigin({ root, schemaIndex: join(root, 'schema/index.ts') })
  }
  const SCHEMA = `import { defineSchema } from '@astrale-os/sdk/schema'
const origin = 'notes.astrale.ai'
export const schema = defineSchema(origin, {})
`
  expect(originOf({ 'schema/index.ts': SCHEMA })).toBe('notes.astrale.ai')
  expect(
    originOf({
      'schema/index.ts':
        "export { schema } from './schema.js'\nexport { limits } from './limits.js'\n",
      'schema/schema.ts': SCHEMA,
      'schema/limits.ts': 'export const limits = {}\n',
    }),
  ).toBe('notes.astrale.ai')
  // a const the Domain's own module exports, as a Schema built from several modules names it
  const IMPORTED = `import { defineSchema } from '@astrale-os/sdk/schema'
import { ORIGIN as origin } from './origin.js'
export const schema = defineSchema(origin, {})
`
  expect(
    originOf({
      'schema/index.ts': "export { schema, ORIGIN } from './schema.js'\n",
      'schema/schema.ts': IMPORTED,
      'schema/origin.ts': "export const ORIGIN = 'notes.astrale.ai' as const\n",
    }),
  ).toBe('notes.astrale.ai')
  // a const left unexported, or a package's: no answer
  expect(
    originOf({
      'schema/index.ts': IMPORTED,
      'schema/origin.ts': "const ORIGIN = 'notes.astrale.ai'\n",
    }),
  ).toBeNull()
  expect(
    originOf({ 'schema/index.ts': IMPORTED.replace("'./origin.js'", "'@acme/origins'") }),
  ).toBeNull()
  // computed, or ambiguous: no answer rather than a wrong one
  expect(
    originOf({
      'schema/index.ts': SCHEMA.replace("'notes.astrale.ai'", 'process.env.ORIGIN!'),
    }),
  ).toBeNull()
  expect(
    originOf({
      'schema/index.ts': "export * from './a.js'\nexport * from './b.js'\n",
      'schema/a.ts': SCHEMA,
      'schema/b.ts': SCHEMA.replace('notes', 'issues'),
    }),
  ).toBeNull()
})
