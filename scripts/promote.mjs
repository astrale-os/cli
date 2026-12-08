import { appendFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ghJson, ghOutput, runGh } from './gh.mjs'
import { publishChannelPointer, readChannelPointer } from './publish-channel-pointer.mjs'
import {
  CLI_RELEASE_ASSETS,
  localAssets,
  resolveReleaseTagCommit,
  validateCliReleaseClosure,
} from './publish-release-assets.mjs'

const repository = 'astrale-os/cli'
const api = `repos/${repository}`

/**
 * CLI Release's job that fails while `latest` lags. Its failure fails the run, not the release:
 * the release stays qualified, and promoting it is what clears the lag.
 */
export const LATEST_LAG_JOB = 'latest-lag'
// A reusable workflow's job is named `<caller job> / <job>`.
const isLatestLag = ({ name }) => name === LATEST_LAG_JOB || name?.endsWith(` / ${LATEST_LAG_JOB}`)

export async function promote(release, { apply = false, gh = runGh } = {}) {
  if (
    !/^cli\/v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.(?:0|[1-9]\d*))?$/u.test(
      release,
    )
  ) {
    throw new Error('Use an exact CLI release tag, e.g. cli/v1.0.0-beta.133')
  }
  // Each read names the fields it uses: a page of whole runs alone can outgrow gh's output.
  const json = (path, fields, description) => ghJson(gh, ['api', path, '--jq', fields], description)
  const metadata = json(
    `${api}/releases/tags/${release}`,
    '{tag_name, draft, immutable, assets: [.assets[] | {name, size, digest}]}',
    `could not read release ${release}`,
  )
  if (metadata.draft || metadata.tag_name !== release) throw new Error('Release must be published')
  // Installers refuse a release whose assets can still change.
  if (metadata.immutable !== true) throw new Error('Release must be immutable')
  const commit = resolveReleaseTagCommit({ tag: release, repository, gh })
  // Filtered here, never by the run search: its status filter can omit a successful run.
  const runs = json(
    `${api}/actions/runs?head_sha=${commit}&per_page=100`,
    '{workflow_runs: [.workflow_runs[] | {id, path, head_sha, conclusion, html_url}]}',
    `could not list the workflow runs of ${commit}`,
  )
  const qualification = runs.workflow_runs.find((entry) => {
    if (
      entry.head_sha !== commit ||
      !['success', 'failure'].includes(entry.conclusion) ||
      !['.github/workflows/release.yml', '.github/workflows/cli-release.yml'].includes(entry.path)
    )
      return false
    const jobs = json(
      `${api}/actions/runs/${entry.id}/jobs?per_page=100`,
      '{jobs: [.jobs[] | {name, conclusion, steps: [.steps[]? | {name, conclusion}]}]}',
      `could not list the jobs of run ${entry.id}`,
    ).jobs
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
  const directory = await mkdtemp(join(tmpdir(), 'astrale-promote-'))
  try {
    ghOutput(
      gh,
      ['release', 'download', release, '--repo', repository, '--dir', directory],
      `could not download ${release}`,
    )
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
    const report = {
      mode: apply ? 'apply' : 'dry-run',
      release,
      commit,
      qualification: qualification.html_url,
      previous: previous?.version ?? null,
      version,
      channel: 'latest',
      assets: assets.map(({ name, digest }) => ({ name, digest })),
    }
    console.log(JSON.stringify(report, null, 2))
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `## CLI promotion (${report.mode})\n\nSource: ${release} (${commit})\n\n` +
          `Qualification: ${report.qualification}\n\nPrevious: ${report.previous ?? 'absent'}\n\nSelected: ${version}\n`,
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
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\nlatest now points at ${release}.\n`)
    return report
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [release, flag, ...extra] = process.argv.slice(2)
  if (extra.length || (flag !== undefined && flag !== '--apply')) {
    console.error('Usage: node scripts/promote.mjs <cli-release-tag> [--apply]')
    process.exitCode = 1
  } else {
    promote(release, { apply: flag === '--apply' }).catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
  }
}
