import type { ResolvedView } from '@astrale-os/shell'

import chalk from 'chalk'

import type { ViewSessionRecord } from '../lib/view/session'
import type { CommandOption } from '../program/command'
import type { CommandDefinition } from '../program/index'

import { AstraleError } from '../errors'
import { readInstances } from '../lib/instance/bookmarks'
import { openUrl } from '../lib/proc'
import { log } from '../lib/terminal/log'
import { isMachine, output } from '../lib/terminal/output'
import { listSessions } from '../lib/view/session'
import { legacyStudioCommand, type StudioOpts } from './studio'
import { statusCommand, stopCommand } from './studio-control'
import { resolveSession, startViewSession, waitForPageState, type ViewOpts } from './view'

/**
 * `astrale studio`: the instance's cloud Studio, the View the GUI shows in builder mode
 * (`https://<instance>/builder`), opened in a browser on this machine through a local `astrale
 * view` session. The page draws the View alone, full frame, as the CLI's account: no GUI, no
 * cookie, no sign-in in the browser. The local Studio stays reachable as `astrale studio legacy`.
 */

/** The Studio Domain's View that is the Studio alone, without the application's menu. */
export const CLOUD_STUDIO_VIEW = '/:studio.astrale.ai:view.builder'
const CLOUD_STUDIO_KEY = 'studio.astrale.ai:view.builder'

export type CloudStudioOpts = ViewOpts &
  Pick<StudioOpts, 'embedded' | 'detached'> & {
    /** Legacy flags, kept only to point at `astrale studio legacy`. */
    port?: string
    dev?: boolean
    harness?: string
    install?: boolean
    background?: boolean
    at?: string
  }

/** The local Studio's flags: written to the cloud Studio, they name the command that takes them. */
const LEGACY_FLAGS: readonly (readonly [keyof CloudStudioOpts, string])[] = [
  ['port', '--port'],
  ['dev', '--dev'],
  ['harness', '--harness'],
  ['install', '--install'],
  ['background', '--background'],
  ['at', '--at'],
]

const hiddenLegacyOptions: CommandOption[] = [
  { flags: '--port <n>', description: 'Legacy Studio only', hidden: true },
  { flags: '--dev', description: 'Legacy Studio only', hidden: true },
  { flags: '--harness <name>', description: 'Legacy Studio only', hidden: true },
  { flags: '--install', description: 'Legacy Studio only', hidden: true },
  { flags: '--background', description: 'Legacy Studio only', hidden: true },
  { flags: '--at <place>', description: 'Legacy Studio only', hidden: true },
  // what the desktop app and a --background Studio of an older CLI launch: still the local one
  { flags: '--embedded', description: 'Legacy Studio only', hidden: true },
  { flags: '--detached', description: 'Legacy Studio only', hidden: true },
]

/** What `astrale studio` hands to the local Studio as it always did, or refuses with its name. */
export function legacyLaunch(
  pathArg: string | undefined,
  opts: CloudStudioOpts,
): 'legacy' | undefined {
  // An app (the desktop shell) and the detached child of `--background` run the local Studio.
  if (opts.embedded === true || opts.detached === true) return 'legacy'
  const flags = LEGACY_FLAGS.filter(([key]) => opts[key] !== undefined).map(([, flag]) => flag)
  if (flags.length > 0) {
    throw new AstraleError(
      'INVALID_FLAG',
      `${flags.join(', ')} ${flags.length === 1 ? 'belongs' : 'belong'} to the local Studio: \`astrale studio\` opens the instance's cloud Studio.`,
      `Run: astrale studio legacy${pathArg === undefined ? '' : ` ${pathArg}`} ${flags.join(' ')}`,
    )
  }
  if (pathArg !== undefined) {
    throw new AstraleError(
      'INVALID_ARGUMENT',
      "The cloud Studio opens the instance, not a folder: it shows the Domains the instance runs, and a Domain's code once it is pushed.",
      `Open the folder in the local Studio: astrale studio legacy ${pathArg}`,
    )
  }
  return undefined
}

/** The open session that already shows this instance's Studio as this identity, if one does. */
export function reusableSession(
  sessions: readonly ViewSessionRecord[],
  wanted: { instance: string | undefined; identity: string | undefined },
): ViewSessionRecord | undefined {
  return sessions.findLast(
    (session) =>
      session.view.route.key === CLOUD_STUDIO_KEY &&
      (session.instance ?? undefined) === wanted.instance &&
      (wanted.identity === undefined || session.identity === wanted.identity),
  )
}

/** Resolve the Studio View on the instance, or say the instance has no Studio. */
async function resolveStudioView(opts: CloudStudioOpts): Promise<ResolvedView> {
  try {
    const { view } = await resolveSession(CLOUD_STUDIO_VIEW, opts)
    if (view !== undefined) return view
  } catch (error) {
    if (!(error instanceof AstraleError) || !STUDIO_ABSENT.has(error.code)) throw error
  }
  throw new AstraleError(
    'STUDIO_NOT_INSTALLED',
    'This instance runs no cloud Studio, or this account may not open it (the builder Role opens it).',
    'Open the local Studio instead: astrale studio legacy, or pick an instance with the Studio: astrale studio -i <instance>',
  )
}

/** The refusals that mean the Studio Domain, or its View, is not there for this account. */
const STUDIO_ABSENT = new Set([
  'VIEW_NOT_FOUND',
  'DOMAIN_NOT_INSTALLED',
  'SCHEMA_NOT_FOUND',
  'NOT_FOUND',
  'FORBIDDEN',
])

export default {
  name: 'studio',
  description: "Open the instance's Studio in your browser",
  arguments: [
    {
      name: 'path',
      description: 'Legacy Studio only: use `astrale studio legacy <path>` to open a folder',
      required: false,
    },
  ],
  options: [
    { flags: '--no-browser', description: 'Start the session and print its URL; open no browser' },
    ...hiddenLegacyOptions,
  ],
  commands: [
    legacyStudioCommand,
    // the local Studios running on this machine: kept here for the scripts that name them so
    { ...statusCommand, hidden: true },
    { ...stopCommand, hidden: true },
  ],
  afterHelpText: `
What it does:
  Opens the Studio of the instance (the active one, or -i <instance>): the
  View the GUI shows in builder mode at https://<instance>/builder. It runs in
  a browser on this machine through a local view session, signed in as this
  CLI's account: no GUI around it, nothing to sign in to in the browser.

  On an instance with no app yet it opens on "Deploy your first app"; then it
  shows the apps the instance runs, their schema and their source. Run again,
  it opens the session already showing this instance's Studio as this
  account instead of starting another. The session stays up while its page
  is open (~30 min once the page is gone); \`astrale view --close <id>\` ends
  it.

  An instance without the Studio Domain, or an account it does not open
  (the builder Role opens it), gets STUDIO_NOT_INSTALLED.

Legacy:
  The local Studio, which opens a Project's folder, stays reachable as
  \`astrale studio legacy [path]\` (its status and stop under it too). The
  desktop app's \`astrale studio --embedded\` still starts the local Studio.

Examples:
  $ astrale studio                    # this instance's Studio, in your browser
  $ astrale studio -i dx8-lab         # another instance's
  $ astrale studio --no-browser       # start it and print its URL
  $ astrale studio legacy ./my-domain # the local Studio, on a folder
`,
  action: async (pathArg: string | undefined, opts: CloudStudioOpts) => {
    if (legacyLaunch(pathArg, opts) === 'legacy') {
      return legacyStudioCommand.action(pathArg, opts as StudioOpts)
    }
    const instance = opts.url ?? opts.instance ?? (await readInstances()).active ?? undefined
    const open = opts.browser !== false && !isMachine(opts)
    const reused = reusableSession(await listSessions(), { instance, identity: opts.as })
    const record =
      reused ??
      (await startViewSession(await resolveStudioView(opts), {
        ...opts,
        frame: 'full',
      }))
    if (open) openUrl(record.pageUrl)
    const state = open && reused === undefined ? await waitForPageState(record) : undefined
    if (isMachine(opts)) {
      output(
        {
          url: record.pageUrl,
          session: record.id,
          reused: reused !== undefined,
          state: state?.state,
        },
        opts,
      )
      return
    }
    if (state?.state === 'failed') {
      throw new AstraleError(
        'STUDIO_START_FAILED',
        `The Studio page could not open: ${state.error ?? 'unknown error'}.`,
        `See the session's log, then close it: astrale view --close ${record.id}`,
      )
    }
    log.success(
      `Studio of ${chalk.bold(record.instance ?? 'the active instance')}${reused ? ' (already open)' : ''}`,
    )
    log.dim(`  account   ${record.identity ?? '(default)'}`)
    log.dim(`  page      ${record.pageUrl}`)
    if (!open) console.log(`${chalk.bold('Open it:')} ${record.pageUrl}`)
    console.log(`${chalk.bold('Close:')}   astrale view --close ${record.id}`)
  },
} satisfies CommandDefinition
