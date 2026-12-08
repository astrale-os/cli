import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { compareVersions, LAG_LIMIT_HOURS, latestLag, main } from './latest-lag.mjs'

const repository = 'astrale-os/cli'
const HOUR = 3_600_000
const now = Date.parse('2026-12-08T01:30:00Z')
const preview = (version) =>
  `gh workflow run promote.yml --repo astrale-os/cli --ref main -f release=cli/v${version}`

/** A GitHub holding `latest` (a version, or none) and `releases`, newest first, `size` per page. */
function github({ latest, releases, size = 100 }) {
  const requests = []
  const json = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' })
  const gh = (args) => {
    const [command, path] = args
    requests.push(path)
    assert.equal(command, 'api')
    assert.ok(args.includes('--jq'), `gh api reads only what it uses: ${args.join(' ')}`)
    if (path === `repos/${repository}/contents/latest/manifest.json?ref=release-channels`) {
      if (latest === undefined) return { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' }
      const pointer = { version: latest, channel: 'latest', commit: 'a'.repeat(40) }
      return json({ sha: 'blob', content: Buffer.from(JSON.stringify(pointer)).toString('base64') })
    }
    const page = /^repos\/astrale-os\/cli\/releases\?per_page=100&page=(\d+)$/u.exec(path)
    if (page) {
      assert.deepEqual(args.slice(2), ['--jq', '[.[] | {tag_name, draft, published_at}]'])
      const start = (Number(page[1]) - 1) * size
      return json(releases.slice(start, start + size))
    }
    throw new Error(`Unexpected gh operation: ${args.join(' ')}`)
  }
  return { gh, requests }
}

const published = (version, publishedAt, extra = {}) => ({
  tag_name: `cli/v${version}`,
  draft: false,
  published_at: publishedAt,
  ...extra,
})

/** The releases after beta.180, as they stood when beta.187 was published. */
const stuck = [
  published('1.0.0-beta.187', '2026-12-08T01:18:19Z'),
  published('1.0.0-beta.186', '2026-12-06T23:24:18Z'),
  published('1.0.0-beta.185', '2026-11-28T22:13:21Z'),
  published('1.0.0-beta.184', '2026-11-28T21:55:51Z'),
  { tag_name: 'cli/v1.0.0-beta.183', draft: true, published_at: null },
  published('1.0.0-beta.182', '2026-11-28T19:34:54Z'),
  published('1.0.0-beta.181', '2026-11-27T00:11:04Z'),
  published('1.0.0-beta.180', '2026-11-25T23:04:59Z'),
  { tag_name: 'beta', draft: false, published_at: '2026-11-02T18:00:00Z' },
  published('1.0.0-beta.179', '2026-11-24T23:57:17Z'),
]

function run(t, state, version) {
  const directory = mkdtempSync(join(tmpdir(), 'latest-lag-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const summary = join(directory, 'summary.md')
  const logs = []
  const env = { GITHUB_REPOSITORY: repository, GITHUB_STEP_SUMMARY: summary }
  const code = main([version], { env, gh: state.gh, now, log: (line) => logs.push(line) })
  let written = ''
  try {
    written = readFileSync(summary, 'utf8')
  } catch {}
  return { code, logs, summary: written }
}

test('a latest left behind past the limit fails with both versions and the exact promotion', (t) => {
  const result = run(t, github({ latest: '1.0.0-beta.180', releases: stuck }), '1.0.0-beta.187')
  assert.equal(result.code, 1)
  assert.deepEqual(result.logs, [
    '::error title=latest is behind::latest is 1.0.0-beta.180, 6 releases behind 1.0.0-beta.187; ' +
      `1.0.0-beta.181 has waited 265 h for promotion (limit ${LAG_LIMIT_HOURS} h). ` +
      `Preview: ${preview('1.0.0-beta.187')} Apply: ${preview('1.0.0-beta.187')} -f apply=true`,
  ])
  assert.match(result.summary, /^## latest channel\n/u)
  assert.ok(result.summary.includes(`${preview('1.0.0-beta.187')} -f apply=true\n`))
})

test('a lag within the limit posts the promotion as a notice and passes', (t) => {
  const result = run(t, github({ latest: '1.0.0-beta.186', releases: stuck }), '1.0.0-beta.187')
  assert.equal(result.code, 0)
  assert.deepEqual(result.logs, [
    '::notice title=latest is behind::latest is 1.0.0-beta.186, 1 release behind 1.0.0-beta.187; ' +
      `1.0.0-beta.187 has waited 0 h for promotion (limit ${LAG_LIMIT_HOURS} h). ` +
      `Preview: ${preview('1.0.0-beta.187')} Apply: ${preview('1.0.0-beta.187')} -f apply=true`,
  ])
})

test('the limit runs from the oldest release latest lacks, whatever came after it', () => {
  const at = (hours) => new Date(now - hours * HOUR).toISOString()
  for (const [waited, overdue] of [
    [LAG_LIMIT_HOURS - 1, false],
    [LAG_LIMIT_HOURS, true],
  ]) {
    const releases = [
      published('1.0.0-beta.12', at(0)),
      published('1.0.0-beta.11', at(1)),
      published('1.0.0-beta.10', at(waited)),
      published('1.0.0-beta.9', at(LAG_LIMIT_HOURS * 3)),
    ]
    const { gh } = github({ latest: '1.0.0-beta.9', releases })
    assert.deepEqual(latestLag({ repository, release: '1.0.0-beta.12', now, gh }), {
      behind: true,
      overdue,
      latest: '1.0.0-beta.9',
      release: '1.0.0-beta.12',
      waiting: 3,
      oldest: '1.0.0-beta.10',
      hours: waited,
    })
  }
})

test('a current latest, or one ahead of a recovered release, passes without listing releases', (t) => {
  for (const version of ['1.0.0-beta.187', '1.0.0-beta.185']) {
    const state = github({ latest: '1.0.0-beta.187', releases: stuck })
    const result = run(t, state, version)
    assert.equal(result.code, 0)
    assert.deepEqual(result.logs, [`latest is 1.0.0-beta.187, not behind ${version}`])
    assert.equal(result.summary, '')
    assert.ok(state.requests.every((path) => !path.includes('/releases?')))
  }
})

test('a latest naming no release fails at once', (t) => {
  const result = run(t, github({ latest: undefined, releases: stuck }), '1.0.0-beta.187')
  assert.equal(result.code, 1)
  assert.match(
    result.logs[0],
    /^::error title=latest is behind::latest names no release, so installation fails; 1\.0\.0-beta\.187 is qualified\. Preview: /u,
  )
})

test('releases are read page by page until the one latest names', () => {
  const state = github({ latest: '1.0.0-beta.180', releases: stuck, size: 3 })
  const lag = latestLag({ repository, release: '1.0.0-beta.187', now, gh: state.gh })
  assert.equal(lag.waiting, 6)
  assert.equal(lag.oldest, '1.0.0-beta.181')
  assert.deepEqual(
    state.requests.filter((path) => path.includes('/releases?')),
    [1, 2, 3].map((page) => `repos/${repository}/releases?per_page=100&page=${page}`),
  )
})

test('versions compare by release precedence, not as text', () => {
  const ordered = [
    '0.9.9',
    '1.0.0-alpha.3',
    '1.0.0-beta',
    '1.0.0-beta.9',
    '1.0.0-beta.10',
    '1.0.0-rc.1',
    '1.0.0',
    '1.0.1-beta.1',
    '1.10.0',
  ]
  for (const [index, version] of ordered.entries()) {
    for (const later of ordered.slice(index + 1)) {
      assert.ok(compareVersions(version, later) < 0, `${version} < ${later}`)
      assert.ok(compareVersions(later, version) > 0, `${later} > ${version}`)
    }
    assert.equal(compareVersions(version, version), 0)
  }
  assert.throws(() => compareVersions('1.0.0-beta.01', '1.0.0'), /unsupported CLI release version/)
})

test('the check needs the repository and exactly one version', () => {
  const { gh } = github({ latest: '1.0.0-beta.180', releases: stuck })
  for (const argv of [[], ['1.0.0-beta.187', 'extra']]) {
    assert.throws(() => main(argv, { env: { GITHUB_REPOSITORY: repository }, gh }), /usage:/u)
  }
  assert.throws(() => main(['1.0.0-beta.187'], { env: {}, gh }), /usage:/u)
})
