import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

import { ghFailure, ghJson, ghNotFound, ghSucceeded, runGh } from './gh.mjs'

/**
 * Channels (`beta`, `latest`, ...) are movable pointers, so they cannot be GitHub releases: an
 * immutable release is sealed by any edit. Each channel is instead one manifest file on this branch,
 * naming a published `cli/v<version>` release; installers download bytes only from that release.
 */
export const CHANNEL_BRANCH = 'release-channels'

const CHANNEL = /^[a-z][a-z0-9-]*$/u
const COMMIT = /^[0-9a-f]{40}$/u

/**
 * GitHub can answer a read of the branch right after a write from a copy that has not seen the
 * write, so a write is read back at the commit it made, which no later write can change. That
 * commit can take a moment to become readable: these are the waits before each new attempt.
 */
const READ_BACK_WAITS_MS = [1_000, 2_000, 4_000, 8_000]

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export function channelPointerPath(channel) {
  if (!CHANNEL.test(channel)) throw new Error(`invalid release channel: ${channel}`)
  return `${channel}/manifest.json`
}

/**
 * The pointer a channel holds on its branch, or at the channel commit `ref`; undefined when it holds
 * none there.
 */
export function readChannelPointer({ repository, channel, ref = CHANNEL_BRANCH, gh = runGh }) {
  const path = channelPointerPath(channel)
  const result = gh([
    'api',
    `repos/${repository}/contents/${path}?ref=${ref}`,
    '--jq',
    '{sha, content}',
  ])
  if (ghNotFound(result)) return undefined
  if (!ghSucceeded(result)) {
    throw new Error(`could not read channel ${channel}: ${ghFailure(result)}`)
  }
  const file = JSON.parse(result.stdout)
  return {
    sha: file.sha,
    pointer: JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')),
  }
}

/**
 * Point `channel` at the release `manifest` describes, built from `commit`. A channel only moves to
 * a descendant of its current commit unless `allowBackward` (an explicit promotion or rollback).
 */
export function publishChannelPointer({
  repository,
  channel,
  manifest,
  commit,
  allowBackward = false,
  gh = runGh,
  wait = sleep,
}) {
  if (!repository) throw new TypeError('repository is required')
  if (!COMMIT.test(commit ?? '')) throw new TypeError(`invalid release commit: ${commit}`)
  const path = channelPointerPath(channel)
  const pointer = { ...manifest, channel, commit }
  const content = `${JSON.stringify(pointer, null, 2)}\n`
  const message = `chore: point ${channel} at ${manifest.version}`
  const api = `repos/${repository}`

  const write = (method, endpoint, fields, description, body) =>
    ghJson(
      gh,
      ['api', '--method', method, `${api}/${endpoint}`, '--input', '-', '--jq', fields],
      description,
      JSON.stringify(body),
    )

  const branch = gh(['api', `${api}/git/ref/heads/${CHANNEL_BRANCH}`, '--jq', '{sha: .object.sha}'])
  if (ghNotFound(branch)) {
    // First publication: an orphan branch holding only channel pointers.
    const tree = write('POST', 'git/trees', '{sha}', 'could not create the channel tree', {
      tree: [{ path, mode: '100644', type: 'blob', content }],
    })
    const created = write('POST', 'git/commits', '{sha}', 'could not create the channel commit', {
      message,
      tree: tree.sha,
      parents: [],
    })
    write('POST', 'git/refs', '{ref}', `could not create ${CHANNEL_BRANCH}`, {
      ref: `refs/heads/${CHANNEL_BRANCH}`,
      sha: created.sha,
    })
    return verify(created.sha)
  }
  if (!ghSucceeded(branch)) {
    throw new Error(`could not inspect ${CHANNEL_BRANCH}: ${ghFailure(branch)}`)
  }

  const current = readChannelPointer({ repository, channel, gh })
  if (current) {
    const previous = current.pointer
    if (previous.version === pointer.version && previous.commit === commit) return pointer
    if (!allowBackward) {
      if (!COMMIT.test(previous.commit ?? '')) {
        throw new Error(`channel ${channel} records no commit; refusing an automatic move`)
      }
      // Only the relation: the whole comparison carries the diff, megabytes for a large release.
      const relation = ghJson(
        gh,
        ['api', `${api}/compare/${previous.commit}...${commit}`, '--jq', '{status}'],
        `could not compare ${channel} with ${commit}`,
      ).status
      if (relation !== 'ahead' && relation !== 'identical') {
        throw new Error(
          `refusing to move ${channel} from ${previous.commit} to non-successor ${commit} (${relation})`,
        )
      }
    }
  }
  const written = write(
    'PUT',
    `contents/${path}`,
    '{commit: {sha: .commit.sha}}',
    `could not publish channel ${channel}`,
    {
      message,
      branch: CHANNEL_BRANCH,
      content: Buffer.from(content).toString('base64'),
      ...(current ? { sha: current.sha } : {}),
    },
  )
  return verify(written.commit?.sha)

  /** Read the pointer back at the channel commit the write made. */
  function verify(at) {
    const failed = (reason) =>
      new Error(`channel ${channel} did not retain the published pointer: ${reason}`)
    if (!COMMIT.test(at ?? '')) throw failed('the write named no commit')
    for (const pause of [0, ...READ_BACK_WAITS_MS]) {
      if (pause) wait(pause)
      const retained = readChannelPointer({ repository, channel, ref: at, gh })
      if (retained === undefined) continue
      if (JSON.stringify(retained.pointer) !== JSON.stringify(pointer)) {
        throw failed(`${at} holds ${retained.pointer?.version}`)
      }
      return pointer
    }
    const seconds = READ_BACK_WAITS_MS.reduce((total, ms) => total + ms, 0) / 1_000
    throw failed(`${at} was not readable after ${seconds} s`)
  }
}

async function main(argv) {
  const [channel, manifestPath] = argv
  const repository = process.env.GITHUB_REPOSITORY
  const commit = process.env.EXPECTED_COMMIT
  if (!channel || !manifestPath || argv.length !== 2 || !repository || !commit) {
    throw new TypeError(
      'usage: GITHUB_REPOSITORY=<owner/repo> EXPECTED_COMMIT=<sha> node scripts/publish-channel-pointer.mjs <channel> <manifest.json>',
    )
  }
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (manifest.channel !== channel) {
    throw new Error(`manifest channel ${manifest.channel} does not match ${channel}`)
  }
  const pointer = publishChannelPointer({ repository, channel, manifest, commit })
  console.log(`${channel} -> ${pointer.version} (${commit})`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((cause) => {
    console.error(cause instanceof Error ? cause.message : String(cause))
    process.exitCode = 1
  })
}
