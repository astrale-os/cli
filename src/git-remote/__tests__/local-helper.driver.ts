import { ResponseError } from '@astrale-os/sdk/client'
/**
 * A `git-remote-astrale` for tests: the real helper and git's real HTTP transport, with the
 * Kernel replaced by `git upload-pack` / `git receive-pack` on a local bare repository, as the
 * Repositories Domain's storage answers them. `LOCAL_GIT_FAIL` makes every request fail with a
 * named failure; `LOCAL_GIT_LIMIT` lowers the request limit; `LOCAL_GIT_STREAM` streams every
 * answer, a little late, as the Kernel hands a Function's streaming output.
 */
import { spawn } from 'node:child_process'

import type { GitRelay, GitRelayRequest } from '../proxy'

import { MAXIMUM_GIT_REQUEST_BYTES } from '../failure'
import {
  configuredRoot,
  GIT_IDENTITY_KEY,
  gitConfig,
  remoteUrl,
  runGitHttp,
  runGitRemoteHelper,
} from '../helper'
import { pktLine, FLUSH } from '../pkt-line'

const bare = process.env.LOCAL_GIT_REPOSITORY
if (bare === undefined) throw new Error('LOCAL_GIT_REPOSITORY is required')

function run(args: string[], input: Uint8Array, protocol?: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: { ...process.env, ...(protocol === undefined ? {} : { GIT_PROTOCOL: protocol }) },
    })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.once('error', reject)
    child.once('exit', () => resolve(new Uint8Array(Buffer.concat(chunks))))
    child.stdin.end(Buffer.from(input))
  })
}

const failure = process.env.LOCAL_GIT_FAIL
const limit = Number(process.env.LOCAL_GIT_LIMIT ?? MAXIMUM_GIT_REQUEST_BYTES)

const buffered: GitRelay = async (request: GitRelayRequest) => {
  if (failure === 'denied') throw new ResponseError(2004 as never, 'denied', 'inv' as never)
  if (failure === 'missing') throw new ResponseError(3002 as never, 'missing', 'inv' as never)
  if (failure === 'signed-out-push' && request.service === 'receive-pack') {
    throw new ResponseError(2001 as never, 'auth', 'inv' as never)
  }
  if (failure === 'limit' && request.phase === 'exchange') {
    throw new ResponseError(4003 as never, 'limit', 'inv' as never)
  }
  if (request.service === 'receive-pack' && failure === `unknown-${request.phase}`) {
    throw new ResponseError(5002 as never, 'unknown', 'inv' as never)
  }
  const service = `git-${request.service}`
  if (request.phase === 'advertise') {
    const refs = await run(
      [request.service, '--stateless-rpc', '--advertise-refs', bare],
      new Uint8Array(),
      request.protocol,
    )
    const v2 = request.protocol?.includes('version=2') === true
    const head = v2 ? new Uint8Array() : Buffer.concat([pktLine(`# service=${service}\n`), FLUSH])
    return {
      mediaType: `application/x-${service}-advertisement`,
      body: new Uint8Array(Buffer.concat([head, refs])),
    }
  }
  const body = await run([request.service, '--stateless-rpc', bare], request.body, request.protocol)
  return { mediaType: `application/x-${service}-result`, body }
}

async function* late(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  await new Promise((resolve) => setTimeout(resolve, 20))
  yield bytes
}

const relay: GitRelay =
  process.env.LOCAL_GIT_STREAM === undefined
    ? buffered
    : async (request) => {
        const answer = await buffered(request)
        return { ...answer, body: late(answer.body as Uint8Array) }
      }

process.exit(
  await runGitRemoteHelper(process.argv.slice(2), {
    connection: async () => ({}),
    configuredIdentity: () => gitConfig(GIT_IDENTITY_KEY),
    configuredRoot,
    account: async (options) =>
      options.root === true ? 'root' : (options.as ?? 'default@acme.com'),
    withRelay: async (_options, _target, action) => action(relay),
    runGitHttp,
    remoteUrl,
    stderr: (text) => process.stderr.write(text),
    ...(Number.isFinite(limit) && limit !== MAXIMUM_GIT_REQUEST_BYTES
      ? { maximumRequestBytes: limit }
      : {}),
  }),
)
