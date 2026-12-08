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

test('a change routes to the Schema, the sources the bundle is read from, and the Datasets', () => {
  for (const [path, schema, sources, datasets] of [
    ['schema/index.ts', true, false, false],
    ['domain.ts', true, false, false],
    ['functions/risk/create.ts', false, true, false],
    ['runtime.ts', false, true, false],
    // the SDK's analysis reads every one of these
    ['views/routes.ts', false, true, false],
    ['frontend/src/main.tsx', false, true, false],
    ['actions/approve.ts', false, true, false],
    ['vite.config.ts', false, true, false],
    ['tests/datasets/demo.ts', false, true, true],
    ['astrale.config.ts', false, true, true],
  ] as const)
    expect([path, domainWatchChannels(handle, join(handle.root, path))]).toEqual([
      path,
      { schema, sources, datasets },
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
      { schema: false, sources: false, datasets: false },
    ])
})

test('a Domain definition selected from outside the root still routes to the Schema', () => {
  const outside = { ...handle, domainFile: '/workspace/shared/current.domain.ts' }
  expect(domainWatchChannels(outside, outside.domainFile)).toEqual({
    schema: true,
    sources: false,
    datasets: false,
  })
})
