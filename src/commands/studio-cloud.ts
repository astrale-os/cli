import type { CommandDefinition } from '../program/index'

import { isMachine, RAW_OUTPUT_OPTIONS } from '../lib/terminal/output'
import { legacyStudioCommand, runStudio, type StudioOpts } from './studio'
import { statusCommand, stopCommand } from './studio-control'

/**
 * `astrale studio [path]`: the Studio's new interface, the one of the cloud Studio, on a Project's
 * folder. The project is the folder's git repository: the Studio lists its branches, local and
 * remote, and reads every Domain of the one picked, without changing a file of the folder (another
 * branch than the one checked out is read from a copy of its last commit). Instance mode shows what
 * an instance runs, as the CLI's account. The local Studio's interface stays reachable as `astrale
 * studio legacy [path]`. The desktop app's `astrale studio --embedded` starts that one unless it
 * names the page with `--ui cloud`, as the app does from the version that shows the cloud Studio.
 */

export type FolderStudioOpts = StudioOpts & {
  /** `--no-browser` → false: the URL is printed, no browser is opened */
  browser?: boolean
}

/**
 * The page `astrale studio` serves for these flags: the one `--ui` names, else the cloud Studio's,
 * except for an app's launch that names none, which keeps the local Studio's (an app built before
 * `--ui` existed knows only that one).
 */
export function studioUiOf(opts: Pick<StudioOpts, 'embedded' | 'ui'>): 'cloud' | 'legacy' {
  if (opts.ui === 'cloud' || opts.ui === 'legacy') return opts.ui
  return opts.embedded === true ? 'legacy' : 'cloud'
}

/** What `astrale studio` hands the launch: the cloud page, opened in a browser unless asked not. */
export function folderStudioOpts(
  opts: FolderStudioOpts,
  machine: boolean = isMachine(opts),
): StudioOpts {
  const { browser, ...rest } = opts
  const ui = studioUiOf(opts)
  if (ui === 'legacy') return { ...rest, ui }
  return {
    ...rest,
    ui,
    // a person at a terminal sees the Studio; a script, an app or `--no-browser` gets its URL
    open:
      rest.open ??
      (browser !== false && rest.detached !== true && rest.embedded !== true && !machine),
  }
}

export default {
  name: 'studio',
  description: "Open a Project's folder in the Studio: its branches, its Domains, an instance",
  arguments: [
    {
      name: 'path',
      description:
        'Project folder (a git repository), Domain dir, or astrale.config.ts (default: current dir)',
      required: false,
    },
  ],
  options: [
    { flags: '--no-browser', description: 'Print the Studio URL; open no browser' },
    { flags: '--port <n>', description: 'Studio HTTP port (default: first free in 4319-4338)' },
    {
      flags: '--install',
      description: 'Install Domain dependencies that are missing or out of date, without asking',
    },
    {
      flags: '--background',
      description:
        'Start the Studio detached, wait until it is ready, print its URL and exit; reuse the one already running for the Project',
    },
    {
      flags: '--at <place>',
      description:
        'Open one place of the Studio: project, <domain>, <domain>/<lens>, or <domain>/<kind>/<name>',
    },
    {
      flags: '--harness <name>',
      description: 'Lock the agent harness for this Studio process',
      choices: ['claude', 'codex'],
    },
    {
      flags: '--dev',
      description:
        'Live-edit the Studio itself (needs a Studio checkout linked in: pnpm studio:link)',
    },
    // `--open` was the local Studio's way to open a browser: still taken, now the default
    { flags: '--open', description: 'Open the Studio in your browser (the default)', hidden: true },
    // what the desktop app launches: the local Studio, shown in the app
    { flags: '--embedded', description: 'Run under an app (the local Studio)', hidden: true },
    // the page an app shows: `--embedded --ui cloud` for the cloud Studio's, under the same contract
    {
      flags: '--ui <page>',
      description: 'The page to serve: cloud or legacy',
      choices: ['cloud', 'legacy'],
      hidden: true,
    },
    { flags: '--detached', description: 'Run as the Studio --background started', hidden: true },
    ...RAW_OUTPUT_OPTIONS,
  ],
  commands: [
    legacyStudioCommand,
    // the Studios running on this machine: kept here for the scripts that name them so
    { ...statusCommand, hidden: true },
    { ...stopCommand, hidden: true },
  ],
  afterHelpText: `
What it does:
  Opens the Studio on a Project's folder (the current directory by default),
  in your browser, with the interface of the cloud Studio.

  Repo mode reads the folder's git repository. The bar lists its branches,
  local and remote (Fetch asks the remotes for theirs), and every Domain of
  the branch picked is drawn with its schema and lenses. The branch checked
  out in the folder is read from the folder itself, uncommitted files
  included; any other branch is read from a copy of its last commit, kept in
  the Studio's cache with the folder's installed packages. Nothing in the
  folder changes: no checkout, no file written.

  Instance mode shows what an instance runs: one of the CLI's instances
  (astrale instance list) whose root key this machine holds (astrale
  instance root import), read as that root.

  The command stays attached; Ctrl-C stops the Studio. --background starts it
  detached and prints its URL once ready; \`astrale studio legacy status\` and
  \`astrale studio legacy stop\` list and stop the Studios running.

Legacy:
  The local Studio's interface stays reachable as \`astrale studio legacy
  [path]\`, with every flag it took. An app's \`astrale studio --embedded\`
  starts that one too, unless it adds \`--ui cloud\`.

Examples:
  $ astrale studio                    # this folder, in your browser
  $ astrale studio ~/code/domains     # another repository
  $ astrale studio --no-browser       # print its URL
  $ astrale studio --background       # start it detached; print its URL once ready
  $ astrale studio legacy ./my-domain # the local Studio's interface
`,
  action: async (pathArg: string | undefined, opts: FolderStudioOpts) =>
    runStudio(pathArg, folderStudioOpts(opts)),
} satisfies CommandDefinition
