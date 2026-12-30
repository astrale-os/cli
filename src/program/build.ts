import { Command, Option } from 'commander'

import pkg from '../../package.json' with { type: 'json' }
import { canPrompt } from '../lib/terminal/interactive'
import { withKernelOptions } from './options'
import { registerCommand, registerGroup } from './registry'

/** One command of the program root: the names it answers to, and how it joins a root. */
interface RootCommand {
  /** Its name and aliases, as the command module declares them (asserted by the program tests). */
  readonly names: readonly string[]
  /** Load its modules and register it, with any subcommands, on `program`. */
  readonly register: (program: Command) => Promise<void> | void
}

/**
 * Every command of the program root, in help order. Each loads its modules only when it is
 * registered, so a program built for one command loads only that command's code.
 */
const ROOT_COMMANDS: readonly RootCommand[] = [
  {
    names: ['whoami'],
    register: async (program) => {
      // Verbatim alias of `identity whoami` — defer to the command-definition
      // module so options stay in sync.
      const whoamiMod = await import('../commands/identity/whoami')
      registerCommand(program, {
        name: 'whoami',
        description: 'Show the current default identity (alias for identity whoami)',
        options: whoamiMod.default.options,
        action: whoamiMod.default.action,
      })
    },
  },
  {
    names: ['login'],
    register: async (program) => {
      // `astrale login`, the sign-in a newcomer and a coding agent type first: `auth login` verbatim.
      const loginMod = await import('../commands/auth/login')
      registerCommand(program, {
        ...loginMod.default,
        description: 'Sign in (alias for auth login)',
      })
    },
  },
  {
    names: ['setup'],
    register: async (program) =>
      registerCommand(program, (await import('../commands/setup')).default),
  },
  {
    names: ['use'],
    register: async (program) =>
      registerCommand(program, (await import('../commands/use')).default),
  },
  {
    names: ['update'],
    register: async (program) =>
      registerCommand(program, (await import('../commands/update')).default),
  },
  {
    names: ['licenses'],
    register: async (program) =>
      registerCommand(program, (await import('../commands/licenses')).default),
  },
  {
    names: ['issue'],
    register: async (program) => {
      registerGroup(program, {
        name: 'issue',
        description: 'Report issues to Admin and follow your reports',
        defaultCommand: 'report',
        commands: [
          (await import('../commands/issue/report')).default,
          (await import('../commands/issue/list')).default,
          (await import('../commands/issue/show')).default,
          (await import('../commands/issue/edit')).default,
          (await import('../commands/issue/archive')).default,
        ],
      })
    },
  },
  // ── Graph / kernel ─────────────────────────────────────────────
  {
    names: ['call'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/call')).default)),
  },
  {
    names: ['execution'],
    register: async (program) => {
      registerGroup(program, {
        name: 'execution',
        description: 'Observe and operate durable executions: durable calls, installs, uninstalls',
        commands: (await import('../commands/execution')).executionCommands.map(withKernelOptions),
      })
    },
  },
  {
    names: ['token'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/token')).default)),
  },
  {
    names: ['get'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/get')).default)),
  },
  {
    names: ['upload'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/upload')).default)),
  },
  {
    names: ['download'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/download')).default)),
  },
  {
    names: ['mutate'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/mutate')).default)),
  },
  {
    names: ['query'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/query')).default)),
  },
  {
    names: ['introspect'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/introspect')).default)),
  },
  {
    names: ['logs'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/logs')).default)),
  },
  {
    names: ['view'],
    register: async (program) =>
      registerCommand(program, withKernelOptions((await import('../commands/view')).default)),
  },
  {
    names: ['status'],
    register: async (program) =>
      registerCommand(program, (await import('../commands/status')).default),
  },
  {
    names: ['browser'],
    register: async (program) =>
      registerCommand(program, (await import('../commands/browser')).default),
  },
  {
    names: ['__view-serve'],
    register: async (program) =>
      registerCommand(program, (await import('../commands/view-serve')).default),
  },
  {
    names: ['studio'],
    register: async (program) =>
      registerCommand(program, (await import('../commands/studio-cloud')).default),
  },
  {
    names: ['skills'],
    register: async (program) => {
      registerGroup(program, {
        name: 'skills',
        description: 'Manage embedded Astrale skills globally',
        commands: [
          (await import('../commands/skills/status')).default,
          (await import('../commands/skills/update')).default,
          (await import('../commands/skills/configure')).default,
        ],
      })
    },
  },
  {
    names: ['ui'],
    register: async (program) => {
      registerGroup(program, {
        name: 'ui',
        description: 'Search and install Astrale UI in applications',
        commands: [
          (await import('../commands/ui/init')).default,
          (await import('../commands/ui/search')).default,
          (await import('../commands/ui/add')).default,
          (await import('../commands/ui/doctor')).default,
        ],
        subgroups: [
          {
            name: 'preset',
            description: 'List and apply qualified Astrale UI presets',
            commands: [
              (await import('../commands/ui/preset-list')).default,
              (await import('../commands/ui/preset-apply')).default,
            ],
          },
        ],
      })
    },
  },
  {
    names: ['instance'],
    register: async (program) => {
      registerGroup(program, {
        name: 'instance',
        description: 'Manage admin-provisioned instances and local bookmarks',
        commands: [
          withKernelOptions((await import('../commands/instance/list')).default),
          (await import('../commands/instance/bookmark')).default,
          (await import('../commands/instance/forget')).default,
          withKernelOptions((await import('../commands/instance/create')).default),
          withKernelOptions((await import('../commands/instance/delete')).default),
          withKernelOptions((await import('../commands/instance/invite')).default),
          withKernelOptions((await import('../commands/instance/status')).default),
          (await import('../commands/instance/active')).default,
          (await import('../commands/instance/use')).default,
        ],
        subgroups: [
          {
            name: 'invitation',
            description: 'Inspect or repair managed Instance invitations',
            commands: [
              withKernelOptions((await import('../commands/instance/invitation/status')).default),
              withKernelOptions(
                (await import('../commands/instance/invitation/reconcile')).default,
              ),
            ],
          },
          {
            name: 'root',
            description: 'Recover an owned Instance root identity',
            commands: [
              withKernelOptions((await import('../commands/instance/root/import')).default),
            ],
          },
        ],
      })
    },
  },
  {
    names: ['repo'],
    register: async (program) => {
      registerGroup(program, {
        name: 'repo',
        description: "Clone an instance's Domain repository with git",
        commands: [withKernelOptions((await import('../commands/repo/clone')).default)],
      })
    },
  },
  {
    names: ['domain'],
    register: async (program) => {
      registerGroup(program, {
        name: 'domain',
        description: 'List, inspect versions, install, and uninstall domains',
        commands: [
          withKernelOptions((await import('../commands/domain/list')).default),
          withKernelOptions((await import('../commands/domain/versions')).default),
          withKernelOptions((await import('../commands/domain/install')).default),
          withKernelOptions((await import('../commands/domain/uninstall')).default),
        ],
        subgroups: [
          {
            name: 'installation',
            description: 'Apply the target of a Root repair session, or abort its attempt',
            commands: (await import('../commands/domain/installation')).installationCommands.map(
              withKernelOptions,
            ),
          },
        ],
      })
    },
  },
  {
    names: ['__domain-registry'],
    register: async (program) => {
      // Machine plumbing of the Domain version registry (CT29), driven by `astrale-domain diff`,
      // `publish` and `yank`; hidden from help like `__view-serve`.
      registerGroup(program, {
        name: '__domain-registry',
        description: 'Read and write the Domain version registry (machine plumbing, JSON only)',
        hidden: true,
        commands: [
          withKernelOptions((await import('../commands/domain-registry/bundle')).default),
          withKernelOptions((await import('../commands/domain-registry/claim')).default),
          withKernelOptions((await import('../commands/domain-registry/publish')).default),
          withKernelOptions((await import('../commands/domain-registry/yank')).default),
        ],
      })
    },
  },
  {
    names: ['admin'],
    register: async (program) => {
      registerGroup(program, {
        name: 'admin',
        description: 'Configure the admin kernel',
        commands: [
          (await import('../commands/admin/status')).default,
          (await import('../commands/admin/use')).default,
          withKernelOptions((await import('../commands/admin/hosts')).default),
        ],
      })
    },
  },
  {
    names: ['identity'],
    register: async (program) => {
      registerGroup(program, {
        name: 'identity',
        description: 'Manage CLI identities & delegation keypairs',
        commands: [
          (await import('../commands/identity/create')).default,
          withKernelOptions((await import('../commands/identity/register')).default),
          (await import('../commands/identity/list')).default,
          (await import('../commands/identity/use')).default,
          (await import('../commands/identity/whoami')).default,
          (await import('../commands/identity/delete')).default,
          (await import('../commands/identity/sync')).default,
          (await import('../commands/identity/unsync')).default,
          (await import('../commands/identity/export')).default,
          (await import('../commands/identity/import')).default,
        ],
      })
    },
  },
  {
    names: ['auth'],
    register: async (program) => {
      registerGroup(program, {
        name: 'auth',
        description: 'Authenticate with configured identity providers',
        commands: [
          (await import('../commands/auth/login')).default,
          (await import('../commands/auth/token')).default,
          (await import('../commands/auth/logout')).default,
          (await import('../commands/auth/status')).default,
        ],
      })
    },
  },
  {
    names: ['session'],
    register: async (program) => {
      registerGroup(program, {
        name: 'session',
        description: 'Locally recorded work sessions',
        commands: [(await import('../commands/session/list')).default],
      })
    },
  },
  {
    names: ['idp'],
    register: async (program) => {
      registerGroup(program, {
        name: 'idp',
        description: 'Manage OpenID Connect identity providers',
        commands: [
          (await import('../commands/idp/add')).default,
          (await import('../commands/idp/list')).default,
          (await import('../commands/idp/show')).default,
          (await import('../commands/idp/refresh')).default,
          (await import('../commands/idp/remove')).default,
        ],
      })
    },
  },
]

/** Root options that take no value: they may precede the command without changing which it is. */
const ROOT_FLAGS: ReadonlySet<string> = new Set(['--ci', '--no-prompt', '--cli-version', '-V'])
const ROOT_VERSION_FLAGS: ReadonlySet<string> = new Set(['--cli-version', '-V'])

/**
 * The part of the program `argv` addresses, read as Commander reads it: `{ command }`, the root
 * command its first argument names after root flags only; `{ command: undefined }` when it only
 * asks the root version; `undefined` for anything else (root help, a bare `astrale`, the `help`
 * command, an unknown command or option), which needs the complete program.
 */
export function addressedRootCommand(
  argv: readonly string[],
): { command: RootCommand | undefined } | undefined {
  let version = false
  for (const token of argv.slice(2)) {
    if (ROOT_FLAGS.has(token)) {
      version ||= ROOT_VERSION_FLAGS.has(token)
      continue
    }
    const command = ROOT_COMMANDS.find(({ names }) => names.includes(token))
    return command === undefined ? undefined : { command }
  }
  return version ? { command: undefined } : undefined
}

/**
 * Build the fully-wired Commander program (every command + group registered)
 * WITHOUT parsing argv. `bin/run.ts` builds it for the argv it parses; tests
 * import it to walk the command tree (the `--help` surface is asserted to be
 * the source of truth it claims to be — see `program/__tests__/program.test.ts`).
 *
 * Given `argv`, the program holds only what that argv reaches: the root, and the one root command
 * it names, complete, with its subcommands. Commander parses that argv exactly as it would on the
 * complete program, without loading every other command's modules (the Kernel Schema among them).
 * An argv that reaches the root itself (its help, its action, an unknown command) gets the complete
 * program.
 */
export async function buildProgram(argv?: readonly string[]): Promise<Command> {
  const program = new Command()

  program
    .name('astrale')
    .description('Astrale CLI — connect to existing Astrale kernels')
    // Single source of truth = package.json (bumped by release-please together
    // with .release-please-manifest.json). Never hand-write a version literal.
    .version(pkg.version, '-V, --cli-version', 'output the CLI version (root alias: --version)')
    .showSuggestionAfterError(true)
    .addOption(new Option('--ci', 'Machine mode: no prompts, structured errors on stderr'))
    .addOption(new Option('--no-prompt', 'Disable interactive prompts'))
    .action(async () => {
      // Bare `astrale` in an interactive terminal with nothing connected yet →
      // launch the guided setup. Otherwise (configured, piped, --no-prompt, or
      // CI) show help — the wizard opens on a question, so it runs only where
      // the CLI is allowed to ask one.
      if (canPrompt()) {
        const { shouldAutostartSetup } = await import('../setup/engine')
        if (await shouldAutostartSetup()) {
          await (await import('../commands/setup')).default.action(undefined, {})
          return
        }
      }
      program.help()
    })

  const addressed = argv === undefined ? undefined : addressedRootCommand(argv)
  if (addressed !== undefined) {
    await addressed.command?.register(program)
    return program
  }
  for (const command of ROOT_COMMANDS) await command.register(program)

  program.addHelpText(
    'after',
    `
Command groups:
  Start         setup, login      sign in, pick an instance, equip your workspace
  Code          repo clone        clone an instance's Domains with git
  Kernel        get, upload, download, mutate, call, query, introspect, logs,
                view, token
  Management    admin, instance, domain, identity, auth, idp, update
  Application   ui                initialize, inspect, and install Astrale UI source
  Agent         browser, skills   drive the GUI; configure global agent skills
  Studio        studio            open a Project folder in the Studio (legacy: studio legacy)

Path syntax:
  /:origin                       Domain root
  /:origin:class.Name            Class node
  /:origin:class.Name:method     Static callable
  <nodePath>::<domain>:class.<Class>.method.<name>  Exact instance Method
  @nodeId                        Reference a node by its UID
  @nodeId::<domain>:class.<Class>.method.<name>    Exact Method by node UID

Examples:
  $ astrale studio
  $ astrale admin status
  $ astrale update --check
  $ astrale instance bookmark staging --url https://kernel.example.com
  $ astrale instance create my-app.on.astrale.cloud
  $ astrale instance invite my-app.on.astrale.cloud person@example.com
  $ astrale instance status my-app.on.astrale.cloud
  $ astrale token --audience shell.astrale.ai
  $ astrale query --ast '{"query":"astrale.query/7","list":{"nodes":["notes.example.dev:class.Note"],"select":"value"}}'
  $ astrale introspect /:kernel.astrale.ai:class.Identity:whois
  $ astrale query --file query.v7.json --cursor "$CURSOR"
`,
  )

  return program
}

/**
 * Keep `astrale --version` as the familiar root spelling without claiming the
 * same flag after a subcommand. Commands such as `ui init` and `update` own
 * their release `--version` value.
 */
export function normalizeRootVersionArgv(argv: readonly string[]): string[] {
  const normalized = [...argv]
  const commandIndex = normalized.findIndex((token, index) => index >= 2 && !token.startsWith('-'))
  const versionIndex = normalized.indexOf('--version', 2)
  if (versionIndex !== -1 && (commandIndex === -1 || versionIndex < commandIndex)) {
    normalized[versionIndex] = '--cli-version'
  }
  return normalized
}
