import { NodeUnavailableError, ResponseError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { spawn, spawnSync } from 'node:child_process'
import { join } from 'node:path'

import type { ConnectionContext } from '../../connection/session'
import type { ConnectionOptions } from '../../connection/target'
import type { CommandDefinition } from '../../program/index'

import { withClientSession } from '../../connection/session'
import { AstraleError } from '../../errors'
import { gitFailure } from '../../git-remote/failure'
import {
  accountFor,
  GIT_IDENTITY_KEY,
  GIT_ROOT_KEY,
  underEitherName,
} from '../../git-remote/helper'
import { ensureGitRemoteHelper, type HelperInstallation } from '../../git-remote/install'
import {
  DEFAULT_REPOSITORY_ORIGIN,
  DOMAINS_REPOSITORY_SLUG,
  domainsRepositoryPath,
  gitUrl,
  instanceRootUrl,
  type AstraleGitUrl,
} from '../../git-remote/url'
import { fatal, log } from '../../lib/terminal/log'
import { isMachine, output } from '../../lib/terminal/output'
import { ASTRALE_HOME } from '../../state/paths'

type CloneOpts = ConnectionOptions & {
  repository?: string
  json?: boolean
  raw?: boolean
  format?: 'json' | 'yaml'
  debug?: boolean
}

/** What `git` needs installed, worded per system. */
export const GIT_MISSING_HINT =
  'Install git, then retry: macOS `xcode-select --install` (or `brew install git`); Debian or Ubuntu `sudo apt-get install -y git`; Fedora `sudo dnf install -y git`; Windows `winget install --id Git.Git -e`.'

export interface ClonePlan {
  /** The instance as the browser shows it. */
  readonly instanceUrl: string
  readonly path: string
  readonly url: string
  readonly directory: string
}

export interface CloneDependencies {
  readonly gitVersion: () => string | undefined
  /**
   * Resolve the instance and check the repository is there; answers the instance's Kernel URL, and
   * reports it as soon as it is known, so a failure names the instance's real address.
   */
  readonly locate: (
    options: ConnectionOptions,
    path: string,
    onTarget: (kernelUrl: string) => void,
  ) => Promise<string>
  readonly account: (options: ConnectionOptions) => Promise<string | undefined>
  readonly installHelper: () => Promise<HelperInstallation>
  /** Run `git clone`; `identity` and `root` are kept in the clone's configuration for later pulls and pushes. */
  readonly clone: (
    url: string,
    directory: string,
    env: NodeJS.ProcessEnv,
    identity?: string,
    root?: boolean,
  ) => Promise<number>
}

function gitVersion(): string | undefined {
  const probe = spawnSync('git', ['--version'], { encoding: 'utf8' })
  return probe.status === 0 ? probe.stdout.trim() : undefined
}

function missing(error: unknown): boolean {
  return (
    error instanceof NodeUnavailableError ||
    (error instanceof ResponseError && (error.code as number) === 3002)
  )
}

async function readId(context: ConnectionContext, path: string): Promise<string> {
  return (await context.graph.getOrThrow(Path.parse(path))).id
}

/**
 * Find the repository as the signed-in user reads the graph, else as the caller exchanged at the
 * Repositories Domain, the identity git's requests use.
 */
async function locate(
  options: ConnectionOptions,
  path: string,
  onTarget: (kernelUrl: string) => void,
): Promise<string> {
  const origin = Path.parse(path).ast.anchor
  let kernelUrl = ''
  try {
    await withClientSession(
      options,
      async (context) => {
        kernelUrl = context.target.url
        onTarget(kernelUrl)
        await readId(context, path)
      },
      { principal: 'caller' },
    )
    return kernelUrl
  } catch (error) {
    if (!missing(error) || origin.kind !== 'domain') throw error
  }
  await withClientSession(
    options,
    async (context) => {
      kernelUrl = context.target.url
      await readId(context, path)
    },
    {
      principal: 'callable',
      path: Path.parse(`/:${origin.origin}:function.gitUploadPack`),
    },
  )
  return kernelUrl
}

function runClone(
  url: string,
  directory: string,
  env: NodeJS.ProcessEnv,
  identity?: string,
  root?: boolean,
): Promise<number> {
  const config = [
    ...(identity === undefined ? [] : ['--config', `${GIT_IDENTITY_KEY}=${identity}`]),
    ...(root === true ? ['--config', `${GIT_ROOT_KEY}=true`] : []),
  ]
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['clone', ...config, url, directory], { stdio: 'inherit', env })
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })
}

const dependencies: CloneDependencies = {
  gitVersion,
  locate,
  account: (options) => accountFor(options),
  installHelper: () => ensureGitRemoteHelper(join(ASTRALE_HOME, 'git')),
  clone: runClone,
}

/**
 * `astrale repo clone [instance] [directory]`: clone the repository of an instance's Domains
 * (the `repository` edge of slug `domains` from the Repositories Domain) with plain git, through
 * `git-remote-astrale`.
 */
export async function repoCloneCommand(
  instance: string | undefined,
  directory: string | undefined,
  opts: CloneOpts,
  deps: CloneDependencies = dependencies,
): Promise<ClonePlan> {
  if (deps.gitVersion() === undefined) {
    fatal(new AstraleError('GIT_MISSING', 'git is not installed.', GIT_MISSING_HINT), opts)
  }
  const slug = opts.repository ?? DOMAINS_REPOSITORY_SLUG
  const asked: AstraleGitUrl = {
    instanceUrl: '',
    origin: DEFAULT_REPOSITORY_ORIGIN,
    path: domainsRepositoryPath(DEFAULT_REPOSITORY_ORIGIN, slug),
  }
  let { path } = asked
  const options: ConnectionOptions = {
    ...opts,
    ...(instance === undefined ? {} : { instance }),
  }
  const shown = instance ?? opts.url ?? 'the current instance'
  // Installed first: an older installation gets git-remote-astrale even when this clone fails.
  const helper = await deps.installHelper()
  let kernelUrl: string
  let reached: string | undefined
  try {
    kernelUrl = await underEitherName(asked, async (named) => {
      const url = await deps.locate(options, named.path, (at) => {
        reached = at
      })
      path = named.path
      return url
    })
  } catch (error) {
    const account = await deps.account(options)
    const context = {
      instanceUrl: reached === undefined ? (opts.url ?? shown) : instanceRootUrl(reached),
      path,
      ...(account === undefined ? {} : { account }),
    }
    const failure = gitFailure(error, context)
    if (error instanceof AstraleError && failure.kind === 'unavailable') fatal(error, opts)
    fatal(failure, opts)
  }
  const instanceUrl = instanceRootUrl(kernelUrl)
  const plan: ClonePlan = {
    instanceUrl,
    path,
    url: gitUrl(instanceUrl, path),
    directory: directory ?? slug,
  }
  const env = helper.onPath
    ? process.env
    : { ...process.env, PATH: [helper.directory, process.env.PATH].filter(Boolean).join(':') }
  if (!isMachine(opts)) log.step(`git clone ${plan.url} ${plan.directory}`)
  const code = await deps.clone(plan.url, plan.directory, env, opts.as, opts.root)
  if (code !== 0) {
    fatal(
      new AstraleError(
        'GIT_CLONE_FAILED',
        `git clone of ${plan.url} failed (exit ${code}).`,
        'Read the git message above.',
      ),
      { ...opts, exitCode: code },
    )
  }
  if (isMachine(opts)) {
    output({ ...plan, helper: helper.directory }, opts)
  } else {
    log.success(`Cloned the Domains of ${instanceUrl} into ${plan.directory}`)
    if (!helper.onPath) {
      log.warn(
        `git finds git-remote-astrale only with ${helper.directory} on PATH: add it, so git push and git pull work in ${plan.directory}.`,
      )
    }
  }
  return plan
}

export default {
  name: 'clone',
  description: "Clone an instance's Domain repository with git",
  afterHelpText: `
Behavior:
  Finds the repository of the instance's Domains (the \`repository\` edge of
  slug \`domains\` from the Repositories Domain) and runs
  git clone 'astrale::https://<instance>/:repositories.astrale.app~"repositories.astrale.app:class.repository"(domains)'
  git-remote-astrale, installed with the CLI, carries git through your
  Astrale session: git pull and git push work in the clone as usual.
  With --as, the clone keeps that identity (git config astrale.identity); with
  --root, it keeps acting as root (git config astrale.root), never a credential.
  Without <instance>, the current instance (astrale use) is cloned.

Examples:
  $ astrale repo clone
  $ astrale repo clone acme.on.astrale.cloud
  $ astrale repo clone acme.on.astrale.cloud my-domains
`,
  arguments: [
    {
      name: 'instance',
      description: 'Instance domain or bookmark (default: the current one)',
      required: false,
    },
    {
      name: 'directory',
      description: 'Directory to clone into (default: domains)',
      required: false,
    },
  ],
  options: [{ flags: '--repository <slug>', description: 'Repository slug (default: domains)' }],
  action: async (instance, directory, opts) => {
    await repoCloneCommand(
      instance as string | undefined,
      directory as string | undefined,
      opts as CloneOpts,
    )
  },
} satisfies CommandDefinition
