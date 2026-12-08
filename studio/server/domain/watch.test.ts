import { expect, test } from 'bun:test'
import { join } from 'node:path'

import type { DomainHandle } from './registry'

import { affectsBundle, domainWatchChannels } from './watch'

const handle: DomainHandle = {
  id: 'current',
  root: '/workspace/current',
  configFile: '/workspace/current/astrale.config.ts',
  domainFile: '/workspace/current/domain.ts',
  schemaDirName: 'schema',
  schemaDir: '/workspace/current/schema',
  schemaIndex: '/workspace/current/schema/index.ts',
}

test('Domain definition, Runtime, and Function changes invalidate the schema bundle', () => {
  expect(affectsBundle(handle, join(handle.root, 'domain.ts'))).toBe(true)
  expect(affectsBundle(handle, join(handle.root, 'runtime.ts'))).toBe(true)
  expect(affectsBundle(handle, join(handle.root, 'functions', 'risk', 'create.ts'))).toBe(true)
  expect(affectsBundle(handle, join(handle.root, 'views', 'routes.ts'))).toBe(false)
})

test('native recursive events preserve schema, anatomy, and Dataset channels', () => {
  for (const [file, schema, anatomy, datasets] of [
    [join(handle.root, 'schema', 'index.ts'), true, false, false],
    [handle.domainFile, true, true, false],
    [join(handle.root, 'functions', 'create.ts'), false, true, false],
    [join(handle.root, 'tests', 'datasets', 'demo.ts'), false, false, true],
    [handle.configFile, false, true, true],
  ] as const)
    expect([file, domainWatchChannels(handle, file)]).toEqual([file, { schema, anatomy, datasets }])
})
