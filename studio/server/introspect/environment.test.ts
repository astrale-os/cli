/**
 * The environment a Runtime declares, read from its code without running it, and from the data a
 * deployment serves; and what one Environment sets of it, names only.
 */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { ExtensionSet } from '../../../src/lib/behavior'
import type { EnvironmentNameLink, IntegrationLink } from '../../shared/contracts/schema'

import { environmentSettings, secretNames } from '../domain/environment-settings'
import { activeProviders, declaredEnvironment, servedEnvironment } from './environment'
import { newProject } from './syntax'

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

function domainDir(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-environment-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const runtimeWith = (
  options: string,
  head = '',
) => `import { defineRuntime, secret, variable } from '@astrale-os/sdk/runtime'
import { Ledger } from './integrations/ledger.js'
${head}
export const runtime = defineRuntime<Schema>()({
  integrations: { ledger: Ledger },
  ${options}
})
export default runtime
`

const read = (files: Record<string, string>) =>
  declaredEnvironment(newProject(), domainDir(files), './runtime.ts')

test('reads each declared name, with whose Provider uses it, never running the code', () => {
  const environment = read({
    'runtime.ts': runtimeWith(
      `environment: {
    ...ledgerEnvironment,
    SUPPORT_EMAIL: variable(),
    AUDIT_KEY: secret({ optional: true }),
    'REGION': variable({ default: 'eu' }),
  },`,
      "import { ledgerEnvironment } from './providers/ledger.js'",
    ),
    'providers/ledger.ts': `import { secret, variable } from '@astrale-os/sdk/runtime'
export const ledgerEnvironment = {
  LEDGER_TOKEN: secret({ provider: 'ledger' }),
  LEDGER_URL: variable({ provider: 'ledger', default: \`https://ledger.example\` }),
} as const
`,
  })
  expect(environment).toEqual({
    status: 'declared',
    names: [
      { name: 'AUDIT_KEY', kind: 'secret', required: false },
      { name: 'LEDGER_TOKEN', kind: 'secret', required: true, integration: 'ledger' },
      {
        name: 'LEDGER_URL',
        kind: 'variable',
        required: false,
        default: 'https://ledger.example',
        integration: 'ledger',
      },
      { name: 'REGION', kind: 'variable', required: false, default: 'eu' },
      { name: 'SUPPORT_EMAIL', kind: 'variable', required: true },
    ],
  })
})

test('a default the code computes the same on every run is read as the text it is', () => {
  const environment = read({
    'runtime.ts': runtimeWith(
      `environment: {
    TIMEOUT_MS: variable({ provider: 'ledger', default: String(DEFAULT_TIMEOUT_MS) }),
    REGION: variable({ default: \`\${ZONE}-\${1_0}\` }),
    LEDGER_URL: variable({ default: LEDGER_URL }),
  },`,
      `import { LEDGER_URL } from './providers/ledger.js'
const DEFAULT_TIMEOUT_MS = 300_000
const ZONE = 'eu' as const`,
    ),
    'providers/ledger.ts': "export const LEDGER_URL = 'https://ledger.example'\n",
  })
  expect(environment).toEqual({
    status: 'declared',
    names: [
      {
        name: 'LEDGER_URL',
        kind: 'variable',
        required: false,
        default: 'https://ledger.example',
      },
      { name: 'REGION', kind: 'variable', required: false, default: 'eu-10' },
      {
        name: 'TIMEOUT_MS',
        kind: 'variable',
        required: false,
        default: '300000',
        integration: 'ledger',
      },
    ],
  })
  // what may differ from one run to the next, or is not text, is not read
  const unknownOf = (options: string, head: string) =>
    read({ 'runtime.ts': runtimeWith(options, head) }).status
  expect(unknownOf('environment: { T: variable({ default: String(T) }) },', 'let T = 1')).toBe(
    'unknown',
  )
  expect(
    unknownOf(
      'environment: { T: variable({ default: String(1) }) },',
      'const String = (n: number) => `${n}s`',
    ),
  ).toBe('unknown')
  expect(unknownOf('environment: { T: variable({ default: String(now()) }) },', '')).toBe('unknown')
  expect(unknownOf('environment: { T: variable({ default: 300 }) },', '')).toBe('unknown')
})

test('a Runtime that types its environment with an interface only declares none', () => {
  expect(read({ 'runtime.ts': runtimeWith('functions: [],') })).toEqual({ status: 'undeclared' })
  // a method beside it hides nothing: only the environment must be read
  expect(read({ 'runtime.ts': runtimeWith('initialize(ctx) { return ctx },') })).toEqual({
    status: 'undeclared',
  })
  expect(
    read({ 'runtime.ts': runtimeWith('initialize() {},\n  environment: { REGION: variable() },') }),
  ).toEqual({ status: 'declared', names: [{ name: 'REGION', kind: 'variable', required: true }] })
})

test('what the reading cannot tell is unknown, never guessed', () => {
  const unknownOf = (options: string) => read({ 'runtime.ts': runtimeWith(options) }).status
  expect(unknownOf('environment: load(),')).toBe('unknown')
  expect(unknownOf('environment: { TOKEN: secret({ optional: flag }) },')).toBe('unknown')
  expect(unknownOf('environment: { [name]: secret() },')).toBe('unknown')
  expect(unknownOf('environment: { TOKEN: make() },')).toBe('unknown')
  expect(unknownOf('...shared,')).toBe('unknown')
  expect(
    declaredEnvironment(newProject(), domainDir({ 'runtime.ts': 'export default 1' }), null).status,
  ).toBe('unknown')
  expect(read({ 'runtime.ts': 'export default {}' }).status).toBe('unknown')
})

test('the environment a deployment serves is read by the SDK, interface-only as undeclared', () => {
  const set = (extensions: unknown[]) =>
    ({
      format: 'astrale.extensions',
      version: '1.0.0',
      subject: { origin: 'tasks.example', revision: 'r' },
      extensions,
    }) as unknown as ExtensionSet
  const served = set([
    {
      key: 'sdk.astrale.ai/environment',
      version: '1.0.0',
      jsonSchema: 'https://sdk.astrale.ai/schemas/environment/1.json',
      payload: {
        names: {
          TOKEN: {
            kind: 'secret',
            required: true,
            user: {
              kind: 'provider',
              integration: { key: 'ledger', id: 'demo.ledger' },
              provider: { id: 'acme', name: 'Acme' },
            },
          },
          // a Runtime that declares no Providers names none
          MAIL_KEY: {
            kind: 'secret',
            required: true,
            user: { kind: 'provider', integration: { key: 'mail', id: 'demo.mail' } },
          },
          REGION: {
            kind: 'variable',
            required: false,
            default: 'eu',
            user: { kind: 'domain' },
          },
        },
      },
    },
  ])
  expect(servedEnvironment(set([]))).toEqual({ status: 'undeclared' })
  expect(servedEnvironment(served)).toEqual({
    status: 'declared',
    names: [
      { name: 'MAIL_KEY', kind: 'secret', required: true, integration: 'mail' },
      { name: 'REGION', kind: 'variable', required: false, default: 'eu' },
      { name: 'TOKEN', kind: 'secret', required: true, integration: 'ledger' },
    ],
  })
  // the Provider the deployed runtime binds, where a name it uses says which
  expect(activeProviders(served)).toEqual({ ledger: 'acme' })
  expect(activeProviders(set([]))).toEqual({})
  expect(activeProviders(undefined)).toEqual({})
  expect(
    servedEnvironment(
      set([{ key: 'sdk.astrale.ai/environment', version: '2.0.0', jsonSchema: 'x', payload: {} }]),
    ).status,
  ).toBe('unknown')
  expect(servedEnvironment(undefined).status).toBe('unknown')
})

test('a secrets file is read for its names and which are empty, as the SDK parses it', () => {
  expect(
    secretNames(`# comment
export TOKEN="abc"
EMPTY=
QUOTED_EMPTY=''
COPY=\${TOKEN}
LOST=\${MISSING}
LITERAL='\${MISSING}'
not a line
`),
  ).toEqual({
    names: ['COPY', 'EMPTY', 'LITERAL', 'LOST', 'QUOTED_EMPTY', 'TOKEN'],
    empty: ['EMPTY', 'LOST', 'QUOTED_EMPTY'],
  })
})

test('each Environment stands for each name as the SDK check reads it', () => {
  const names: EnvironmentNameLink[] = [
    { name: 'AUDIT_KEY', kind: 'secret', required: false },
    { name: 'LEDGER_TOKEN', kind: 'secret', required: true, integration: 'ledger' },
    { name: 'REGION', kind: 'variable', required: false, default: 'eu' },
    { name: 'SUPPORT_EMAIL', kind: 'variable', required: true },
  ]
  const root = domainDir({ '.env.production': 'LEDGER_TOKEN=x\nAUDIT_KEY=\n' })
  const integrations: IntegrationLink[] = [
    {
      key: 'ledger',
      id: 'demo.ledger',
      providers: [{ id: 'a', name: 'Acme', file: 'src/acme.ts', line: 1 }],
    },
  ]
  const production = environmentSettings({
    root,
    environment: 'production',
    sets: { secretsFile: '.env.production', vars: ['SUPPORT_EMAIL'], bindings: [] },
    names,
    integrations,
  })
  expect(production).toEqual({
    status: 'read',
    names: {
      AUDIT_KEY: { state: 'unset' },
      LEDGER_TOKEN: { state: 'set' },
      REGION: { state: 'default' },
      SUPPORT_EMAIL: { state: 'set' },
    },
  })
  const development = environmentSettings({
    root,
    environment: 'development',
    sets: { vars: [], bindings: [] },
    names,
    integrations,
  })
  expect(development.status === 'read' && development.names).toMatchObject({
    LEDGER_TOKEN: {
      state: 'no-secrets-file',
      message: expect.stringContaining('provider Acme, Integration ledger'),
    },
    SUPPORT_EMAIL: { state: 'variable-unset' },
  })
  const staging = environmentSettings({
    root,
    environment: 'staging',
    sets: { secretsFile: '.env.staging', vars: ['LEDGER_TOKEN'], bindings: [] },
    names,
    integrations,
  })
  expect(staging.status === 'read' && staging.names.LEDGER_TOKEN?.state).toBe('secret-in-vars')
  // no value is ever part of what it says
  expect(JSON.stringify([production, development, staging])).not.toContain('=x')
  expect(
    environmentSettings({ root, environment: 'demo', sets: null, names, integrations }).status,
  ).toBe('unknown')
})
