import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import {
  channelPointerPath,
  readChannelHold,
  readChannelPointer,
} from './publish-channel-pointer.mjs'

/**
 * `latest` moves only by promotion. A qualified release may wait this long for one; past it, CLI
 * Release fails. It is measured from the publication of the oldest release `latest` lacks, so a
 * burst of releases does not shorten it and a long gap between releases does not hide it.
 */
export const LAG_LIMIT_HOURS = 72

const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)(?:\.(0|[1-9]\d*))?)?$/u
const HOUR = 3_600_000

function runGh(args) {
  const result = spawnSync('gh', args, { encoding: 'utf8' })
  const stderr = result.stderr || result.error?.message || ''
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr }
}

// Only what the check reads: a page of whole releases outgrows a child process's output buffer.
const RELEASE_FIELDS = '[.[] | {tag_name, draft, published_at}]'

function parse(version) {
  const match = VERSION.exec(version)
  if (!match) throw new Error(`unsupported CLI release version: ${version}`)
  const [, major, minor, patch, stage, number] = match
  return { core: [major, minor, patch].map(Number), stage, number: Number(number ?? -1) }
}

/** Semver precedence between two CLI release versions: negative when `left` is older. */
export function compareVersions(left, right) {
  const a = parse(left)
  const b = parse(right)
  const core = a.core.findIndex((part, index) => part !== b.core[index])
  if (core >= 0) return a.core[core] - b.core[core]
  if (a.stage === b.stage) return a.number - b.number
  if (a.stage === undefined) return 1
  if (b.stage === undefined) return -1
  return a.stage < b.stage ? -1 : 1
}

/** The published CLI releases newer than `version`, oldest first. */
function releasesAfter({ repository, version, gh }) {
  const newer = []
  for (let page = 1; ; page++) {
    const path = `repos/${repository}/releases?per_page=100&page=${page}`
    const result = gh(['api', path, '--jq', RELEASE_FIELDS])
    if (result.status !== 0) {
      throw new Error(`could not list releases: ${result.stderr.trim() || 'gh failed'}`)
    }
    const releases = JSON.parse(result.stdout)
    for (const release of releases) {
      const candidate = release.tag_name?.startsWith('cli/v') ? release.tag_name.slice(5) : ''
      if (release.draft || !VERSION.test(candidate)) continue
      if (compareVersions(candidate, version) > 0) {
        newer.push({ version: candidate, publishedAt: release.published_at })
      }
    }
    // Newest first: the page holding `version`'s own release holds the last newer one.
    if (releases.length === 0 || releases.some(({ tag_name }) => tag_name === `cli/v${version}`)) {
      return newer.sort((left, right) => compareVersions(left.version, right.version))
    }
  }
}

/**
 * Where `latest` stands against `release`, the version this run just qualified. `latest` is behind
 * when it names an older version or none; it is overdue once the oldest release it lacks has waited
 * `LAG_LIMIT_HOURS`, or at once when it names none. A hold on the exact release `latest` names
 * marks the lag as deliberate; a hold on any other release no longer applies.
 */
export function latestLag({ repository, release, now = Date.now(), gh = runGh }) {
  if (!repository) throw new TypeError('repository is required')
  parse(release)
  const pointer = readChannelPointer({ repository, channel: 'latest', gh })?.pointer
  const latest = pointer?.version
  if (latest === undefined) return { behind: true, overdue: true, release }
  const hold = readChannelHold({ repository, channel: 'latest', gh })?.hold
  const held =
    hold?.version === latest && hold.commit === pointer.commit
      ? { reason: hold.reason, since: hold.since }
      : undefined
  if (compareVersions(latest, release) >= 0) return { behind: false, latest, release, held }
  const listed = releasesAfter({ repository, version: latest, gh }).filter(
    ({ version }) => compareVersions(version, release) <= 0,
  )
  // The release this run published is waiting too, even before the release list shows it.
  const waiting = listed.some(({ version }) => version === release)
    ? listed
    : [...listed, { version: release, publishedAt: new Date(now).toISOString() }]
  const oldest = waiting[0]
  const hours = Math.max(0, Math.floor((now - Date.parse(oldest.publishedAt)) / HOUR))
  return {
    behind: true,
    overdue: !held && hours >= LAG_LIMIT_HOURS,
    latest,
    release,
    waiting: waiting.length,
    oldest: oldest.version,
    hours,
    held,
  }
}

/** The exact promotion of `release`: a preview, then the write. */
export function promoteCommands(repository, release) {
  const preview = `gh workflow run promote.yml --repo ${repository} --ref main -f release=cli/v${release}`
  return { preview, apply: `${preview} -f apply=true` }
}

// A workflow command ends at a line break, and `%` starts an escape.
const commandData = (text) =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')

/**
 * One annotation and its summary for a lag; `undefined` when `latest` is current. `channel` is the
 * channel `lag.release` was published to.
 */
export function describeLag(repository, channel, lag) {
  if (!lag.behind) return undefined
  const { preview, apply } = promoteCommands(repository, lag.release)
  const behind = `${lag.waiting} release${lag.waiting === 1 ? '' : 's'} behind`
  let text
  if (lag.latest === undefined) {
    text = `latest names no release, so installation fails; ${lag.release} is qualified.`
  } else if (lag.held) {
    text =
      `latest is held at ${lag.latest} since ${lag.held.since.slice(0, 10)} for ${lag.held.reason}, ` +
      `while ${channel} is at ${lag.release} (${behind}). Promoting ends the hold.`
  } else {
    text =
      `latest is ${lag.latest}, ${behind} ${lag.release}; ${lag.oldest} has waited ${lag.hours} h ` +
      `for promotion (limit ${LAG_LIMIT_HOURS} h).`
  }
  const level = lag.overdue ? 'error' : 'notice'
  const title = lag.held ? 'latest is held' : 'latest is behind'
  return {
    level,
    annotation: `::${level} title=${title}::${commandData(`${text} Preview: ${preview} Apply: ${apply}`)}`,
    summary: ['## latest channel', '', text, '', '```bash', preview, apply, '```', ''].join('\n'),
  }
}

export function main(
  argv,
  { env = process.env, gh = runGh, now = Date.now(), log = console.log } = {},
) {
  const repository = env.GITHUB_REPOSITORY
  if (argv.length !== 2 || !repository) {
    throw new TypeError(
      'usage: GITHUB_REPOSITORY=<owner/repo> node scripts/latest-lag.mjs <channel> <qualified-version>',
    )
  }
  const [channel, release] = argv
  channelPointerPath(channel)
  const lag = latestLag({ repository, release, now, gh })
  const report = describeLag(repository, channel, lag)
  if (!report) {
    log(
      `latest is ${lag.latest}, not behind ${lag.release}` +
        (lag.held ? `; held since ${lag.held.since.slice(0, 10)} for ${lag.held.reason}` : ''),
    )
    return 0
  }
  log(report.annotation)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, report.summary)
  return report.level === 'error' ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (cause) {
    console.error(cause instanceof Error ? cause.message : String(cause))
    process.exitCode = 1
  }
}
