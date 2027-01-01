import { NodeUnavailableError, ResponseError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { spawn } from 'node:child_process'

import type { ConnectionContext } from '../connection/session'
import type { ConnectionOptions } from '../connection/target'

import { createPathCall } from '../connection/command'
import { credentialRefused } from '../connection/reasons'
import { withClientSession } from '../connection/session'
import { InternalError } from '../errors'
import { getDefault, getIdentity } from '../identity/index'
import { normalizeInstanceKernelUrl, readInstances } from '../lib/instance/bookmarks'
import {
  gitFailure,
  MAXIMUM_GIT_REQUEST_BYTES,
  notFound,
  repositoryAbsent,
  tooLarge,
  type FailureContext,
  type GitRemoteFailure,
} from './failure'
import { startGitProxy, type GitRelay, type GitService } from './proxy'
import { isNodeId, parseGitUrl, renamedRepository, type AstraleGitUrl } from './url'

const FUNCTIONS: Readonly<Record<GitService, string>> = {
  'upload-pack': 'gitUploadPack',
  'receive-pack': 'gitReceivePack',
}

/**
 * The session's own timeout. The credential of a session has to outlive it (`connection/lifetime`),
 * and an identity's token lives five minutes: a longer one would refuse every git command.
 */
export const GIT_SESSION_TIMEOUT = '120000'

/**
 * How long one git request may take: the five minutes its credential lives, which the instance reads
 * once the whole pack has arrived. The largest push, 64 MB, needs 2 Mbit/s.
 */
export const GIT_REQUEST_TIMEOUT_MS = 300_000

/** The CLI session options for an instance: its bookmark when one has this address, else the URL. */
export async function connectionFor(
  instanceUrl: string,
  read: typeof readInstances = readInstances,
): Promise<ConnectionOptions> {
  const kernelUrl = normalizeInstanceKernelUrl(instanceUrl)
  try {
    const store = await read()
    for (const [name, entry] of Object.entries(store.instances)) {
      if (entry.url !== undefined && normalizeInstanceKernelUrl(entry.url) === kernelUrl) {
        return { instance: name, timeout: GIT_SESSION_TIMEOUT }
      }
    }
  } catch {
    // No readable bookmarks: the URL alone selects the instance.
  }
  return { url: kernelUrl, timeout: GIT_SESSION_TIMEOUT }
}

/** Git configuration naming the identity a repository uses: `git config astrale.identity <name>`. */
export const GIT_IDENTITY_KEY = 'astrale.identity'

/**
 * Git configuration of a repository cloned with `--root`: its git commands act as the instance's
 * root. Only the repository's own configuration is read, so that no other repository ever does.
 */
export const GIT_ROOT_KEY = 'astrale.root'

/**
 * The account a git command runs as, worded for a person: the identity git's configuration names,
 * else the instance's own, else the active one, as every CLI command picks it.
 */
export async function accountFor(
  options: ConnectionOptions,
  read: typeof readInstances = readInstances,
): Promise<string | undefined> {
  if (options.root === true) return 'root'
  try {
    const bookmark =
      options.as === undefined && options.instance !== undefined
        ? (await read()).instances[options.instance]?.defaultIdentity
        : undefined
    const name = options.as ?? bookmark ?? (await getDefault()).name
    return (await getIdentity(name)).profile?.email ?? name
  } catch {
    // Only wording: the session itself reports an identity it cannot use.
    return undefined
  }
}

function missing(error: unknown): boolean {
  return (
    error instanceof NodeUnavailableError ||
    (error instanceof ResponseError && (error.code as number) === 3002)
  )
}

/**
 * The id of the repository a URL names. A node id reads under either name of the Repositories
 * Domain, but only the one its Class belongs to serves it: under the other, it is not there.
 */
async function repositoryId(
  graph: ConnectionContext['graph'],
  target: AstraleGitUrl,
): Promise<string> {
  const node = await graph.getOrThrow(Path.parse(target.path))
  const other = isNodeId(target.path) ? renamedRepository(target)?.origin : undefined
  if (other !== undefined && String(node.class).startsWith(`${other}:`)) throw notFound(target)
  return node.id
}

/** A relay that can find its repository before git asks for anything. */
export type SessionRelay = GitRelay & { readonly find: () => Promise<string> }

/**
 * The relay of one repository through an open session: resolve its path to a node once, then call
 * the Domain's `gitUploadPack` or `gitReceivePack` with each request's bytes.
 */
export function sessionRelay(
  context: Pick<ConnectionContext, 'session' | 'graph'>,
  target: AstraleGitUrl,
  resolveAsCaller?: () => Promise<string>,
): SessionRelay {
  let repository: Promise<string> | undefined
  const resolve = async (): Promise<string> => {
    try {
      return await repositoryId(context.graph, target)
    } catch (error) {
      if (resolveAsCaller === undefined || !missing(error)) throw error
      return resolveAsCaller()
    }
  }
  const find = (): Promise<string> => {
    repository ??= resolve()
    repository.catch(() => {
      repository = undefined
    })
    return repository
  }
  const relay: GitRelay = async (request) => {
    const id = await find()
    const call = createPathCall(`/:${target.origin}:function.${FUNCTIONS[request.service]}`, {
      repository: id,
      phase: request.phase,
      ...(request.protocol === undefined ? {} : { protocol: request.protocol }),
    })
    const result = await context.session.dispatch(call, {
      body: new Blob([request.body as Uint8Array<ArrayBuffer>]),
      timeoutMs: GIT_REQUEST_TIMEOUT_MS,
    })
    if (result.kind !== 'binary') {
      throw new InternalError(`The repository answered a ${result.kind} result, not Git bytes.`)
    }
    const answer = result.value
    return {
      ...(answer.status === undefined ? {} : { status: answer.status }),
      mediaType: answer.mediaType,
      body: answer.body,
    }
  }
  return Object.assign(relay, { find })
}

/**
 * Open a repository under the name its URL gives the Repositories Domain, else under its other name
 * ({@link renamedRepository}) when nothing is there. `open` calls `found` once it has the repository:
 * a later failure is git's own, never a reason to look elsewhere. When neither has it, the failure
 * is the one of the name given, unless only the other one is installed.
 *
 * The CLI remembers each Domain's issuer and routes between commands. After a Domain is removed or
 * reinstalled, the first command that uses them has its credential refused, and forgets them: such a
 * refusal is tried once more, so that it never reads as being signed out.
 */
export async function underEitherName<Value>(
  target: AstraleGitUrl,
  open: (target: AstraleGitUrl, found: () => void) => Promise<Value>,
): Promise<Value> {
  let found = false
  const mark = (): void => {
    found = true
  }
  const attempt = async (named: AstraleGitUrl): Promise<Value> => {
    try {
      return await open(named, mark)
    } catch (error) {
      if (found || !credentialRefused(error)) throw error
      return open(named, mark)
    }
  }
  try {
    return await attempt(target)
  } catch (error) {
    const other = renamedRepository(target)
    if (found || other === undefined || !repositoryAbsent(error)) throw error
    try {
      return await attempt(other)
    } catch (second) {
      const installed = gitFailure(second, { instanceUrl: '', path: '' }).kind !== 'not-installed'
      throw found || installed ? second : error
    }
  }
}

export interface HelperDependencies {
  readonly connection: (instanceUrl: string) => Promise<ConnectionOptions>
  /** The identity git's configuration names for this repository, when it names one. */
  readonly configuredIdentity: () => Promise<string | undefined>
  /** Whether the repository's own configuration makes it act as the instance's root. */
  readonly configuredRoot?: () => Promise<boolean>
  readonly account: (options: ConnectionOptions) => Promise<string | undefined>
  /** Run `action` with a relay bound to the repository for the whole git command. */
  readonly withRelay: <Value>(
    options: ConnectionOptions,
    target: AstraleGitUrl,
    action: (relay: GitRelay) => Promise<Value>,
  ) => Promise<Value>
  /** Run git's own smart HTTP helper against the local relay; resolves to its exit code. */
  readonly runGitHttp: (remote: string, url: string) => Promise<number>
  readonly remoteUrl: (remote: string) => Promise<string | undefined>
  readonly stderr: (text: string) => void
  /** Most bytes one request may carry; {@link MAXIMUM_GIT_REQUEST_BYTES} when unset. */
  readonly maximumRequestBytes?: number
}

async function withSessionRelay<Value>(
  options: ConnectionOptions,
  target: AstraleGitUrl,
  action: (relay: GitRelay) => Promise<Value>,
): Promise<Value> {
  return underEitherName(target, (named, found) =>
    openSessionRelay(options, named, async (relay) => {
      // Found first, so that a repository under the other name is looked for before git starts.
      if (renamedRepository(named) !== undefined) await relay.find()
      found()
      return action(relay)
    }),
  )
}

async function openSessionRelay<Value>(
  options: ConnectionOptions,
  target: AstraleGitUrl,
  action: (relay: SessionRelay) => Promise<Value>,
): Promise<Value> {
  const callable = Path.parse(`/:${target.origin}:function.gitUploadPack`)
  // The Functions run as the caller exchanged at their Domain, as `astrale call` runs them; the
  // path resolves as that same caller, else as the signed-in user, as `astrale get` reads it.
  return withClientSession(
    options,
    (context) =>
      action(
        sessionRelay(context, target, () =>
          withClientSession(options, (caller) => repositoryId(caller.graph, target), {
            principal: 'caller',
          }),
        ),
      ),
    { principal: 'callable', path: callable },
  )
}

/** git's HTTP helper, started on the relay with stdin and stdout passed straight through. */
export function runGitHttp(remote: string, url: string): Promise<number> {
  const loopback = '127.0.0.1,localhost'
  const env = {
    ...process.env,
    NO_PROXY: [process.env.NO_PROXY, loopback].filter(Boolean).join(','),
    no_proxy: [process.env.no_proxy, loopback].filter(Boolean).join(','),
    GIT_TERMINAL_PROMPT: '0',
  }
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['remote-http', remote, url], { stdio: 'inherit', env })
    child.once('error', reject)
    child.once('exit', (code, signal) => resolve(code ?? (signal === null ? 1 : 128)))
  })
}

export function remoteUrl(remote: string): Promise<string | undefined> {
  return gitConfig(`remote.${remote}.url`)
}

export function gitConfig(key: string, scope?: '--local'): Promise<string | undefined> {
  return new Promise((resolve) => {
    const args = ['config', ...(scope === undefined ? [] : [scope]), '--get', key]
    const child = spawn('git', args, {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
    child.once('error', () => resolve(undefined))
    child.once('exit', (code) => resolve(code === 0 ? out.trim() || undefined : undefined))
  })
}

/** Whether this repository was cloned with `--root`, which no other configuration can say. */
export async function configuredRoot(): Promise<boolean> {
  return (await gitConfig(GIT_ROOT_KEY, '--local')) === 'true'
}

const dependencies: HelperDependencies = {
  connection: (instanceUrl) => connectionFor(instanceUrl),
  configuredIdentity: () => gitConfig(GIT_IDENTITY_KEY),
  configuredRoot,
  account: (options) => accountFor(options),
  withRelay: withSessionRelay,
  runGitHttp,
  remoteUrl,
  stderr: (text) => process.stderr.write(text),
}

/**
 * `git-remote-astrale <remote> [<url>]`: git starts it for an `astrale::https://<instance>/<path>`
 * remote. It serves git's smart HTTP on a loopback port, relays each request to the repository's
 * Domain through the CLI's session for that instance, and lets git's own HTTP helper speak the
 * remote-helper protocol on stdin and stdout. Resolves to the exit code for git.
 */
export async function runGitRemoteHelper(
  argv: readonly string[],
  deps: HelperDependencies = dependencies,
): Promise<number> {
  const [remote, given] = argv
  if (remote === undefined) {
    deps.stderr(
      'git-remote-astrale: git starts this helper for astrale:: remotes; run git instead.\n',
    )
    return 129
  }
  const raw = given ?? (await deps.remoteUrl(remote)) ?? remote
  let target: AstraleGitUrl
  try {
    target = parseGitUrl(raw)
  } catch (error) {
    const failure = gitFailure(error, { instanceUrl: raw, path: '' })
    deps.stderr(`fatal: ${failure.message}\n`)
    return 128
  }
  let account: string | undefined
  const context = (service?: GitService): FailureContext => ({
    instanceUrl: target.instanceUrl,
    path: target.path,
    ...(service === undefined ? {} : { service }),
    ...(account === undefined ? {} : { account }),
  })
  try {
    const as = await deps.configuredIdentity()
    const options: ConnectionOptions = {
      ...(await deps.connection(target.instanceUrl)),
      ...(as === undefined ? {} : { as }),
      ...((await deps.configuredRoot?.()) === true ? { root: true } : {}),
    }
    account = await deps.account(options)
    let announced = false
    return await deps.withRelay(options, target, async (relay) => {
      const proxy = await startGitProxy({
        relay: (request) => {
          const pushing = request.service === 'receive-pack'
          // A fetch only reads, so it says nothing of an ordinary account.
          if ((pushing || options.root === true) && !announced && account !== undefined) {
            announced = true
            deps.stderr(`git-remote-astrale: ${pushing ? 'pushing' : 'fetching'} as ${account}\n`)
          }
          return relay(request)
        },
        maximumRequestBytes: deps.maximumRequestBytes ?? MAXIMUM_GIT_REQUEST_BYTES,
        describe: (error, { service, phase }) => gitFailure(error, { ...context(service), phase }),
        tooLarge: (service) => tooLarge(context(service)),
        report: (message) => deps.stderr(`git-remote-astrale: ${message}\n`),
      })
      try {
        return await deps.runGitHttp(remote, proxy.url)
      } finally {
        await proxy.close()
      }
    })
  } catch (error) {
    const failure: GitRemoteFailure = gitFailure(error, context())
    deps.stderr(`fatal: ${failure.message}\n`)
    return 128
  }
}
