/**
 * `astrale studio --embedded` as a desktop shell runs it: the real command and the real server,
 * the shell played by this test. It writes the token as the first line on the CLI's stdin and
 * holds the pipe, names the launch generation in the environment, reads NDJSON events from stdout
 * and nothing else, loads the page with the one-use bootstrap `ready` hands it, shows its window
 * on `committed`, and ends the Studio by closing the pipe it holds on stdin, or by dying. However
 * it ends, and whatever dies first, nothing it started is left behind.
 */
import { afterEach, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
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
  STUDIO_LAUNCH_BUDGET,
  STUDIO_LAUNCH_ENV,
  STUDIO_SESSION_HEADER,
  STUDIO_SESSION_META,
  type StudioLaunchEvent,
  type StudioReady,
  type StudioWorkspace,
} from '../../../studio/shared/contracts/launch'

const studioModule = fileURLToPath(new URL('../studio.ts', import.meta.url))
const assetsModule = fileURLToPath(new URL('../../lib/embedded-assets.ts', import.meta.url))
const invocationModule = fileURLToPath(new URL('../../lib/self-invocation.ts', import.meta.url))
const dependenciesModule = fileURLToPath(new URL('../studio-dependencies.ts', import.meta.url))
const serverEntry = fileURLToPath(new URL('../../../studio/server/index.ts', import.meta.url))
const astraleEntry = fileURLToPath(new URL('../../../bin/astrale.ts', import.meta.url))
const sdk = fileURLToPath(new URL('../../../node_modules/@astrale-os/sdk', import.meta.url))

const TOKEN = 'an-embedding-token-of-at-least-32-characters'
/** Set on every process a launch starts, to find any it left behind. */
const MARKER = 'ASTRALE_STUDIO_EMBEDDING_TEST'

const made: string[] = []
const started: ChildProcess[] = []
afterEach(() => {
  for (const child of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true })
})

/** `text` with this launch's secrets out: what a failure may print. */
const redacted = (text: string): string =>
  text
    .replaceAll(TOKEN, '<token>')
    .replace(/("bootstrap":")[A-Za-z0-9_-]{43}"/g, '$1<bootstrap>"')
    .replace(/(content=")[A-Za-z0-9_-]{43}"/g, '$1<session>"')

interface LaunchArgs {
  path?: string
  opts: Record<string, unknown>
  /** written as the first line on the CLI's stdin, as an app hands it */
  token?: string
  launch?: string
  /** the app is a shell process of its own between this test and the CLI, killed by the test */
  shell?: boolean
  /** stdin ends right after the token, if any: the app is gone before it began */
  endStdin?: boolean
  /** the asset copy never ends; this file is written once it began */
  holdAssets?: string
  /** the server's proof never comes; this file is written once it was asked */
  holdProof?: string
  /** written once the CLI checks the Domains' dependencies itself, which it then does as it would */
  dependenciesChecked?: string
}

/**
 * The process the command runs in. Its source is fixed: what one launch sets (the modules it
 * mocks, its paths, the command's arguments) it reads from the `launch.json` written beside it,
 * so no value is ever written into code.
 */
const LAUNCHER = `
    import { mock } from 'bun:test'
    import { readFileSync, writeFileSync } from 'node:fs'
    const launch = JSON.parse(readFileSync(new URL('./launch.json', import.meta.url), 'utf8'))
    // the CLI the server runs its islands with is the real one
    process.argv[1] = launch.astraleEntry
    const { holdAssets, holdProof, dependenciesChecked } = launch
    if (dependenciesChecked) {
      const real = { ...(await import(launch.dependenciesModule)) }
      mock.module(launch.dependenciesModule, () => ({
        ...real,
        prepareDependencies: (...given) => {
          writeFileSync(dependenciesChecked, '')
          return real.prepareDependencies(...given)
        },
      }))
    }
    mock.module(launch.assetsModule, () => ({
      materializeEmbeddedAssets: async () => {
        if (holdAssets) {
          writeFileSync(holdAssets, '')
          await new Promise((resolve) => setTimeout(resolve, 600_000))
        }
        return launch.dist
      },
    }))
    mock.module(launch.invocationModule, () => ({ selfInvocation: (args) => ({ file: process.execPath, args: [launch.serverEntry, ...args.slice(1)] }) }))
    if (holdProof) {
      const real = globalThis.fetch
      globalThis.fetch = (input, init) => {
        if (!String(input instanceof Request ? input.url : input).includes(launch.proofRoute))
          return real(input, init)
        writeFileSync(holdProof, '')
        return new Promise((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true }),
        )
      }
    }
    const { default: command } = await import(launch.studioModule)
    await command.action(launch.path, launch.opts)
  `

/**
 * The app: relays the token to the CLI's stdin and holds it, relays its stdout, and never says
 * goodbye when killed. The launcher it starts is the one beside it.
 */
const SHELL = `
    import { spawn } from 'node:child_process'
    import { fileURLToPath } from 'node:url'
    const launcher = fileURLToPath(new URL('./launch.ts', import.meta.url))
    const cli = spawn(process.execPath, [launcher], { stdio: ['pipe', 'pipe', 'inherit'] })
    process.stdin.pipe(cli.stdin)
    cli.stdout.pipe(process.stdout)
    cli.on('exit', (code) => process.exit(code ?? 1))
  `

/**
 * The command, run as the standalone executable runs it: its own server is the real one, its
 * page a placeholder, its islands the real CLI's. Every process it starts carries a marker of its
 * own in its environment.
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
  writeFileSync(
    join(temporary, 'launch.json'),
    JSON.stringify({
      astraleEntry,
      holdAssets: args.holdAssets ?? null,
      holdProof: args.holdProof ?? null,
      dependenciesChecked: args.dependenciesChecked ?? null,
      dependenciesModule,
      assetsModule,
      dist,
      invocationModule,
      serverEntry,
      proofRoute: SESSION_ROUTES.proof,
      studioModule,
      path: args.path,
      opts: args.opts,
    }),
  )
  const launcher = join(temporary, 'launch.ts')
  writeFileSync(launcher, LAUNCHER)
  const shell = join(temporary, 'shell.ts')
  writeFileSync(shell, SHELL)
  const marker = randomUUID()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ASTRALE_HOME: join(temporary, 'home'),
    ASTRALE_TELEMETRY: '0',
    DOMAIN_STUDIO_CLAUDE_BIN: 'claude',
    DOMAIN_STUDIO_CODEX_BIN: 'codex',
    [MARKER]: marker,
  }
  delete env[STUDIO_LAUNCH_ENV]
  if (args.launch !== undefined) env[STUDIO_LAUNCH_ENV] = args.launch
  const child = spawn(process.execPath, [args.shell ? shell : launcher], {
    cwd: temporary,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  started.push(child)
  if (args.token !== undefined) child.stdin!.write(`${args.token}\n`)
  if (args.endStdin) child.stdin!.end()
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
    /** the CLI home the launch runs under */
    home: env.ASTRALE_HOME!,
    stdout: () => stdout,
    stderr: () => stderr,
    /** what a failure prints: stdout and stderr, the secrets out */
    said: () => redacted(`${stdout}${stderr}`),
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

/** A Project of one Domain, the real SDK installed, whose Schema module is `schema(root)`. */
function projectOf(schema: (root: string) => string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'astrale-studio-project-')))
  made.push(root)
  const files = {
    'astrale.config.ts': `import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain })
`,
    'domain.ts': `import { defineDomain } from '@astrale-os/sdk/domain'
import { schema } from './schema/index.js'
export default defineDomain({ schema, runtime: {} as never })
`,
    'schema/index.ts': schema(root),
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  mkdirSync(join(root, 'node_modules', '@astrale-os'), { recursive: true })
  symlinkSync(realpathSync(sdk), join(root, 'node_modules', '@astrale-os', 'sdk'), 'dir')
  return root
}

/**
 * A Project whose one Domain's Schema never finishes loading: the extractor that reads it writes
 * its pid to `extracting`, then blocks. Work the server holds, long before it is ready.
 */
function barrierProject(): { root: string; extracting: string } {
  let extracting = ''
  const root = projectOf((folder) => {
    extracting = join(folder, 'extracting')
    return `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(extracting)}, String(process.pid))
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600_000)
export const schema = {}
`
  })
  return { root, extracting }
}

/** Within `ms`, `file` exists. */
async function appears(file: string, ms = 40_000): Promise<boolean> {
  const deadline = Date.now() + ms
  while (!existsSync(file) && Date.now() < deadline) await Bun.sleep(25)
  return existsSync(file)
}

/** The environment `pid` was started with, as the system shows it to an inspector. */
function environmentOf(pid: number): string {
  if (process.platform === 'linux') return readFileSync(`/proc/${pid}/environ`, 'utf8')
  return Bun.spawnSync(['ps', '-E', '-ww', '-o', 'command=', '-p', String(pid)]).stdout.toString()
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
      throw new Error(`exited ${launched.child.exitCode}\n${launched.said()}`)
    if (Date.now() > deadline) throw new Error(`no ${name}\n${launched.said()}`)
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
async function loadPage(url: string, bootstrap: string, path = '/') {
  const page = await fetch(`${url}${path}`, { headers: { [STUDIO_BOOTSTRAP_HEADER]: bootstrap } })
  const html = await page.text()
  const session = new RegExp(`<meta name="${STUDIO_SESSION_META}" content="([^"]+)">`).exec(
    html,
  )?.[1]
  return { page, html, session }
}

test('an embedded Studio takes its token on stdin, speaks its events in order, answers only its credentials, and ends with its stdin', async () => {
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
    bootstrap: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
  })
  // the CLI records the Studio as the desktop app's, as `astrale studio status` lists it
  const record = join(studio.home, 'studio', 'running', `${studio.child.pid}.json`)
  expect(JSON.parse(readFileSync(record, 'utf8'))).toMatchObject({
    owner: 'desktop',
    launch: 'desktop-7',
    project: null,
    state: 'ready',
    port: ready.port,
    server: ready.server,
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

  // the token is in no process's command line or environment: not the CLI's, not the server's
  for (const pid of [studio.child.pid!, ready.server]) {
    const argv = Bun.spawnSync(['ps', '-ww', '-o', 'args=', '-p', String(pid)]).stdout.toString()
    expect(argv).not.toContain(TOKEN)
    const env = environmentOf(pid)
    // the inspector does show what an environment holds
    expect(env).toContain(studio.marker)
    expect(env).not.toContain(TOKEN)
  }

  // the server proves itself to a fresh challenge, with no credential; the proof is not a secret
  const challenge = 'c'.repeat(32)
  expect((await fetch(`${ready.url}${SESSION_ROUTES.proof}`)).status).toBe(400)
  const proved = await fetch(`${ready.url}${SESSION_ROUTES.proof}`, {
    headers: { 'x-astrale-studio-challenge': challenge },
  })
  expect(proved.headers.get('cache-control')).toBe('no-store')
  expect(await proved.json()).toEqual({
    contract: STUDIO_CONTRACT,
    launch: 'desktop-7',
    pid: ready.server,
    port: ready.port,
    indexed: true,
    auth: 'token',
    proof: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
  })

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

  // a bootstrap is spent by the entry document alone: not by another path, nor by a fetch
  expect((await loadPage(ready.url, ready.bootstrap!, '/index.html')).session).toBeUndefined()
  const fetched = await fetch(`${ready.url}/`, {
    headers: { [STUDIO_BOOTSTRAP_HEADER]: ready.bootstrap!, 'sec-fetch-dest': 'empty' },
  })
  expect(await fetched.text()).not.toContain(STUDIO_SESSION_META)
  // the webview loads the page with it, once
  const { page, session } = await loadPage(ready.url, ready.bootstrap!)
  expect(page.headers.get('cache-control')).toBe('no-store')
  expect(session).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect((await loadPage(ready.url, ready.bootstrap!)).page.status).toBe(401)
  const own = { [STUDIO_SESSION_HEADER]: session! }
  const events = await fetch(`${ready.url}/api/events`, { headers: own })
  expect(events.headers.get('content-type')).toBe('text/event-stream')
  await events.body!.cancel()
  // with no Project open, only what opens one answers
  expect((await fetch(`${ready.url}/api/project/domains`, { headers: own })).status).toBe(409)

  // the page committed its first screen: the app hears `committed`, and shows its window
  const post = (route: string, headers: Record<string, string>) =>
    fetch(`${ready.url}${route}`, { method: 'POST', headers })
  expect((await post(SESSION_ROUTES.committed, {})).status).toBe(401)
  expect((await post(SESSION_ROUTES.committed, own)).status).toBe(204)
  expect(await eventOf(studio, 'committed')).toEqual({ event: 'committed', launch: 'desktop-7' })
  // then it painted: `rendered`, telemetry alone
  expect((await post(SESSION_ROUTES.rendered, own)).status).toBe(204)
  expect(await eventOf(studio, 'rendered')).toEqual({ event: 'rendered', launch: 'desktop-7' })

  // the app closes the pipe it holds: the Studio ends, 0, its server with it
  studio.child.stdin!.end()
  expect(await studio.exited).toBe(STUDIO_EXIT.stopped)
  expect(await gone(ready.server)).toBe(true)
  expect(await nothingLeft(studio.marker)).toEqual([])
  expect(existsSync(record)).toBe(false)
  // and stdout held the events alone, from first to last, no secret but the bootstrap in ready
  expect(studio.stdout().endsWith('\n')).toBe(true)
  expect(studio.events().length).toBe(studio.stdout().split('\n').length - 1)
  expect(studio.stdout()).not.toContain(TOKEN)
  expect(studio.stdout()).not.toContain(session!)
  expect(studio.stderr()).not.toContain(TOKEN)
  expect(studio.stderr()).not.toContain(ready.bootstrap!)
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

test('a CLI killed while its server still indexes leaves neither the server nor its work behind', async () => {
  const project = barrierProject()
  const studio = launch({ opts: { embedded: true }, token: TOKEN, path: project.root })
  // the server is bound and indexing, and will not be ready: the kill lands before ready
  const listening = await eventOf(studio, 'listening')
  expect(await appears(project.extracting)).toBe(true)
  const extractor = Number(readFileSync(project.extracting, 'utf8'))
  // the work is a process of its own, not the server's thread
  expect([studio.child.pid, listening.server]).not.toContain(extractor)
  expect(studio.events().some((event) => event.event === 'ready')).toBe(false)
  studio.child.kill('SIGKILL')
  expect(await gone(listening.server)).toBe(true)
  expect(await gone(extractor)).toBe(true)
  expect(await nothingLeft(studio.marker)).toEqual([])
}, 60_000)

test('a server killed outright: the CLI puts down the work it held, says so, and exits 1', async () => {
  const project = barrierProject()
  const studio = launch({ opts: { embedded: true }, token: TOKEN, path: project.root })
  const listening = await eventOf(studio, 'listening')
  expect(await appears(project.extracting)).toBe(true)
  const extractor = Number(readFileSync(project.extracting, 'utf8'))
  // the work is a process of its own, not the server's thread
  expect([studio.child.pid, listening.server]).not.toContain(extractor)
  // nothing of the server can put its work down: SIGKILL
  process.kill(listening.server, 'SIGKILL')
  expect(await studio.exited).toBe(STUDIO_EXIT.failed)
  expect(await gone(extractor)).toBe(true)
  expect(await nothingLeft(studio.marker)).toEqual([])
  const last = studio.events().at(-1)
  expect(last).toMatchObject({ event: 'error', exit: STUDIO_EXIT.failed })
  expect(studio.events().some((event) => event.event === 'ready')).toBe(false)
}, 60_000)

test('SIGTERM stops an embedded Studio with 143', async () => {
  const studio = launch({ opts: { embedded: true }, token: TOKEN })
  const ready = await eventOf(studio, 'ready')
  studio.child.kill('SIGTERM')
  expect(await studio.exited).toBe(STUDIO_EXIT.terminated)
  expect(await gone(ready.server)).toBe(true)
  expect(studio.events().some((event) => event.event === 'error')).toBe(false)
}, 60_000)

test('a stop while the assets are copied or the server proves itself is a stop, never a failure', async () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'astrale-studio-holds-')))
  made.push(scratch)
  const cases = [
    { hold: 'holdAssets', stop: 'eof', exit: STUDIO_EXIT.stopped },
    { hold: 'holdAssets', stop: 'SIGTERM', exit: STUDIO_EXIT.terminated },
    { hold: 'holdProof', stop: 'eof', exit: STUDIO_EXIT.stopped },
    { hold: 'holdProof', stop: 'SIGTERM', exit: STUDIO_EXIT.terminated },
  ] as const
  await Promise.all(
    cases.map(async ({ hold, stop, exit }, at) => {
      const held = join(scratch, `held-${at}`)
      const studio = launch({ opts: { embedded: true }, token: TOKEN, [hold]: held })
      expect(await appears(held)).toBe(true)
      if (stop === 'eof') studio.child.stdin!.end()
      else studio.child.kill(stop)
      expect([hold, stop, await studio.exited]).toEqual([hold, stop, exit])
      const names = studio.events().map((event) => event.event)
      expect(names).not.toContain('error')
      expect(names).not.toContain('ready')
      // the proof is asked of a bound server; the assets come before any
      expect(names.includes('listening')).toBe(hold === 'holdProof')
      expect(await nothingLeft(studio.marker)).toEqual([])
    }),
  )
}, 90_000)

test('--json prints the descriptor alone on stdout: no events, no token, no bootstrap', async () => {
  const studio = launch({ opts: { json: true } })
  const deadline = Date.now() + 40_000
  while (!studio.stdout().trimEnd().endsWith('}') && Date.now() < deadline) await Bun.sleep(25)
  const descriptor = JSON.parse(studio.stdout()) as Record<string, unknown>
  expect(descriptor).toEqual({
    url: `http://localhost:${Number(descriptor.port)}`,
    port: expect.any(Number),
    mode: 'prod',
    workspace: null,
  })
  expect(studio.stdout()).not.toContain('bootstrap')
  const state = await fetch(`http://127.0.0.1:${Number(descriptor.port)}/api/launch`)
  expect(await state.json()).toMatchObject({ auth: 'none', indexed: true })
  studio.child.kill('SIGTERM')
  expect(await studio.exited).toBe(STUDIO_EXIT.terminated)
}, 60_000)

test("an embedded Studio starts its server first: the CLI checks no dependency, the Studio says each Domain's", async () => {
  const root = projectOf(() => 'export const schema = {}\n')
  const checked = join(root, 'checked')
  const studio = launch({
    path: root,
    opts: { embedded: true },
    token: TOKEN,
    dependenciesChecked: checked,
  })
  const ready = (await eventOf(studio, 'ready')) as StudioReady
  expect(existsSync(checked)).toBe(false)
  // the facts come from the Studio's own read, for the app to show
  const read = await fetch(`${ready.url}/api/project/domains`, { headers: bearer })
  const domains = (await read.json()) as { dependencies?: { status?: unknown } }[]
  expect(domains.map((domain) => typeof domain.dependencies?.status)).toEqual(['string'])
  studio.child.stdin!.end()
  expect(await studio.exited).toBe(STUDIO_EXIT.stopped)

  // a terminal's Studio still checks them before it starts, and its descriptor says them
  const terminal = launch({ path: root, opts: { json: true }, dependenciesChecked: checked })
  const deadline = Date.now() + 40_000
  while (!terminal.stdout().trimEnd().endsWith('}') && Date.now() < deadline) await Bun.sleep(25)
  expect(existsSync(checked)).toBe(true)
  expect(JSON.parse(terminal.stdout())).toMatchObject({ dependencies: [{ root }] })
  terminal.child.kill('SIGTERM')
  expect(await terminal.exited).toBe(STUDIO_EXIT.terminated)
}, 90_000)

test('the app hears each Project the Studio opens, and asks for its close before it ends the launch', async () => {
  const first = projectOf(() => 'export const schema = {}\n')
  const second = projectOf(() => 'export const schema = {}\n')
  const studio = launch({ opts: { embedded: true }, token: TOKEN, launch: 'desktop-8' })
  const ready = (await eventOf(studio, 'ready')) as StudioReady
  expect(ready.workspace).toBeNull()
  // the budget the app's own watchdog allows at least
  expect(studio.events()[0]).toMatchObject({ event: 'hello', budget: STUDIO_LAUNCH_BUDGET })
  const app = (path: string, method: string, body?: unknown) =>
    fetch(`${ready.url}${path}`, {
      method,
      headers: { ...bearer, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  // a Project opened through the API, whoever asks: the app hears it on its channel
  const opened = await app('/api/project/open', 'POST', { path: first })
  expect(await opened.json()).toMatchObject({ ok: true, root: first })
  expect(await eventOf(studio, 'workspace')).toEqual({
    event: 'workspace',
    launch: 'desktop-8',
    workspace: first,
  })
  expect(await (await app('/api/launch', 'GET')).json()).toMatchObject({ project: first })

  // nothing is under way: the close is granted at once, and holds new work off
  const close = await app(SESSION_ROUTES.close, 'POST')
  expect(close.status).toBe(200)
  expect(await close.json()).toEqual({ closing: true, work: [] })
  expect(await (await app('/api/project/open', 'POST', { path: second })).json()).toEqual({
    ok: false,
    error: expect.stringContaining('closing this Studio'),
  })
  // taken back: the Studio goes on, and the app hears the next Project too
  expect((await app(SESSION_ROUTES.close, 'DELETE')).status).toBe(204)
  expect(await (await app('/api/project/open', 'POST', { path: second })).json()).toMatchObject({
    ok: true,
    root: second,
  })
  const deadline = Date.now() + 10_000
  const heard = () =>
    studio
      .events()
      .filter((event) => event.event === 'workspace')
      .map((event) => (event as StudioWorkspace).workspace)
  while (heard().length < 2 && Date.now() < deadline) await Bun.sleep(25)
  expect(heard()).toEqual([first, second])

  studio.child.stdin!.end()
  expect(await studio.exited).toBe(STUDIO_EXIT.stopped)
  expect(await nothingLeft(studio.marker)).toEqual([])
}, 90_000)

test('the launch refusals say hello, then one coded error without a secret, and exit with the status the contract names', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'astrale-studio-no-project-'))
  made.push(empty)
  const cases: (LaunchArgs & { exit: number; code: string })[] = [
    // no token line: stdin ends first
    {
      opts: { embedded: true },
      endStdin: true,
      exit: STUDIO_EXIT.tokenMissing,
      code: 'STUDIO_TOKEN_MISSING',
    },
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
      const label = JSON.stringify([refused.opts, refused.token])
      expect([label, await studio.exited]).toEqual([label, refused.exit])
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
      // a secret refused or not, and a generation refused, are never echoed
      for (const secret of [TOKEN, refused.token, refused.launch])
        if (secret !== undefined && secret.length > 8) {
          expect(studio.stdout()).not.toContain(secret)
          expect(studio.stderr()).not.toContain(secret)
        }
    }),
  )
}, 90_000)

test('arguments the command line itself refuses are an embedded refusal too: hello, then INVALID_FLAG, exit 2', async () => {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'astrale-studio-argv-')))
  made.push(temporary)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ASTRALE_HOME: join(temporary, 'home'),
    ASTRALE_TELEMETRY: '0',
    [STUDIO_LAUNCH_ENV]: 'desktop-8',
  }
  const cli = Bun.spawnSync([process.execPath, astraleEntry, 'studio', '--embedded', '--port'], {
    cwd: temporary,
    env,
    stdin: new TextEncoder().encode(`${TOKEN}\n`),
  })
  expect(cli.exitCode).toBe(STUDIO_EXIT.usage)
  const events = cli.stdout
    .toString()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as StudioLaunchEvent)
  expect(events).toEqual([
    expect.objectContaining({ event: 'hello', launch: 'desktop-8', contract: STUDIO_CONTRACT }),
    expect.objectContaining({
      event: 'error',
      launch: 'desktop-8',
      code: 'INVALID_FLAG',
      exit: STUDIO_EXIT.usage,
    }),
  ])
  expect((events[1] as { message: string }).message).not.toStartWith('error:')
}, 30_000)
