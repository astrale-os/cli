import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { GH_OUTPUT_LIMIT, ghJson, ghRunner } from './gh.mjs'
import {
  CHANNEL_BRANCH,
  publishChannelPointer,
  readChannelPointer,
} from './publish-channel-pointer.mjs'

const repository = 'astrale-os/cli'
const [first, second, unrelated] = ['a', 'b', 'c'].map((digit) => digit.repeat(40))
const manifest = (version) => ({
  version,
  binaryVersion: version,
  channel: 'beta',
  repo: repository,
  assets: {},
})

/**
 * An in-memory GitHub with one channel branch; `second` descends from `first`. Each write makes a
 * channel commit. `lag` is how many reads of the branch after a write still see the commit before
 * it; `unseen` is how many reads of a new commit answer 404 before it is readable; `drop` accepts
 * writes without applying them.
 */
function github({ branch = true } = {}) {
  const options = { lag: 0, unseen: 0, drop: false }
  const commits = new Map()
  const unseen = new Map()
  const writes = []
  let head
  let previous
  let lagging = 0
  const record = (files) => {
    const sha = (commits.size + 1).toString(16).padStart(40, 'f')
    commits.set(sha, files)
    unseen.set(sha, options.unseen)
    return sha
  }
  const advance = (files) => {
    previous = head
    lagging = options.lag
    head = record(files)
    return head
  }
  if (branch) head = record(new Map())
  const ok = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' })
  const notFound = { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' }
  const gh = (args, input) => {
    assert.ok(args.includes('--jq'), `gh api reads only what it uses: ${args.join(' ')}`)
    const method = args[1] === '--method' ? args[2] : 'GET'
    const path = args[method === 'GET' ? 1 : 3]
    const body = input === undefined ? undefined : JSON.parse(input)
    if (method !== 'GET') writes.push({ method, path, body })
    if (path === `repos/${repository}/git/ref/heads/${CHANNEL_BRANCH}`) {
      return head ? ok({ object: { sha: head } }) : notFound
    }
    const content = /contents\/(.+)\?ref=([^&]+)$/u.exec(path)
    if (method === 'GET' && content) {
      const [, name, ref] = content
      let at = ref
      if (ref === CHANNEL_BRANCH) {
        at = head
        if (lagging > 0) {
          lagging -= 1
          at = previous
        }
      } else if (unseen.get(ref) > 0) {
        unseen.set(ref, unseen.get(ref) - 1)
        return notFound
      }
      const file = commits.get(at)?.get(name)
      return file ? ok({ sha: file.sha, content: file.content }) : notFound
    }
    if (method === 'PUT') {
      const name = path.split('/contents/')[1]
      assert.equal(body.branch, CHANNEL_BRANCH)
      assert.equal(body.sha, commits.get(head).get(name)?.sha)
      // Accepted but not applied: the branch stays where it was.
      if (options.drop) return ok({ commit: { sha: head } })
      const files = new Map(commits.get(head))
      files.set(name, { sha: `blob-${writes.length}`, content: body.content })
      return ok({ content: { sha: `blob-${writes.length}` }, commit: { sha: advance(files) } })
    }
    if (method === 'POST' && path.endsWith('/git/trees')) {
      const files = new Map(
        body.tree.map((entry) => [
          entry.path,
          { sha: 'blob-0', content: Buffer.from(entry.content).toString('base64') },
        ]),
      )
      return ok({ sha: record(files) })
    }
    if (method === 'POST' && path.endsWith('/git/commits')) {
      assert.deepEqual(body.parents, [])
      return ok({ sha: body.tree })
    }
    if (method === 'POST' && path.endsWith('/git/refs')) {
      previous = head
      lagging = options.lag
      head = body.sha
      return ok({})
    }
    const compare = /compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/u.exec(path)
    if (compare) {
      const [, base, target] = compare
      if (base === target) return ok({ status: 'identical' })
      return ok({ status: base === first && target === second ? 'ahead' : 'diverged' })
    }
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  return { gh, writes, options }
}

const publish = (gh, version, commit, extra = {}) =>
  publishChannelPointer({
    repository,
    channel: 'beta',
    manifest: manifest(version),
    commit,
    gh,
    ...extra,
  })

test('the first publication creates an orphan branch holding only the channel pointer', () => {
  const state = github({ branch: false })
  publish(state.gh, '1.0.0-beta.156', first)
  assert.deepEqual(
    state.writes.map(({ method, path }) => `${method} ${path.split('/').slice(3).join('/')}`),
    ['POST git/trees', 'POST git/commits', 'POST git/refs'],
  )
  assert.deepEqual(readChannelPointer({ repository, channel: 'beta', gh: state.gh }).pointer, {
    ...manifest('1.0.0-beta.156'),
    commit: first,
  })
})

test('a channel advances to a descendant and a rerun writes nothing', () => {
  const state = github()
  publish(state.gh, '1.0.0-beta.156', first)
  publish(state.gh, '1.0.0-beta.157', second)
  const writes = state.writes.length
  publish(state.gh, '1.0.0-beta.157', second)
  assert.equal(state.writes.length, writes)
  assert.equal(
    readChannelPointer({ repository, channel: 'beta', gh: state.gh }).pointer.version,
    '1.0.0-beta.157',
  )
})

test('an automatic publication never moves a channel back or sideways', () => {
  const state = github()
  publish(state.gh, '1.0.0-beta.157', second)
  for (const commit of [first, unrelated]) {
    assert.throws(() => publish(state.gh, '1.0.0-beta.156', commit), /non-successor/u)
  }
  publish(state.gh, '1.0.0-beta.156', first, { allowBackward: true })
  assert.equal(
    readChannelPointer({ repository, channel: 'beta', gh: state.gh }).pointer.commit,
    first,
  )
})

test('channel names and commits are validated before any request', () => {
  const state = github()
  for (const channel of ['', 'Beta', '../main', 'beta/x']) {
    assert.throws(
      () =>
        publishChannelPointer({
          repository,
          channel,
          manifest: manifest('1.0.0'),
          commit: first,
          gh: state.gh,
        }),
      /invalid release channel/u,
    )
  }
  assert.throws(() => publish(state.gh, '1.0.0', 'main'), /invalid release commit/u)
  assert.equal(state.writes.length, 0)
})

test('a write is verified at the commit it made, while reads of the branch still lag', () => {
  const state = github()
  publish(state.gh, '1.0.0-beta.156', first)
  // As for beta.188: the first read of the branch after the write still shows the one before.
  state.options.lag = 1
  const waits = []
  publish(state.gh, '1.0.0-beta.157', second, { wait: (ms) => waits.push(ms) })
  assert.deepEqual(waits, [])
  const read = () => readChannelPointer({ repository, channel: 'beta', gh: state.gh }).pointer
  assert.equal(read().version, '1.0.0-beta.156')
  assert.equal(read().version, '1.0.0-beta.157')
})

test('the read-back waits briefly for a new commit to become readable', () => {
  for (const branch of [true, false]) {
    const state = github({ branch })
    state.options.unseen = 2
    const waits = []
    publish(state.gh, '1.0.0-beta.156', first, { wait: (ms) => waits.push(ms) })
    assert.deepEqual(waits, [1_000, 2_000])
  }
})

test('a write the channel does not retain fails, and so does a commit that never becomes readable', () => {
  const dropped = github()
  publish(dropped.gh, '1.0.0-beta.156', first)
  dropped.options.drop = true
  assert.throws(
    () => publish(dropped.gh, '1.0.0-beta.157', second, { wait: () => {} }),
    /channel beta did not retain the published pointer: [0-9a-f]{40} holds 1\.0\.0-beta\.156/u,
  )
  const unreadable = github()
  unreadable.options.unseen = 99
  const waits = []
  assert.throws(
    () => publish(unreadable.gh, '1.0.0-beta.156', first, { wait: (ms) => waits.push(ms) }),
    /channel beta did not retain the published pointer: [0-9a-f]{40} was not readable after 15 s/u,
  )
  assert.deepEqual(waits, [1_000, 2_000, 4_000, 8_000])
})

/**
 * `gh` as a child process, so its output passes through the same buffer as in CI. It answers as
 * GitHub did for beta.189: beta holds `first`, and the whole comparison with `second` is larger than
 * gh output may be, as Studio v2 made it.
 */
function ghProcess(t) {
  const directory = mkdtempSync(join(tmpdir(), 'channel-gh-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const held = Buffer.from(
    JSON.stringify({ ...manifest('1.0.0-beta.188'), commit: first }, null, 2),
  ).toString('base64')
  const script = join(directory, 'gh.mjs')
  writeFileSync(
    script,
    `import { readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const written = new URL('./written', import.meta.url)
const print = (value) => process.stdout.write(JSON.stringify(value) + '\\n')
const method = args[1] === '--method' ? args[2] : 'GET'
const path = args[method === 'GET' ? 1 : 3]
if (path.endsWith('/git/ref/heads/${CHANNEL_BRANCH}')) print({ sha: '${'d'.repeat(40)}' })
else if (path.endsWith('/compare/${first}...${second}'))
  print(
    args.includes('--jq')
      ? { status: 'ahead' }
      : { status: 'ahead', files: [{ patch: 'x'.repeat(${2 * GH_OUTPUT_LIMIT}) }] },
  )
else if (method === 'PUT') {
  writeFileSync(written, JSON.parse(readFileSync(0, 'utf8')).content)
  print({ commit: { sha: '${'e'.repeat(40)}' } })
} else if (path.endsWith('?ref=${CHANNEL_BRANCH}')) print({ sha: 'blob-188', content: '${held}' })
else if (path.endsWith('?ref=${'e'.repeat(40)}'))
  print({ sha: 'blob-189', content: readFileSync(written, 'utf8') })
else {
  console.error('unexpected gh ' + args.join(' '))
  process.exit(2)
}
`,
  )
  const run = ghRunner(process.execPath)
  return (args, input) => run([script, ...args], input)
}

test('a channel moves to a release whose whole comparison outgrows gh output', (t) => {
  const gh = ghProcess(t)
  // The request beta.189 made: its output overflows, and the failure says so.
  assert.throws(
    () => ghJson(gh, ['api', `repos/${repository}/compare/${first}...${second}`], 'compare'),
    /^Error: compare: spawnSync \S+ ENOBUFS: output over 1048576 bytes, /u,
  )
  assert.equal(publish(gh, '1.0.0-beta.189', second).version, '1.0.0-beta.189')
  assert.deepEqual(
    readChannelPointer({ repository, channel: 'beta', ref: 'e'.repeat(40), gh }).pointer,
    {
      ...manifest('1.0.0-beta.189'),
      commit: second,
    },
  )
})
