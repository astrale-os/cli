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
    message: 'schema/index.ts: Could not resolve: "left-pad"',
  })
})

test('a stored failure decodes to its kind, the install it offers kept, a field it no longer carries ignored', () => {
  const stored = JSON.parse(JSON.stringify(dependencyFailure(STALE)))
  expect(decodeReadFailure(stored)).toEqual(dependencyFailure(STALE))
  // only a dependencies failure offers an install; a field no longer carried is ignored
  for (const kind of ['source', 'studio'] as const) {
    const stored = { kind, message: 'x', file: 'schema/index.ts', dependencies: STALE }
    expect(decodeReadFailure(stored)).toEqual({ kind, message: 'x' })
  }
})
