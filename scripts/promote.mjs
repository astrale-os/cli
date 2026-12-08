import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  publishChannelPointer,
  readChannelHold,
  readChannelPointer,
  writeChannelHold,
} from './publish-channel-pointer.mjs'
import {
  CLI_RELEASE_ASSETS,
  localAssets,
  resolveReleaseTagCommit,
  validateCliReleaseClosure,
} from './publish-release-assets.mjs'

const repository = 'astrale-os/cli'
const api = `repos/${repository}`
const runGh = (args, input) => spawnSync('gh', args, { encoding: 'utf8', input })

/**
 * CLI Release's job that fails while `latest` lags. Its failure fails the run, not the release:
 * the release stays qualified, and promoting it is what clears the lag.
 */
export const LATEST_LAG_JOB = 'latest-lag'
// A reusable workflow's job is named `<caller job> / <job>`.
const isLatestLag = ({ name }) => name === LATEST_LAG_JOB || name?.endsWith(` / ${LATEST_LAG_JOB}`)

/** A hold's reason: one line, shown in every CLI Release summary while the hold lasts. */
const HOLD_REASON = /^[^\p{Cc}]{1,200}$/u

/**
 * Point `latest` at `release`. With `hold` (a reason), `latest` is held there on purpose: CLI
 * Release passes while it lags. Without one, any hold is released, so every promotion states it.
 * Promoting the release `latest` already names only records or releases the hold.
 */
export async function promote(release, { apply = false, hold, now = Date.now, gh = runGh } = {}) {
  if (
    !/^cli\/v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.(?:0|[1-9]\d*))?$/u.test(
      release,
    )
  ) {
    throw new Error('Use an exact CLI release tag, e.g. cli/v1.0.0-beta.133')
  }
  const reason = hold?.trim() || undefined
  if (reason !== undefined && !HOLD_REASON.test(reason)) {
    throw new Error('A hold reason is one line of at most 200 characters')
  }
  const command = (args) => {
    const result = gh(args)
    if (result.status !== 0) throw new Error(result.stderr?.trim() || 'gh failed')
    return result.stdout
  }
  const json = (path) => JSON.parse(command(['api', path]))
  const metadata = json(`${api}/releases/tags/${release}`)
  if (metadata.draft || metadata.tag_name !== release) throw new Error('Release must be published')
  // Installers refuse a release whose assets can still change.
  if (metadata.immutable !== true) throw new Error('Release must be immutable')
  const commit = resolveReleaseTagCommit({ tag: release, repository, gh })
  // Filtered here, never by the run search: its status filter can omit a successful run.
  const runs = json(`${api}/actions/runs?head_sha=${commit}&per_page=100`)
  const qualification = runs.workflow_runs.find((entry) => {
    if (
      entry.head_sha !== commit ||
      !['success', 'failure'].includes(entry.conclusion) ||
      !['.github/workflows/release.yml', '.github/workflows/cli-release.yml'].includes(entry.path)
    )
      return false
    const jobs = json(`${api}/actions/runs/${entry.id}/jobs?per_page=100`).jobs
    return (
      jobs.every((job) => ['success', 'skipped'].includes(job.conclusion) || isLatestLag(job)) &&
      jobs.some(
        (job) =>
          job.conclusion === 'success' &&
          job.steps.some(
            (step) =>
              step.name === 'Qualify the published version binary' && step.conclusion === 'success',
          ),
      )
    )
  })
  if (!qualification) throw new Error(`No successful CLI Release qualification for ${commit}`)
  const previous = readChannelPointer({ repository, channel: 'latest', gh })?.pointer
  const held = readChannelHold({ repository, channel: 'latest', gh })?.hold
  const directory = await mkdtemp(join(tmpdir(), 'astrale-promote-'))
  try {
    command(['release', 'download', release, '--repo', repository, '--dir', directory])
    const assets = await localAssets(directory)
    if (
      JSON.stringify(assets.map(({ name }) => name).sort()) !==
      JSON.stringify([...CLI_RELEASE_ASSETS].sort())
    ) {
      throw new Error('Incomplete CLI release asset set')
    }
    for (const asset of assets) {
      const remote = metadata.assets.find(({ name }) => name === asset.name)
      if (remote?.digest !== asset.digest || remote.size !== asset.size) {
        throw new Error(`Downloaded asset differs from immutable release: ${asset.name}`)
      }
    }
    const version = release.slice('cli/v'.length)
    await validateCliReleaseClosure(directory, assets, {
      version,
      binaryVersion: version,
      repo: repository,
    })
    const manifestPath = join(directory, 'manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const nextHold =
      reason === undefined
        ? undefined
        : {
            version,
            commit,
            reason,
            // A rerun of the same hold keeps its start, so it writes nothing.
            since:
              held?.version === version && held.commit === commit && held.reason === reason
                ? held.since
                : new Date(now()).toISOString(),
          }
    const describeHold = (value) => (value ? `${value.reason} (since ${value.since})` : 'none')
    const report = {
      mode: apply ? 'apply' : 'dry-run',
      release,
      commit,
      qualification: qualification.html_url,
      previous: previous?.version ?? null,
      previousHold: held ? { version: held.version, reason: held.reason, since: held.since } : null,
      version,
      channel: 'latest',
      hold: nextHold ? { reason: nextHold.reason, since: nextHold.since } : null,
      assets: assets.map(({ name, digest }) => ({ name, digest })),
    }
    console.log(JSON.stringify(report, null, 2))
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `## CLI promotion (${report.mode})\n\nSource: ${release} (${commit})\n\n` +
          `Qualification: ${report.qualification}\n\nPrevious: ${report.previous ?? 'absent'}` +
          ` (hold: ${describeHold(held)})\n\nSelected: ${version} (hold: ${describeHold(nextHold)})\n`,
      )
    }
    if (!apply) return report
    // `latest` is a pointer file naming this immutable release; no release or asset is written.
    publishChannelPointer({
      repository,
      channel: 'latest',
      manifest: { ...manifest, channel: 'latest' },
      commit,
      allowBackward: true,
      gh,
    })
    // After the pointer: a hold names the release the pointer already holds, never one ahead of it.
    writeChannelHold({ repository, channel: 'latest', hold: nextHold, gh })
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `\nlatest now points at ${release}${nextHold ? `, held: ${nextHold.reason}` : ''}.\n`,
      )
    return report
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** `<cli-release-tag> [--apply] [--hold <reason>]`, or undefined; an empty reason holds nothing. */
export function parseArguments(argv) {
  const [release, ...rest] = argv
  const options = { apply: false, hold: undefined }
  for (let index = 0; index < rest.length; index++) {
    if (rest[index] === '--apply' && !options.apply) options.apply = true
    else if (rest[index] === '--hold' && options.hold === undefined && index + 1 < rest.length)
      options.hold = rest[++index]
    else return undefined
  }
  return release === undefined ? undefined : { release, ...options }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const parsed = parseArguments(process.argv.slice(2))
  if (!parsed) {
    console.error('Usage: node scripts/promote.mjs <cli-release-tag> [--apply] [--hold <reason>]')
    process.exitCode = 1
  } else {
    const { release, ...options } = parsed
    promote(release, options).catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
  }
}
