import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

/**
 * Channels (`beta`, `latest`, ...) are movable pointers, so they cannot be GitHub releases: an
 * immutable release is sealed by any edit. Each channel is instead one manifest file on this branch,
 * naming a published `cli/v<version>` release; installers download bytes only from that release.
 */
export const CHANNEL_BRANCH = 'release-channels'

const CHANNEL = /^[a-z][a-z0-9-]*$/u
const COMMIT = /^[0-9a-f]{40}$/u

function runGh(args, input) {
  const result = spawnSync('gh', args, { encoding: 'utf8', input })
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

const missing = (result) => result.status !== 0 && result.stderr.includes('(HTTP 404)')

function call(gh, args, description, input) {
  const result = gh(args, input)
  if (result.status !== 0) {
    throw new Error(`${description}: ${result.stderr.trim() || 'gh failed'}`)
  }
  return result.stdout.trim() === '' ? {} : JSON.parse(result.stdout)
}

export function channelPointerPath(channel) {
  if (!CHANNEL.test(channel)) throw new Error(`invalid release channel: ${channel}`)
  return `${channel}/manifest.json`
}

/** The pointer a channel currently holds, or undefined when the channel was never published. */
export function readChannelPointer({ repository, channel, gh = runGh }) {
  const path = channelPointerPath(channel)
  const result = gh(['api', `repos/${repository}/contents/${path}?ref=${CHANNEL_BRANCH}`])
  if (missing(result)) return undefined
  if (result.status !== 0) {
    throw new Error(`could not read channel ${channel}: ${result.stderr.trim() || 'gh failed'}`)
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
}) {
  if (!repository) throw new TypeError('repository is required')
  if (!COMMIT.test(commit ?? '')) throw new TypeError(`invalid release commit: ${commit}`)
  const path = channelPointerPath(channel)
  const pointer = { ...manifest, channel, commit }
  const content = `${JSON.stringify(pointer, null, 2)}\n`
  const message = `chore: point ${channel} at ${manifest.version}`
  const api = `repos/${repository}`

  const branch = gh(['api', `${api}/git/ref/heads/${CHANNEL_BRANCH}`])
  if (missing(branch)) {
    // First publication: an orphan branch holding only channel pointers.
    const tree = call(
      gh,
      ['api', '--method', 'POST', `${api}/git/trees`, '--input', '-'],
      'could not create the channel tree',
      JSON.stringify({ tree: [{ path, mode: '100644', type: 'blob', content }] }),
    )
    const created = call(
      gh,
      ['api', '--method', 'POST', `${api}/git/commits`, '--input', '-'],
      'could not create the channel commit',
      JSON.stringify({ message, tree: tree.sha, parents: [] }),
    )
    call(
      gh,
      ['api', '--method', 'POST', `${api}/git/refs`, '--input', '-'],
      `could not create ${CHANNEL_BRANCH}`,
      JSON.stringify({ ref: `refs/heads/${CHANNEL_BRANCH}`, sha: created.sha }),
    )
    return verify()
  }
  if (branch.status !== 0) {
    throw new Error(`could not inspect ${CHANNEL_BRANCH}: ${branch.stderr.trim() || 'gh failed'}`)
  }

  const current = readChannelPointer({ repository, channel, gh })
  if (current) {
    const previous = current.pointer
    if (previous.version === pointer.version && previous.commit === commit) return pointer
    if (!allowBackward) {
      if (!COMMIT.test(previous.commit ?? '')) {
        throw new Error(`channel ${channel} records no commit; refusing an automatic move`)
      }
      const relation = call(
        gh,
        ['api', `${api}/compare/${previous.commit}...${commit}`],
        `could not compare ${channel} with ${commit}`,
      ).status
      if (relation !== 'ahead' && relation !== 'identical') {
        throw new Error(
          `refusing to move ${channel} from ${previous.commit} to non-successor ${commit} (${relation})`,
        )
      }
    }
  }
  call(
    gh,
    ['api', '--method', 'PUT', `${api}/contents/${path}`, '--input', '-'],
    `could not publish channel ${channel}`,
    JSON.stringify({
      message,
      branch: CHANNEL_BRANCH,
      content: Buffer.from(content).toString('base64'),
      ...(current ? { sha: current.sha } : {}),
    }),
  )
  return verify()

  function verify() {
    const retained = readChannelPointer({ repository, channel, gh })?.pointer
    if (JSON.stringify(retained) !== JSON.stringify(pointer)) {
      throw new Error(`channel ${channel} did not retain the published pointer`)
    }
    return pointer
  }
}

/**
 * Point each of `channels` at the release `manifest` describes, then read every channel back.
 * Each channel is attempted even when another refuses to move. Returns what each channel names
 * afterwards; `reason` is set on every channel that does not name exactly this release.
 */
export function publishChannels({ repository, channels, manifest, commit, gh = runGh }) {
  const refusals = new Map()
  for (const channel of channels) {
    try {
      publishChannelPointer({ repository, channel, manifest: { ...manifest, channel }, commit, gh })
    } catch (cause) {
      refusals.set(channel, cause instanceof Error ? cause.message : String(cause))
    }
  }
  // Verified independently of each write: a channel that names another release is a failure,
  // whatever the write reported.
  return channels.map((channel) => {
    let held
    try {
      held = readChannelPointer({ repository, channel, gh })?.pointer
    } catch (cause) {
      return { channel, reason: cause instanceof Error ? cause.message : String(cause) }
    }
    const named = held === undefined ? 'nothing' : `${held.version} (${held.commit})`
    if (held?.version === manifest.version && held.commit === commit && held.channel === channel) {
      return { channel, version: held.version, commit }
    }
    return {
      channel,
      ...(held === undefined ? {} : { version: held.version, commit: held.commit }),
      reason: `${channel} names ${named}, not ${manifest.version} (${commit})${
        refusals.has(channel) ? `: ${refusals.get(channel)}` : ''
      }`,
    }
  })
}

/** Publish and verify the channels of one release; resolves to the process exit code. */
export async function main(
  argv,
  { env = process.env, gh = runGh, log = console.log, error = console.error } = {},
) {
  const [manifestPath, ...channels] = argv
  const repository = env.GITHUB_REPOSITORY
  const commit = env.EXPECTED_COMMIT
  if (!manifestPath || channels.length === 0 || !repository || !commit) {
    throw new TypeError(
      'usage: GITHUB_REPOSITORY=<owner/repo> EXPECTED_COMMIT=<sha> node scripts/publish-channel-pointer.mjs <manifest.json> <channel>...',
    )
  }
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (!channels.includes(manifest.channel)) {
    throw new Error(`manifest channel ${manifest.channel} is not among ${channels.join(', ')}`)
  }
  const published = publishChannels({ repository, channels, manifest, commit, gh })
  for (const { channel, version, reason } of published) {
    if (reason === undefined) log(`${channel} -> ${version} (${commit})`)
    // A channel left behind fails the release loudly: its clients would silently stay behind.
    else error(`::error title=Channel ${channel} not advanced::${reason}`)
  }
  return published.some(({ reason }) => reason !== undefined) ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (cause) => {
      console.error(cause instanceof Error ? cause.message : String(cause))
      process.exitCode = 1
    },
  )
}
