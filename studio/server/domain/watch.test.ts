import { expect, test } from 'bun:test'
import { join } from 'node:path'

import type { DomainHandle } from './registry'

import { domainWatchChannels } from './watch'

const handle: DomainHandle = {
  id: 'current',
  root: '/workspace/current',
  configFile: '/workspace/current/astrale.config.ts',
  domainFile: '/workspace/current/domain.ts',
  schemaDirName: 'schema',
  schemaDir: '/workspace/current/schema',
  schemaIndex: '/workspace/current/schema/index.ts',
}

test('a change routes to the Schema or the sources the bundle is read from', () => {
  for (const [path, schema, sources] of [
    ['schema/index.ts', true, false],
    ['domain.ts', true, false],
    ['functions/risk/create.ts', false, true],
    ['runtime.ts', false, true],
    // the SDK's analysis reads every one of these
    ['views/routes.ts', false, true],
    ['frontend/src/main.tsx', false, true],
    ['actions/approve.ts', false, true],
    ['vite.config.ts', false, true],
    ['tests/datasets/demo.ts', false, true],
    ['astrale.config.ts', false, true],
  ] as const)
    expect([path, domainWatchChannels(handle, join(handle.root, path))]).toEqual([
      path,
      { schema, sources },
    ])
})

test('installed packages, version control, Studio state and build output route nowhere', () => {
  for (const path of [
    'node_modules/@astrale-os/sdk/package.json',
    'frontend/node_modules/react/index.js',
    '.git/index',
    '.domain-studio/.cache/schema-bundle.json',
    '.astrale/logs/dev.log',
    'dist/index.js',
    'frontend/dist/assets/index.js',
    '../sibling/schema/index.ts',
  ])
    expect([path, domainWatchChannels(handle, join(handle.root, path))]).toEqual([
      path,
      { schema: false, sources: false },
    ])
})

test('a Domain definition selected from outside the root still routes to the Schema', () => {
  const outside = { ...handle, domainFile: '/workspace/shared/current.domain.ts' }
  expect(domainWatchChannels(outside, outside.domainFile)).toEqual({
    schema: true,
    sources: false,
  })
})
