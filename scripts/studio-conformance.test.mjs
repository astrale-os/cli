import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { conform } from './studio-conformance.mjs'

const cli = fileURLToPath(new URL('../bin/astrale.ts', import.meta.url))

test('the CLI from source keeps the embedding contract', async () => {
  const checks = await conform(['bun', cli], { timeoutMs: 120_000 })
  assert.deepEqual(
    checks.filter((check) => !check.ok),
    [],
  )
  assert.ok(checks.length > 80)
})

test('a command that does not speak the contract does not conform', async () => {
  const checks = await conform([process.execPath, '-e', 'console.log("{}")', '--'], {
    timeoutMs: 5_000,
  })
  assert.equal(
    checks.every((check) => check.ok),
    false,
  )
  assert.equal(checks.find((check) => check.name === 'ready comes before the timeout')?.ok, false)
})
