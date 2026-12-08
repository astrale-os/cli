import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'

import { parseArguments, promote } from './promote.mjs'

const commit = 'a'.repeat(40)
const release = 'cli/v1.0.0-beta.133'
const digest = (value) => createHash('sha256').update(value).digest('hex')
function fixture(
  t,
  {
    corrupt = false,
    qualified = true,
    apiFailure = false,
    existing = false,
    retired = false,
    mutable = false,
    failedJob,
    dropWrite = false,
    hold,
  } = {},
) {
  t.mock.method(console, 'log', () => {})
  const directory = mkdtempSync(join(tmpdir(), 'cli-promotion-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const entries = {}
  for (const platform of ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64']) {
    const name = `astrale-${platform}.tar.gz`
    const bytes = Buffer.from(`immutable archive ${platform}`)
    writeFileSync(join(directory, name), bytes)
    entries[platform] = { name, sha256: digest(bytes) }
  }
  writeFileSync(
    join(directory, 'sha256sums.txt'),
    Object.values(entries)
      .map(({ name, sha256 }) => `${sha256}  ${name}\n`)
      .join(''),
  )
  writeFileSync(
    join(directory, 'manifest.json'),
    JSON.stringify({
      ...(retired ? { schemaVersion: 2, cloudflaredVersion: '2026.8.2' } : {}),
      version: '1.0.0-beta.133',
      binaryVersion: '1.0.0-beta.133',
      channel: 'beta',
      repo: 'astrale-os/cli',
      assets: entries,
    }),
  )
  const assets = readdirSync(directory).map((name) => ({
    name,
    size: statSync(join(directory, name)).size,
    digest: `sha256:${digest(readFileSync(join(directory, name)))}`,
  }))
  if (corrupt) writeFileSync(join(directory, 'astrale-linux-x64.tar.gz'), 'tampered')
  const writes = []
  const encode = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`).toString('base64')
  // The channel branch: `latest/manifest.json` and, while latest is held, `latest/hold.json`.
  const files = new Map()
  if (existing)
    files.set('latest/manifest.json', {
      sha: 'blob-1',
      content: encode({ version: '1.0.0-beta.134', commit: 'b'.repeat(40) }),
    })
  if (hold) files.set('latest/hold.json', { sha: 'blob-2', content: encode(hold) })
  const json = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' })
  const missing = () => ({ status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' })
  const gh = (args, input) => {
    if (args[0] === 'api') {
      const path = args[1]
      if (path === '--method') {
        writes.push(args)
        const body = JSON.parse(input)
        const name = args[3].split('/contents/')[1]
        assert.ok(['latest/manifest.json', 'latest/hold.json'].includes(name), name)
        assert.ok(args[2] === 'PUT' || (args[2] === 'DELETE' && name === 'latest/hold.json'))
        assert.equal(body.branch, 'release-channels')
        assert.equal(body.sha, files.get(name)?.sha)
        if (dropWrite) return json({})
        if (args[2] === 'DELETE') files.delete(name)
        else files.set(name, { sha: `blob-${writes.length + 2}`, content: body.content })
        return json({})
      }
      if (path.endsWith(`/releases/tags/${release}`))
        return json({
          tag_name: release,
          draft: false,
          prerelease: true,
          immutable: !mutable,
          assets,
        })
      if (path.endsWith(`/git/ref/tags/${release}`))
        return json({ object: { type: 'commit', sha: commit } })
      if (path.includes('/actions/runs?'))
        return json({
          // GitHub's status-filtered run search can omit a completed, successful run.
          workflow_runs: /[?&]status=/u.test(path)
            ? []
            : [
                {
                  id: 1,
                  path: '.github/workflows/release.yml',
                  head_sha: commit,
                  conclusion: failedJob ? 'failure' : 'success',
                  html_url: 'https://github.com/astrale-os/cli/actions/runs/1',
                },
              ],
        })
      if (path.includes('/actions/runs/1/jobs?'))
        return json({
          jobs: [
            'binary / test',
            'binary / build (ubuntu-latest, linux, x64, bun-linux-x64)',
            'binary / publish',
            'binary / latest-lag',
          ].map((name) => ({
            name,
            conclusion: name === failedJob ? 'failure' : 'success',
            steps:
              name === 'binary / publish'
                ? [
                    {
                      name: 'Qualify the published version binary',
                      conclusion: qualified ? 'success' : 'skipped',
                    },
                  ]
                : [],
          })),
        })
      if (path.endsWith('/git/ref/heads/release-channels')) return json({ object: { sha: 'tip' } })
      const content = /\/contents\/(latest\/(?:manifest|hold)\.json)\?ref=release-channels$/u.exec(
        path,
      )
      if (content) {
        if (apiFailure) return { status: 1, stdout: '', stderr: 'HTTP 403' }
        const file = files.get(content[1])
        return file ? json(file) : missing()
      }
    }
    if (args[0] === 'release') {
      if (args[1] === 'download') {
        const target = args[args.indexOf('--dir') + 1]
        for (const name of readdirSync(directory))
          copyFileSync(join(directory, name), join(target, name))
        return json({})
      }
    }
    throw new Error(`Unexpected gh operation: ${args.join(' ')}`)
  }
  const read = (name) => {
    const file = files.get(name)
    return file && JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'))
  }
  return {
    gh,
    writes,
    latest: () => read('latest/manifest.json'),
    hold: () => read('latest/hold.json'),
  }
}

test('preview qualifies reusable workflow jobs and exact downloads without writes', async (t) => {
  const state = fixture(t)
  const report = await promote(release, { gh: state.gh })
  assert.equal(report.mode, 'dry-run')
  assert.equal(report.commit, commit)
  assert.equal(state.writes.length, 0)
})

test('a release run failed only by a lagging latest still qualifies its release', async (t) => {
  const state = fixture(t, { failedJob: 'binary / latest-lag' })
  const report = await promote(release, { gh: state.gh, apply: true })
  assert.equal(report.qualification, 'https://github.com/astrale-os/cli/actions/runs/1')
  assert.equal(state.latest().version, '1.0.0-beta.133')
})

test('a promotion latest does not retain fails after its write', async (t) => {
  const state = fixture(t, { dropWrite: true })
  await assert.rejects(
    promote(release, { gh: state.gh, apply: true }),
    /channel latest did not retain the published pointer/,
  )
  assert.equal(state.writes.length, 1)
})

test('promotion only points latest at the immutable release, and reruns without writes', async (t) => {
  const state = fixture(t)
  await promote(release, { gh: state.gh, apply: true })
  assert.equal(state.writes.length, 1)
  assert.deepEqual(
    { ...state.latest(), assets: undefined },
    {
      version: '1.0.0-beta.133',
      binaryVersion: '1.0.0-beta.133',
      channel: 'latest',
      repo: 'astrale-os/cli',
      assets: undefined,
      commit,
    },
  )
  await promote(release, { gh: state.gh, apply: true })
  assert.equal(state.writes.length, 1)
})

for (const [name, options, error] of [
  ['retired two-binary release', { retired: true }, /schemaVersion is invalid/],
  ['corrupt archive', { corrupt: true }, /differs from immutable/],
  ['skipped qualification', { qualified: false }, /No successful/],
  ['release run with a failed build', { failedJob: 'binary / test' }, /No successful/],
  ['mutable release', { mutable: true }, /must be immutable/],
  ['GitHub API failure', { apiFailure: true }, /403/],
]) {
  test(`rejects ${name} before any mutation`, async (t) => {
    const state = fixture(t, options)
    await assert.rejects(promote(release, { gh: state.gh, apply: true }), error)
    assert.equal(state.writes.length, 0)
  })
}

test('rejects moving refs and malformed version inputs', async () => {
  for (const tag of ['main', 'beta', 'latest', 'cli/v1.0.0-beta.01', 'cli/v1.0.0; echo nope']) {
    await assert.rejects(promote(tag), /exact CLI release tag/)
  }
})

test('workflow separates unprivileged preview from protected, serialized publication', () => {
  const workflow = parse(readFileSync('.github/workflows/promote.yml', 'utf8'))
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch'])
  assert.equal(workflow.on.workflow_dispatch.inputs.apply.default, false)
  assert.equal(workflow.permissions.contents, 'read')
  assert.equal(workflow.jobs.preview.if, "github.ref == 'refs/heads/main'")
  assert.equal(workflow.jobs.preview.environment, undefined)
  assert.equal(workflow.jobs.promote.needs, 'preview')
  assert.equal(workflow.jobs.promote.if, 'inputs.apply')
  assert.equal(workflow.jobs.promote.environment, 'cli-release')
  assert.equal(workflow.jobs.promote.concurrency.group, 'cli-release-channel-publication')
  // Every promotion states its hold, so an empty one ends any hold.
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.hold, {
    description: workflow.on.workflow_dispatch.inputs.hold.description,
    type: 'string',
    default: '',
  })
  for (const [job, run] of [
    ['preview', 'node scripts/promote.mjs "$RELEASE" --hold "$HOLD"'],
    ['promote', 'node scripts/promote.mjs "$RELEASE" --apply --hold "$HOLD"'],
  ]) {
    const step = workflow.jobs[job].steps.at(-1)
    assert.equal(step.env.HOLD, '${{ inputs.hold }}')
    assert.equal(step.run, run)
  }
})

const at = (iso) => () => Date.parse(iso)

test('a promotion holds latest on purpose, and the next one without a hold ends it', async (t) => {
  const state = fixture(t)
  await promote(release, { gh: state.gh, apply: true })
  assert.equal(state.hold(), undefined)
  // Holding the release latest already names writes only the hold.
  const reason = 'Studio v2 soaks on beta'
  const report = await promote(release, {
    gh: state.gh,
    apply: true,
    hold: ` ${reason} `,
    now: at('2026-12-08T10:00:00Z'),
  })
  assert.deepEqual(report.hold, { reason, since: '2026-12-08T10:00:00.000Z' })
  assert.deepEqual(state.hold(), {
    version: '1.0.0-beta.133',
    commit,
    reason,
    since: '2026-12-08T10:00:00.000Z',
  })
  assert.equal(state.writes.length, 2)
  // The same hold again keeps its start and writes nothing; a new reason restarts it.
  await promote(release, {
    gh: state.gh,
    apply: true,
    hold: reason,
    now: at('2026-12-09T10:00:00Z'),
  })
  assert.equal(state.writes.length, 2)
  await promote(release, {
    gh: state.gh,
    apply: true,
    hold: 'v2 needs a migration guide',
    now: at('2026-12-09T10:00:00Z'),
  })
  assert.equal(state.hold().since, '2026-12-09T10:00:00.000Z')
  const preview = await promote(release, { gh: state.gh })
  assert.deepEqual(preview.previousHold, {
    version: '1.0.0-beta.133',
    reason: 'v2 needs a migration guide',
    since: '2026-12-09T10:00:00.000Z',
  })
  assert.equal(preview.hold, null)
  assert.equal(state.writes.length, 3)
  await promote(release, { gh: state.gh, apply: true, hold: '' })
  assert.equal(state.hold(), undefined)
  assert.equal(state.writes.at(-1)[2], 'DELETE')
  assert.equal(state.latest().version, '1.0.0-beta.133')
})

test('a hold follows the pointer: a promotion that moves latest restarts or ends it', async (t) => {
  const old = {
    version: '1.0.0-beta.134',
    commit: 'b'.repeat(40),
    reason: 'soak',
    since: '2026-11-01T00:00:00.000Z',
  }
  const kept = fixture(t, { existing: true, hold: old })
  await promote(release, {
    gh: kept.gh,
    apply: true,
    hold: 'soak',
    now: at('2026-12-08T10:00:00Z'),
  })
  assert.deepEqual(kept.hold(), {
    version: '1.0.0-beta.133',
    commit,
    reason: 'soak',
    since: '2026-12-08T10:00:00.000Z',
  })
  const ended = fixture(t, { existing: true, hold: old })
  await promote(release, { gh: ended.gh, apply: true })
  assert.equal(ended.hold(), undefined)
  assert.deepEqual(
    ended.writes.map((args) => args[2]),
    ['PUT', 'DELETE'],
  )
})

test('a hold reason is one line of at most 200 characters, checked before any request', async () => {
  const gh = (args) => assert.fail(`unexpected gh ${args.join(' ')}`)
  for (const hold of ['two\nlines', 'tab\tseparated', 'x'.repeat(201)]) {
    await assert.rejects(promote(release, { gh, hold }), /one line of at most 200 characters/)
  }
})

test('arguments are a release, then --apply and --hold <reason> at most once each', () => {
  assert.deepEqual(parseArguments([release]), { release, apply: false, hold: undefined })
  assert.deepEqual(parseArguments([release, '--hold', '', '--apply']), {
    release,
    apply: true,
    hold: '',
  })
  for (const argv of [
    [],
    [release, '--hold'],
    [release, '--apply', '--apply'],
    [release, '--hold', 'a', '--hold', 'b'],
    [release, '--force'],
  ]) {
    assert.equal(parseArguments(argv), undefined, argv.join(' '))
  }
})

test('explicit rollback can move latest back to a previously qualified release', async (t) => {
  const state = fixture(t, { existing: true })
  const report = await promote(release, { gh: state.gh, apply: true })
  assert.equal(report.previous, '1.0.0-beta.134')
  assert.equal(state.latest().version, '1.0.0-beta.133')
  assert.equal(state.latest().commit, commit)
})
