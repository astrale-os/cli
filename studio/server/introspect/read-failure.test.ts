import { expect, test } from 'bun:test'

import type { DependencyState } from '../../shared/contracts/dependencies'

import { classifyIslandFailure, decodeReadFailure, dependencyFailure } from './read-failure'

const ROOT = '/work/notes'
const STALE: DependencyState = {
  status: 'stale',
  installRoot: ROOT,
  lockfile: `${ROOT}/pnpm-lock.yaml`,
  command: { cwd: ROOT, argv: ['pnpm', 'install', '--frozen-lockfile'] },
  differences: [{ name: '@astrale-os/sdk', locked: '0.6.0-beta.76', installed: '0.6.0-beta.18' }],
  transitive: 3,
}

test('the reported bug: a missing export of an installed @astrale-os package is a dependency failure', () => {
  const raw = `No matching export in "${ROOT}/node_modules/.pnpm/@astrale-os+sdk@0.6.0-beta.18/node_modules/@astrale-os/sdk/dist/platform/schema/index.js" for import "domainIcon"`
  const failure = classifyIslandFailure(
    {
      message: 'Bundle failed',
      stage: 'build',
      logs: [{ message: raw, file: `${ROOT}/schema/index.ts`, line: 1, column: 9 }],
    },
    ROOT,
  )
  expect(failure).toMatchObject({
    kind: 'dependencies',
    message:
      'The installed @astrale-os/sdk does not export "domainIcon", which the Domain imports.',
  })
  // the raw text is kept, only as details
  expect(failure.details).toContain(raw)
})

test('an @astrale-os package not installed, the SDK not found, or a break inside node_modules is the dependencies’', () => {
  const read = (message: string, file?: string, stage?: 'sdk' | 'build') =>
    classifyIslandFailure(
      { message, ...(stage ? { stage } : {}), logs: [{ message, ...(file ? { file } : {}) }] },
      ROOT,
      STALE,
    )
  expect(read('Could not resolve: "@astrale-os/visual"', `${ROOT}/views/index.ts`)).toMatchObject({
    kind: 'dependencies',
    message: '@astrale-os/visual is imported but not installed.',
    dependencies: STALE,
  })
  expect(read('the Domain has no installed @astrale-os/sdk', undefined, 'sdk').kind).toBe(
    'dependencies',
  )
  expect(
    read('Could not resolve: "zod/v4"', `${ROOT}/node_modules/@astrale-os/sdk/dist/index.js`).kind,
  ).toBe('dependencies')
  // a package the Domain's own file imports and nobody installed is the Domain's to fix
  expect(read('Could not resolve: "left-pad"', `${ROOT}/schema/index.ts`)).toMatchObject({
    kind: 'source',
    file: 'schema/index.ts',
  })
})

test('a stored failure decodes to its kind, and anything else is no failure', () => {
  const stored = JSON.parse(JSON.stringify(dependencyFailure(STALE)))
  expect(decodeReadFailure(stored)).toEqual(dependencyFailure(STALE))
  expect(decodeReadFailure({ kind: 'source', message: 'x', file: 'schema/index.ts' })).toEqual({
    kind: 'source',
    message: 'x',
    file: 'schema/index.ts',
  })
  expect(decodeReadFailure({ message: 'no kind' })).toBeUndefined()
  expect(decodeReadFailure({ kind: 'compiler', message: 'x' })).toBeUndefined()
})
