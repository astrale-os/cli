/**
 * `astrale studio --embedded` as a desktop shell runs it: the real command and the real server,
 * the shell played by this test. It passes the token and the launch generation in the
 * environment, reads NDJSON events from stdout and nothing else, loads the page with the one-use
 * bootstrap `ready` hands it, and ends the Studio by closing the pipe it holds on stdin, or by
 * dying. However it ends, nothing it started is left behind.
 */
import { afterEach, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  SESSION_ROUTES,
  STUDIO_BOOTSTRAP_HEADER,
  STUDIO_CONTRACT,
  STUDIO_EVENT_MAX_BYTES,
  STUDIO_EXIT,
  STUDIO_LAUNCH_ENV,
  STUDIO_SESSION_HEADER,
  STUDIO_SESSION_META,
  STUDIO_TOKEN_ENV,
  type StudioLaunchEvent,
  type StudioReady,
} from '../../../studio/shared/contracts/launch'

const studioModule = fileURLToPath(new URL('../studio.ts', import.meta.url))
const assetsModule = fileURLToPath(new URL('../../lib/embedded-assets.ts', import.meta.url))
const invocationModule = fileURLToPath(new URL('../../lib/self-invocation.ts', import.meta.url))
const serverEntry = fileURLToPath(new URL('../../../studio/server/index.ts', import.meta.url))

const TOKEN = 'an-embedding-token-of-at-least-32-characters'
/** Set on every process a launch starts, to find any it left behind. */
const MARKER = 'ASTRALE_STUDIO_EMBEDDING_TEST'

const made: string[] = []
const started: ChildProcess[] = []
afterEach(() => {
  for (const child of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true })
})

interface LaunchArgs {
  path?: string
  opts: Record<string, unknown>
  token?: string
  launch?: string
  /** the app is a shell process of its own between this test and the CLI, killed by the test */
  shell?: boolean
}

/**
 * The command, run as the standalone executable runs it: its own server is the real one, its
 * page a placeholder. Every process it starts carries a marker of its own in its environment.
 */
function launch(args: LaunchArgs) {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'astrale-studio-embedded-')))
  made.push(temporary)
  const dist = join(temporary, 'dist')
  mkdirSync(dist)
  writeFileSync(
    join(dist, 'index.html'),
    '<!doctype html><html><head><title>Domain Studio</title></head></html>',
  )
  const launcher = join(temporary, 'launch.ts')
  writeFileSync(
    launcher,
    `
    import { mock } from 'bun:test'
    mock.module(${JSON.stringify(assetsModule)}, () => ({ materializeEmbeddedAssets: async () => ${JSON.stringify(dist)} }))
    mock.module(${JSON.stringify(invocationModule)}, () => ({ selfInvocation: (args) => ({ file: process.execPath, args: [${JSON.stringify(serverEntry)}, ...args.slice(1)] }) }))
    const { default: command } = await import(${JSON.stringify(studioModule)})
    await command.action(${JSON.stringify(args.path)}, ${JSON.stringify(args.opts)})
  `,
  )
  // the app: holds the CLI's stdin, relays its stdout, and never says goodbye when killed
  const shell = join(temporary, 'shell.ts')
  writeFileSync(
    shell,
    `
    import { spawn } from 'node:child_process'
    const cli = spawn(process.execPath, [${JSON.stringify(launcher)}], { stdio: ['pipe', 'pipe', 'inherit'] })
    cli.stdout.pipe(process.stdout)
    cli.on('exit', (code) => process.exit(code ?? 1))
  `,
  )
  const marker = randomUUID()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ASTRALE_HOME: join(temporary, 'home'),
    ASTRALE_TELEMETRY: '0',
    DOMAIN_STUDIO_CLAUDE_BIN: 'claude',
    DOMAIN_STUDIO_CODEX_BIN: 'codex',
    [MARKER]: marker,
  }
  delete env[STUDIO_TOKEN_ENV]
  delete env[STUDIO_LAUNCH_ENV]
  if (args.token !== undefined) env[STUDIO_TOKEN_ENV] = args.token
  if (args.launch !== undefined) env[STUDIO_LAUNCH_ENV] = args.launch
  const child = spawn(process.execPath, [args.shell ? shell : launcher], {
    cwd: temporary,
    env,
    stdio: [args.shell ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  })
  started.push(child)
  let stdout = ''
  let stderr = ''
  child.stdout!.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
  child.stderr!.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
  const exited = new Promise<number | null>((resolve) =>
    child.once('exit', (code) => resolve(code)),
  )
  return {
    child,
    exited,
    marker,
    stdout: () => stdout,
    stderr: () => stderr,
    /** every event written so far, each line checked to be one event within the bound */
    events: (): StudioLaunchEvent[] =>
      stdout
        .split('\n')
        .slice(0, -1)
        .map((line) => {
          expect(Buffer.byteLength(line)).toBeLessThanOrEqual(STUDIO_EVENT_MAX_BYTES)
          return JSON.parse(line) as StudioLaunchEvent
        }),
  }
}

type Launched = ReturnType<typeof launch>

/** The first event named `name`, once it is written. */
async function eventOf<E extends StudioLaunchEvent['event']>(
  launched: Launched,
  name: E,
): Promise<Extract<StudioLaunchEvent, { event: E }>> {
  const deadline = Date.now() + 40_000
  for (;;) {
    const found = launched.events().find((event) => event.event === name)
    if (found) return found as Extract<StudioLaunchEvent, { event: E }>
    if (launched.child.exitCode !== null)
      throw new Error(`exited ${launched.child.exitCode}\n${launched.stdout()}${launched.stderr()}`)
    if (Date.now() > deadline)
      throw new Error(`no ${name}\n${launched.stdout()}${launched.stderr()}`)
    await Bun.sleep(25)
  }
}

/** Within `ms`, `pid` is no longer a process. */
async function gone(pid: number, ms = 10_000): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await Bun.sleep(50)
  }
  return false
}

/** The processes that carry this launch's marker in their environment. */
function marked(marker: string): number[] {
  const tag = `${MARKER}=${marker}`
  if (process.platform === 'linux')
    return readdirSync('/proc')
      .filter((entry) => /^\d+$/.test(entry))
      .filter((pid) => {
        try {
          return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(tag)
        } catch {
          return false
        }
      })
      .map(Number)
  return Bun.spawnSync(['ps', '-E', '-ax', '-ww', '-o', 'pid=,command='])
    .stdout.toString()
    .split('\n')
    .filter((line) => line.includes(tag))
    .map((line) => Number(line.trim().split(/\s+/)[0]))
}

/** Within `ms`, no process of this launch is left. */
async function nothingLeft(marker: string, ms = 10_000): Promise<number[]> {
  const deadline = Date.now() + ms
  let left = marked(marker)
  while (left.length > 0 && Date.now() < deadline) {
    await Bun.sleep(100)
    left = marked(marker)
  }
  return left
}

const bearer = { authorization: `Bearer ${TOKEN}` }

/** What the app's webview does: the document, loaded with a bootstrap. */
async function loadPage(url: string, bootstrap: string) {
  const page = await fetch(`${url}/`, { headers: { [STUDIO_BOOTSTRAP_HEADER]: bootstrap } })
  const html = await page.text()
  const session = new RegExp(`<meta name="${STUDIO_SESSION_META}" content="([^"]+)">`).exec(
    html,
  )?.[1]
  return { page, html, session }
}

test('an embedded Studio speaks its events in order, fenced by its launch, answers only its credentials, and ends with its stdin', async () => {
  const studio = launch({ opts: { embedded: true }, token: TOKEN, launch: 'desktop-7' })
  const ready = (await eventOf(studio, 'ready')) as StudioReady & { launch: string }
  expect(ready).toEqual({
    event: 'ready',
    launch: 'desktop-7',
    contract: STUDIO_CONTRACT,
    url: `http://127.0.0.1:${ready.port}`,
    port: expect.any(Number),
    pid: studio.child.pid!,
    server: expect.any(Number),
    mode: 'prod',
    workspace: null,
    failed: 0,
    bootstrap: expect.any(String),
  })
  const sequence = studio.events()
  // hello first, from this CLI, then the start, then the bound port, then ready
  expect(sequence[0]).toMatchObject({
    event: 'hello',
    launch: 'desktop-7',
    contract: STUDIO_CONTRACT,
    pid: studio.child.pid!,
  })
  expect(sequence.every((event) => event.launch === 'desktop-7')).toBe(true)
  const names = sequence.map((event) => event.event)
  expect(names.indexOf('listening')).toBeGreaterThan(0)
  expect(names.indexOf('listening')).toBeLessThan(names.indexOf('ready'))
  expect(sequence.find((event) => event.event === 'listening')).toMatchObject({
    url: ready.url,
    port: ready.port,
    server: ready.server,
  })

  // the server never received the token on its command line
  const argv = Bun.spawnSync(['ps', '-o', 'args=', '-p', String(ready.server)]).stdout.toString()
  expect(argv).toContain('--no-project')
  expect(argv).not.toContain(TOKEN)

  // the token, never anything less
  expect((await fetch(`${ready.url}/api/launch`)).status).toBe(401)
  const state = await (await fetch(`${ready.url}/api/launch`, { headers: bearer })).json()
  expect(state).toMatchObject({
    contract: STUDIO_CONTRACT,
    launch: 'desktop-7',
    pid: ready.server,
    project: null,
    auth: 'token',
  })

  // the webview loads the page with the bootstrap, once
  const { page, session } = await loadPage(ready.url, ready.bootstrap!)
  expect(page.headers.get('cache-control')).toBe('no-store')
  expect(session).toBeString()
  expect((await loadPage(ready.url, ready.bootstrap!)).page.status).toBe(401)
  const own = { [STUDIO_SESSION_HEADER]: session! }
  const events = await fetch(`${ready.url}/api/events`, { headers: own })
  expect(events.headers.get('content-type')).toBe('text/event-stream')
  await events.body!.cancel()
  // with no Project open, only what opens one answers
  expect((await fetch(`${ready.url}/api/workspace`, { headers: own })).status).toBe(409)

  // the page says it has drawn: the app hears `rendered`
  expect(
    (await fetch(`${ready.url}${SESSION_ROUTES.rendered}`, { method: 'POST', headers: own }))
      .status,
  ).toBe(204)
  expect(await eventOf(studio, 'rendered')).toEqual({ event: 'rendered', launch: 'desktop-7' })

  // the app closes the pipe it holds: the Studio ends, 0, its server with it
  studio.child.stdin!.end()
  expect(await studio.exited).toBe(STUDIO_EXIT.stopped)
  expect(await gone(ready.server)).toBe(true)
  expect(await nothingLeft(studio.marker)).toEqual([])
  // and stdout held the events alone, from first to last
  expect(studio.stdout().endsWith('\n')).toBe(true)
  expect(studio.events().length).toBe(studio.stdout().split('\n').length - 1)
}, 60_000)

test('a shell killed outright leaves nothing behind', async () => {
  const studio = launch({ opts: { embedded: true }, token: TOKEN, shell: true })
  const ready = await eventOf(studio, 'ready')
  expect(marked(studio.marker)).toContain(ready.server)
  // the app dies: nothing of it can say goodbye; the pipe it held on the CLI's stdin closes
  studio.child.kill('SIGKILL')
  expect(await nothingLeft(studio.marker)).toEqual([])
  await expect(fetch(`${ready.url}/api/launch`, { headers: bearer })).rejects.toThrow()
}, 60_000)

test('a CLI killed outright leaves no server behind', async () => {
  const studio = launch({ opts: { embedded: true }, token: TOKEN })
  const ready = await eventOf(studio, 'ready')
  studio.child.kill('SIGKILL')
  expect(await gone(ready.server)).toBe(true)
  expect(await nothingLeft(studio.marker)).toEqual([])
}, 60_000)

test('a CLI killed before ready leaves no server behind', async () => {
  const studio = launch({ opts: { embedded: true }, token: TOKEN })
  const listening = await eventOf(studio, 'listening')
  if (studio.events().some((event) => event.event === 'ready'))
    console.warn('ready came with listening: the kill lands after it')
  studio.child.kill('SIGKILL')
  expect(await gone(listening.server)).toBe(true)
  expect(await nothingLeft(studio.marker)).toEqual([])
}, 60_000)

test('SIGTERM stops an embedded Studio with 143', async () => {
  const studio = launch({ opts: { embedded: true }, token: TOKEN })
  const ready = await eventOf(studio, 'ready')
  studio.child.kill('SIGTERM')
  expect(await studio.exited).toBe(STUDIO_EXIT.terminated)
  expect(await gone(ready.server)).toBe(true)
}, 60_000)

test('--json writes the events alone on stdout, with no token, no bootstrap and a launch of its own', async () => {
  const studio = launch({ opts: { json: true } })
  const ready = await eventOf(studio, 'ready')
  expect(ready).toMatchObject({ event: 'ready', workspace: null, mode: 'prod' })
  expect(ready).not.toHaveProperty('bootstrap')
  expect(ready.launch).toMatch(/^[0-9a-f-]{36}$/)
  expect(await (await fetch(`${ready.url}/api/launch`)).json()).toMatchObject({
    auth: 'none',
    launch: ready.launch,
  })
  studio.child.kill('SIGTERM')
  await studio.exited
  expect(studio.events().every((event) => event.launch === ready.launch)).toBe(true)
}, 60_000)

test('the launch refusals say hello, then one coded error, and exit with the status the contract names', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'astrale-studio-no-project-'))
  made.push(empty)
  const cases: (LaunchArgs & { exit: number; code: string })[] = [
    { opts: { embedded: true }, exit: STUDIO_EXIT.tokenMissing, code: 'STUDIO_TOKEN_MISSING' },
    {
      opts: { embedded: true },
      token: 'short',
      exit: STUDIO_EXIT.tokenMissing,
      code: 'STUDIO_TOKEN_MISSING',
    },
    ...(['open', 'dev', 'install'] as const).map((flag) => ({
      opts: { embedded: true, [flag]: true },
      token: TOKEN,
      exit: STUDIO_EXIT.usage,
      code: 'INVALID_FLAG',
    })),
    {
      opts: { embedded: true },
      token: TOKEN,
      launch: 'not a generation',
      exit: STUDIO_EXIT.usage,
      code: 'INVALID_FLAG',
    },
    {
      opts: { embedded: true },
      token: TOKEN,
      path: '/no/such/folder',
      exit: STUDIO_EXIT.badFolder,
      code: 'FILE_NOT_FOUND',
    },
    {
      opts: { embedded: true },
      token: TOKEN,
      path: empty,
      exit: STUDIO_EXIT.badFolder,
      code: 'STUDIO_NO_PROJECT',
    },
  ]
  await Promise.all(
    cases.map(async (refused) => {
      const studio = launch(refused)
      expect([refused.opts, await studio.exited]).toEqual([refused.opts, refused.exit])
      // the start may have begun: progress, never listening or ready
      const [hello, error, ...rest] = studio.events().filter((event) => event.event !== 'progress')
      expect(hello).toMatchObject({ event: 'hello', contract: STUDIO_CONTRACT })
      expect(error).toMatchObject({
        event: 'error',
        code: refused.code,
        exit: refused.exit,
        launch: hello!.launch,
      })
      expect(rest).toEqual([])
      if (refused.launch === undefined) return
      // a generation refused is never echoed
      expect(studio.stdout()).not.toContain(refused.launch)
    }),
  )
}, 90_000)
