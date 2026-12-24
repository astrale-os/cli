/**
 * `astrale studio status` and `astrale studio stop`: the Studios running on this machine, as their
 * records say (studio-running.ts), and the end of those a terminal or `--background` started. The
 * desktop app's Studio is listed, never stopped: it ends with the app.
 */
import { STUDIO_EXIT, STUDIO_STOP_MS, type StudioWork } from '@astrale-os/studio/launch'
import { basename } from 'node:path'

import type { CommandDefinition } from '../program/index'

import { AstraleError } from '../errors'
import { fatal } from '../lib/terminal/log'
import { output, RAW_OUTPUT_OPTIONS, type RawOutputOpts } from '../lib/terminal/output'
import { targetOf } from './studio-background'
import {
  forget,
  launchAt,
  runningDir,
  runningStudios,
  urlOf,
  type StudioOwner,
  type StudioRecord,
  type StudioState,
} from './studio-running'

/** One Studio as `astrale studio status --json` says it. */
export interface StudioStatus {
  /** the folder of the Project open; null while none is */
  readonly project: string | null
  /** where a browser opens it; null for the desktop app's, and before its port is known */
  readonly url: string | null
  readonly owner: StudioOwner
  readonly state: StudioState
  /** why, in a few words, when `state` is `error` */
  readonly error?: string
  /** what its page last active shows: `build` or `live`; `unknown` while no page says */
  readonly mode: 'build' | 'live' | 'unknown'
  /** in Live: the instance it reads; null when not known */
  readonly instance?: string | null
  /** in Live: whom it views the instance as, by name; absent while it views it as its root */
  readonly viewAs?: string
  /**
   * in Live: the origins of the Project's Domains the instance runs behind their code, which an
   * install brings level; empty when it runs them all as they are, null when that is not known
   */
  readonly behind?: readonly string[] | null
  /** the supervising process, which `astrale studio stop` ends */
  readonly pid: number
  readonly startedAt: string
}

export function statusOf(record: StudioRecord): StudioStatus {
  const shown = record.shown
  return {
    project: record.project,
    url: urlOf(record),
    owner: record.owner,
    state: record.state,
    ...(record.state === 'error' ? { error: record.error ?? 'unknown' } : {}),
    mode: shown?.mode ?? 'unknown',
    ...(shown?.mode === 'live'
      ? {
          instance: shown.instance ?? null,
          ...(shown.viewAs === undefined ? {} : { viewAs: shown.viewAs }),
          behind: shown.behind ?? null,
        }
      : {}),
    pid: record.pid,
    startedAt: record.startedAt,
  }
}

/** What Live reads, after its mode: ` <instance>[ as <identity>]`, and what is behind there. */
function liveWords(studio: StudioStatus): string {
  if (studio.mode !== 'live') return ''
  const { instance, viewAs, behind } = studio
  const reads =
    instance === undefined || instance === null
      ? ''
      : ` ${instance}${viewAs === undefined ? '' : ` as ${viewAs}`}`
  if (behind === undefined || behind === null) return `${reads} · behind: unknown`
  return behind.length > 0 ? `${reads} · behind: ${behind.join(', ')}` : reads
}

/**
 * One line per Studio, its columns in a fixed order and the first two aligned:
 * `<project>  <url | desktop app>  <state>  <mode>[ <instance>[ as <identity>]][ · behind: …]`.
 */
export function statusLines(studios: readonly StudioStatus[]): string[] {
  const rows = studios.map((studio) => [
    studio.project === null ? '-' : basename(studio.project),
    studio.owner === 'desktop' ? 'desktop app' : (studio.url ?? '-'),
    studio.state === 'error' ? `error: ${studio.error}` : studio.state,
    studio.mode + liveWords(studio),
  ])
  const width = (column: number) => Math.max(...rows.map((row) => row[column]!.length))
  const widths = [width(0), width(1)]
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join('  '))
}

/** Work under way said in a few words: what stopping the Studio would cut short. */
function workOf(work: readonly StudioWork[]): string {
  return work
    .map((item) =>
      item.kind === 'agent-turn'
        ? item.count === 1
          ? 'an agent turn'
          : `${item.count} agent turns`
        : item.kind === 'publish'
          ? `a Publish of ${item.domains.join(', ')}`
          : 'a Project opening',
    )
    .join(', ')
}

/** End a Studio's supervisor, which puts its server down; one that does not end is killed. */
async function stopStudio(dir: string, record: StudioRecord): Promise<void> {
  const signal = (name: NodeJS.Signals | 0): boolean => {
    try {
      process.kill(record.pid, name)
      return true
    } catch {
      return false
    }
  }
  if (signal('SIGTERM')) {
    const deadline = Date.now() + STUDIO_STOP_MS.supervisorMs + STUDIO_STOP_MS.childGraceMs
    while (signal(0)) {
      if (Date.now() >= deadline) {
        signal('SIGKILL')
        break
      }
      await new Promise((settle) => setTimeout(settle, 100))
    }
  }
  forget(dir, record)
}

const statusCommand = {
  name: 'status',
  description: 'List the Studios running on this machine',
  options: [...RAW_OUTPUT_OPTIONS],
  afterHelpText: `
Output:
  One line per Studio, nothing else; none prints nothing.
    <project>  <url | desktop app>  <state>  <mode>[ <instance>[ as <identity>]][ · behind: …]
  project   the folder name of the Project open ("-" while none is)
  url       where a browser opens it; the desktop app's opens in the app alone
  state     starting | indexing | ready | error: <reason>
  mode      build | live | unknown (what its page shows; unknown while no page says)
  instance  in Live, the instance it reads, "as" whom it is viewed as when not
            as its root
  behind    in Live, the Project's Domains (origins) the instance runs behind
            their code: install them to bring it level. "unknown" when that is
            not known; nothing when it runs them all as they are.

  --json prints { "studios": [ { project, url, owner, state, error?, mode,
  instance?, viewAs?, behind?, pid, startedAt } ] }: project is the folder's
  full path; url is null for the desktop app's; owner is terminal (astrale
  studio), agent (--background) or desktop; error is there only in the error
  state; instance, viewAs and behind only in Live, instance and behind null
  when not known, behind [] when nothing is behind.

Examples:
  $ astrale studio legacy status
  $ astrale studio legacy status --json
`,
  action: async (opts: RawOutputOpts) => {
    const studios = (await runningStudios()).map(statusOf)
    if (opts.json === true || opts.raw === true) return output({ studios }, opts)
    for (const line of statusLines(studios)) process.stdout.write(`${line}\n`)
  },
} satisfies CommandDefinition

const stopCommand = {
  name: 'stop',
  description: 'Stop the Studio running for a Project',
  arguments: [
    {
      name: 'path',
      description: 'Project folder, Domain dir, or astrale.config.ts (default: current dir)',
      required: false,
    },
  ],
  options: [
    { flags: '--all', description: 'Stop every Studio a terminal or --background started' },
    {
      flags: '--force',
      description: 'Stop it even while an agent turn or a Publish is under way',
    },
    ...RAW_OUTPUT_OPTIONS,
  ],
  afterHelpText: `
Behavior:
  Stops the Studios open on the Project, whether \`astrale studio legacy\`
  runs them in a terminal or --background started them. The desktop app's
  Studio is never stopped: it ends with the app. A Studio with an agent turn
  or a Publish under way is left running, and the command fails, unless --force.
  Stopping what does not run succeeds and prints nothing.

  Prints one line per Studio stopped; --json prints { "stopped": [ { project,
  url, owner, pid } ] }.

Examples:
  $ astrale studio legacy stop             # the Studio of the Project here
  $ astrale studio legacy stop ./billing
  $ astrale studio legacy stop --all
`,
  action: async (
    pathArg: string | undefined,
    opts: RawOutputOpts & { all?: boolean; force?: boolean },
  ) => {
    try {
      if (opts.all === true && pathArg !== undefined)
        throw new AstraleError('INVALID_FLAG', '--all stops every Studio: it takes no path.')
      const dir = runningDir()
      const project =
        opts.all === true ? undefined : (await targetOf(pathArg, process.cwd())).project
      const open = (await runningStudios(dir)).filter(
        (record) => project === undefined || record.project === project,
      )
      const studios = open.filter((record) => record.owner !== 'desktop')
      if (studios.length < open.length && project !== undefined)
        process.stderr.write("The desktop app's Studio for this Project ends with the app.\n")
      if (opts.force !== true) {
        const busy = await Promise.all(
          studios.map(async (record) => {
            const answer = record.port === undefined ? 'silent' : await launchAt(record.port)
            return typeof answer === 'object' && answer.work.length > 0
              ? `${record.project === null ? 'a Studio' : basename(record.project)} has ${workOf(answer.work)} under way`
              : undefined
          }),
        )
        const said = busy.filter((line) => line !== undefined)
        if (said.length > 0)
          throw new AstraleError(
            'STUDIO_BUSY',
            `Not stopped: ${said.join('; ')}.`,
            'Stop it anyway with --force, which cuts that work short.',
          )
      }
      await Promise.all(studios.map((record) => stopStudio(dir, record)))
      const stopped = studios.map((record) => ({
        project: record.project,
        url: urlOf(record),
        owner: record.owner,
        pid: record.pid,
      }))
      if (opts.json === true || opts.raw === true) return output({ stopped }, opts)
      for (const studio of stopped)
        process.stdout.write(
          `Stopped the Studio of ${studio.project === null ? 'no Project' : basename(studio.project)}${studio.url === null ? '' : ` (${studio.url})`}.\n`,
        )
    } catch (e) {
      if (!(e instanceof AstraleError)) throw e
      fatal(e, {
        ...opts,
        exitCode: e.code === 'INVALID_FLAG' ? STUDIO_EXIT.usage : STUDIO_EXIT.failed,
      })
    }
  },
} satisfies CommandDefinition

export { statusCommand, stopCommand }
