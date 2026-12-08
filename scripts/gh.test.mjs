import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

import { GH_OUTPUT_LIMIT, ghFailure, ghJson, ghRunner, ghSucceeded } from './gh.mjs'

// Node itself stands in for `gh`: each call runs `node -e <script>`.
const node = ghRunner(process.execPath)
const script = (source) => (args, input) => node(['-e', source, ...args], input)

test('an oversized output fails with its real cause, never a bare "gh failed"', () => {
  const gh = script(`process.stdout.write('x'.repeat(${2 * GH_OUTPUT_LIMIT}))`)
  const result = gh([])
  assert.equal(ghSucceeded(result), false)
  assert.equal(result.error.code, 'ENOBUFS')
  assert.throws(
    () => ghJson(gh, [], 'could not compare beta with e08ed29'),
    new RegExp(
      `^Error: could not compare beta with e08ed29: spawnSync \\S+ ENOBUFS: output over ${GH_OUTPUT_LIMIT} bytes, .*no stderr$`,
      'u',
    ),
  )
})

test('a failed call names its exit code, signal and stderr', () => {
  const missing = script(`console.error('gh: Not Found (HTTP 404)'); process.exit(1)`)([])
  assert.equal(ghFailure(missing), 'exit code 1, stderr: gh: Not Found (HTTP 404)')
  const killed = script(`process.kill(process.pid, 'SIGKILL')`)([])
  assert.equal(ghFailure(killed), 'killed by SIGKILL, no stderr')
})

test('a gh that cannot start names the spawn error', () => {
  const result = ghRunner('/nonexistent/astrale-release-gh')(['api', 'user'])
  assert.equal(ghSucceeded(result), false)
  assert.match(
    ghFailure(result),
    /^spawnSync \/nonexistent\/astrale-release-gh ENOENT, no stderr$/u,
  )
})

test('a call that prints invalid JSON says so', () => {
  assert.throws(
    () => ghJson(script(`process.stdout.write('ahead')`), [], 'could not compare'),
    /^Error: could not compare: gh printed invalid JSON$/u,
  )
})

test('release tooling runs gh only through gh.mjs', () => {
  const direct = readdirSync('scripts')
    .filter((name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs') && name !== 'gh.mjs')
    .filter((name) =>
      /\b(?:spawn|exec|execFile)(?:Sync)?\(\s*['"]gh['"]/u.test(
        readFileSync(`scripts/${name}`, 'utf8'),
      ),
    )
  assert.deepEqual(direct, [])
})
