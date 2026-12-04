/**
 * The server process as `astrale studio` runs it: it exits with the status the contract names
 * when it cannot start, instead of idling on a port it never bound; it reports its port and its
 * index on the private channel `astrale studio` holds; and it stops, children and all, when that
 * channel or the pipe its app holds on stdin closes, or SIGTERM asks.
 */
import type { Duplex } from 'node:stream'

import { afterEach, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { STUDIO_EXIT, STUDIO_TOKEN_ENV, type ServerReport } from '../shared/contracts/launch'

const made: string[] = []

afterEach(() => {
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true })
})

const folder = (prefix: string) => {
  const path = mkdtempSync(join(tmpdir(), prefix))
  made.push(path)
  return path
}

/** The server, on a home of its own, its agents left to the PATH (nothing is downloaded). */
function serve(args: string[], env: Record<string, string> = {}) {
  return Bun.spawn([process.execPath, join(import.meta.dir, 'index.ts'), ...args, '--no-open'], {
    env: {
      ...process.env,
      ASTRALE_HOME: folder('studio-server-home-'),
      DOMAIN_STUDIO_CLAUDE_BIN: 'claude',
      DOMAIN_STUDIO_CODEX_BIN: 'codex',
      ...env,
    },
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  })
}

type Server = ReturnType<typeof serve>

/** The port a server bound, read from the address it prints. */
async function boundPort(server: Server): Promise<number> {
  const reader = server.stdout.getReader()
  let seen = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`the server ended before binding:\n${seen}`)
    seen += new TextDecoder().decode(value)
    const bound = /▸ http:\/\/localhost:(\d+)/.exec(seen)
    if (bound) {
      reader.releaseLock()
      void server.stdout.pipeTo(new WritableStream())
      return Number(bound[1])
    }
  }
}

/** The status a server exits with, within `ms`, else null. */
async function exitWithin(server: Server, ms: number): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))
  const status = await Promise.race([server.exited, late])
  clearTimeout(timer)
  if (status === null) server.kill('SIGKILL')
  return status
}

test('the server refuses a folder with no domain, with the status that says so', async () => {
  const workspace = folder('studio-empty-workspace-')
  // A port the server must never reach: it has to give up before binding.
  const port = 45_999
  const server = serve([workspace, '--port', `${port}`])
  const [status, stderr] = await Promise.all([
    exitWithin(server, 30_000),
    new Response(server.stderr).text(),
  ])
  expect(status).toBe(STUDIO_EXIT.badFolder)
  expect(stderr).toContain('No Astrale domains found')
  expect(stderr).toContain(workspace)
  await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow()
})

test('the server refuses a launch token in its environment, without repeating it', async () => {
  const token = 'an-environment-token-of-at-least-32-characters'
  const server = serve(['--no-project', '--port', '0'], { [STUDIO_TOKEN_ENV]: token })
  const [status, stderr] = await Promise.all([
    exitWithin(server, 30_000),
    new Response(server.stderr).text(),
  ])
  expect(status).toBe(STUDIO_EXIT.tokenMissing)
  expect(stderr).toContain(STUDIO_TOKEN_ENV)
  expect(stderr).not.toContain(token)
})

test('a server started with no Project stops, 0, when its parent closes stdin', async () => {
  const server = serve(['--no-project', '--port', '0', '--parent', 'stdin'])
  const port = await boundPort(server)
  expect((await (await fetch(`http://127.0.0.1:${port}/api/launch`)).json()).project).toBeNull()

  void server.stdin.end()
  expect(await exitWithin(server, 10_000)).toBe(STUDIO_EXIT.stopped)
  await expect(fetch(`http://127.0.0.1:${port}/api/launch`)).rejects.toThrow()
})

test('a server stops, 143, on SIGTERM', async () => {
  const server = serve(['--no-project', '--port', '0'])
  const port = await boundPort(server)
  server.kill('SIGTERM')
  expect(await exitWithin(server, 10_000)).toBe(STUDIO_EXIT.terminated)
  await expect(fetch(`http://127.0.0.1:${port}/api/launch`)).rejects.toThrow()
})

/** A server on the private channel `astrale studio` holds (fd 3): its reports, then its end. */
function serveOnChannel(args: string[], grant?: string) {
  const child = spawn(
    process.execPath,
    [join(import.meta.dir, 'index.ts'), ...args, '--report', '3', '--no-open'],
    {
      env: {
        ...process.env,
        ASTRALE_HOME: folder('studio-server-home-'),
        DOMAIN_STUDIO_CLAUDE_BIN: 'claude',
        DOMAIN_STUDIO_CODEX_BIN: 'codex',
      },
      stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
    },
  )
  const channel = child.stdio[3] as Duplex
  if (grant !== undefined) channel.write(grant)
  const reports: ServerReport[] = []
  let pending = ''
  channel.setEncoding('utf8')
  channel.on('data', (chunk: string) => {
    pending += chunk
    for (let at = pending.indexOf('\n'); at >= 0; at = pending.indexOf('\n')) {
      reports.push(JSON.parse(pending.slice(0, at)) as ServerReport)
      pending = pending.slice(at + 1)
    }
  })
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve))
  let stderr = ''
  child.stderr!.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
  return { child, channel, reports, exited, stderr: () => stderr }
}

/** The status `exited` settles with within `ms`, else 'late' (and the child is killed). */
async function settled(
  served: ReturnType<typeof serveOnChannel>,
  ms: number,
): Promise<number | null | 'late'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const status = await Promise.race([
    served.exited,
    new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), ms))),
  ])
  clearTimeout(timer)
  if (status === 'late') served.child.kill('SIGKILL')
  return status
}

const TOKEN = 'a-channel-token-of-at-least-32-characters'
const PROOF_KEY = 'k'.repeat(43)

test('an embedded server binds only once the grant came on the channel, and hands the bootstrap there', async () => {
  const served = serveOnChannel(
    ['--no-project', '--port', '0', '--embedded'],
    `${JSON.stringify({ grant: { token: TOKEN, proofKey: PROOF_KEY } })}\n`,
  )
  const deadline = Date.now() + 30_000
  while (!served.reports.some((report) => 'indexed' in report) && Date.now() < deadline)
    await Bun.sleep(20)
  const { port } = (served.reports[0] as { bound: { port: number } }).bound
  const indexed = served.reports.find((report) => 'indexed' in report)
  expect(indexed).toEqual({
    indexed: { failed: 0, bootstrap: expect.stringMatching(/^[\w-]{43}$/) },
  })
  // guarded by the token handed on the channel, and by no other
  expect((await fetch(`http://127.0.0.1:${port}/api/launch`)).status).toBe(401)
  const app = await fetch(`http://127.0.0.1:${port}/api/launch`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  })
  expect(await app.json()).toMatchObject({ auth: 'token' })
  served.channel.destroy()
  expect(await settled(served, 10_000)).toBe(STUDIO_EXIT.stopped)
})

test('an embedded server with no grant on the channel binds nothing and exits 5', async () => {
  const cases: [string | undefined, 'end' | 'wait'][] = [
    // the CLI's end closes first
    [undefined, 'end'],
    // a first line that is not a grant, or a grant whose token is not one
    ['not a grant\n', 'wait'],
    [`${JSON.stringify({ grant: { token: 'short', proofKey: PROOF_KEY } })}\n`, 'wait'],
    [`${JSON.stringify({ grant: { token: TOKEN, proofKey: 'short' } })}\n`, 'wait'],
  ]
  for (const [grant, then] of cases) {
    const served = serveOnChannel(['--no-project', '--port', '0', '--embedded'], grant)
    if (then === 'end') served.channel.end()
    expect([grant, await settled(served, 15_000)]).toEqual([grant, STUDIO_EXIT.tokenMissing])
    expect(served.reports).toEqual([])
    expect(served.stderr()).not.toContain(TOKEN)
  }
  // four servers, one after another, each given 15 s to exit
}, 60_000)

test('a server reports its port and its index on the channel, and stops, 0, when the channel closes', async () => {
  const { child, channel, reports, exited } = serveOnChannel(['--no-project', '--port', '0'])
  const deadline = Date.now() + 30_000
  while (!reports.some((report) => 'indexed' in report) && Date.now() < deadline)
    await Bun.sleep(20)
  const bound = reports[0] as { bound: { port: number; pid: number } }
  expect(bound.bound.pid).toBe(child.pid!)
  // the groups the server holds and lets go are told as they come, in among the rest
  const told = reports.filter((report) => !('group' in report))
  expect(told.at(-1)).toEqual({ indexed: { failed: 0 } })
  const port = bound.bound.port
  expect((await fetch(`http://127.0.0.1:${port}/api/ready`)).status).toBe(204)

  // `astrale studio` is gone: the system closes its end
  channel.destroy()
  let timer: ReturnType<typeof setTimeout> | undefined
  const status = await Promise.race([
    exited,
    new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), 10_000))),
  ])
  clearTimeout(timer)
  if (status === 'late') child.kill('SIGKILL')
  expect(status).toBe(STUDIO_EXIT.stopped)
  await expect(fetch(`http://127.0.0.1:${port}/api/launch`)).rejects.toThrow()
})
