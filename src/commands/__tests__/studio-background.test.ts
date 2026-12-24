/**
 * `astrale studio --background`, `status` and `stop` as an agent runs them: the real CLI, from
 * source, each command a process of its own, under a CLI home of the test's. The Studio it starts
 * outlives the command that started it, is reused rather than started twice, and ends with `stop`.
 */
import { STUDIO_EXIT, STUDIO_LAUNCH_ENV } from '@astrale-os/studio/launch'
import { afterEach, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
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
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const astraleEntry = fileURLToPath(new URL('../../../bin/astrale.ts', import.meta.url))
const sdk = fileURLToPath(new URL('../../../node_modules/@astrale-os/sdk', import.meta.url))

const made: string[] = []
const homes: string[] = []
afterEach(() => {
  // whatever a failed test left running ends with it
  for (const home of homes.splice(0)) {
    const dir = join(home, 'studio', 'running')
    for (const name of existsSync(dir) ? readdirSync(dir) : []) {
      if (!name.endsWith('.json')) continue
      const { pid, server } = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      for (const target of [pid, server, server && -server])
        try {
          if (target) process.kill(target, 'SIGKILL')
        } catch {}
    }
  }
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true })
})

function folder(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  made.push(dir)
  return dir
}

/** A Project of one Domain, the real SDK installed. */
function project(): string {
  const root = folder('astrale-studio-background-')
  const files = {
    'astrale.config.ts': `import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain })
`,
    'domain.ts': `import { defineDomain } from '@astrale-os/sdk/domain'
import { schema } from './schema/index.js'
export default defineDomain({ schema, runtime: {} as never })
`,
    'schema/index.ts': 'export const schema = {}\n',
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  mkdirSync(join(root, 'node_modules', '@astrale-os'), { recursive: true })
  symlinkSync(realpathSync(sdk), join(root, 'node_modules', '@astrale-os', 'sdk'), 'dir')
  return root
}

/** A loopback port nothing holds now. */
function freePort(): Promise<number> {
  return new Promise((settle) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => settle(port))
    })
  })
}

/** `astrale <args>` under `home`, run to its end. */
function astrale(
  home: string,
  args: string[],
  cwd = tmpdir(),
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = { ...process.env, ASTRALE_HOME: home, ASTRALE_TELEMETRY: '0' }
  delete env[STUDIO_LAUNCH_ENV]
  const child = spawn(process.execPath, [astraleEntry, ...args], { cwd, env, stdio: 'pipe' })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
  return new Promise((settle) => child.once('close', (code) => settle({ code, stdout, stderr })))
}

/** Wait, a few seconds at most, until `done`. */
async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('not done in time')
    await new Promise((settle) => setTimeout(settle, 50))
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('--background starts one Studio for a Project, reuses it, lists it, and stop ends it', async () => {
  const home = folder('astrale-home-')
  homes.push(home)
  const root = project()
  const port = await freePort()
  const url = `http://localhost:${port}`
  const start = ['studio', 'legacy', root, '--background', '--port', String(port), '--json']

  // two agents ask at once: one starts it, the other waits for it
  const [first, second] = await Promise.all([astrale(home, start), astrale(home, start)])
  expect(first.code).toBe(0)
  expect(second.code).toBe(0)
  const said = [JSON.parse(first.stdout), JSON.parse(second.stdout)]
  const pid = said[0].pid as number
  expect(said.map((one) => one.started).sort()).toEqual([false, true])
  for (const one of said) expect(one).toEqual({ url, project: root, pid, started: one.started })

  // it outlives the command that started it, and answers as the launch its record names
  const record = JSON.parse(readFileSync(join(home, 'studio', 'running', `${pid}.json`), 'utf8'))
  expect(record).toMatchObject({ owner: 'agent', project: root, state: 'ready', port })
  const launch = await (await fetch(`http://127.0.0.1:${port}/api/launch`)).json()
  expect(launch).toMatchObject({ launch: record.launch, pid: record.server, indexed: true })

  // without --json, the URL alone, on one line; from the Project's folder, no path needed
  expect(await astrale(home, ['studio', 'legacy', '--background'], root)).toMatchObject({
    code: 0,
    stdout: `${url}\n`,
  })
  // --at: a link to one place of it, in its stead (--json: beside its URL)
  const at = ['studio', 'legacy', '--background', '--at', 'crm/class/Customer']
  expect(await astrale(home, at, root)).toMatchObject({
    code: 0,
    stdout: `${url}/domain/crm?lens=structure&select=class.Customer\n`,
  })
  expect(JSON.parse((await astrale(home, [...at, '--json'], root)).stdout)).toEqual({
    url,
    link: `${url}/domain/crm?lens=structure&select=class.Customer`,
    project: root,
    pid,
    started: false,
  })

  expect(await astrale(home, ['studio', 'legacy', 'status'])).toMatchObject({
    code: 0,
    stdout: `${basename(root)}  ${url}  ready  unknown\n`,
  })
  const status = await astrale(home, ['studio', 'legacy', 'status', '--json'])
  expect(JSON.parse(status.stdout)).toEqual({
    studios: [
      {
        project: root,
        url,
        owner: 'agent',
        state: 'ready',
        mode: 'unknown',
        pid,
        startedAt: record.startedAt,
      },
    ],
  })

  // what its page shows, said by the page while its events stream is open, is what status says
  const recordOf = () =>
    JSON.parse(readFileSync(join(home, 'studio', 'running', `${pid}.json`), 'utf8'))
  const page = 'a-page-of-this-test'
  const events = new AbortController()
  const stream = await fetch(`http://127.0.0.1:${port}/api/events?page=${page}`, {
    signal: events.signal,
  })
  expect(stream.status).toBe(200)
  // read as a page reads it: a response left unread may be collected, which ends the stream
  const reading = stream.body!.pipeTo(new WritableStream()).catch(() => {})
  const shown = { mode: 'live', instance: 'staging', viewAs: 'Ada', behind: ['crm.example'] }
  const told = await fetch(`http://127.0.0.1:${port}/api/launch/shown`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ page, shown }),
  })
  expect(told.status).toBe(204)
  await until(() => recordOf().shown !== undefined)
  expect(await astrale(home, ['studio', 'legacy', 'status'])).toMatchObject({
    code: 0,
    stdout: `${basename(root)}  ${url}  ready  live staging as Ada · behind: crm.example\n`,
  })
  // the page gone, no page says
  events.abort()
  await reading
  await until(() => recordOf().shown === undefined)

  const stopped = await astrale(home, ['studio', 'legacy', 'stop', '--json'], root)
  expect(stopped.code).toBe(0)
  expect(JSON.parse(stopped.stdout)).toEqual({
    stopped: [{ project: root, url, owner: 'agent', pid }],
  })
  expect(alive(pid)).toBe(false)
  expect(alive(record.server)).toBe(false)
  // nothing left: no record, no output, and nothing to list or to stop
  expect(
    readdirSync(join(home, 'studio', 'running')).filter((name) => !name.endsWith('.lock')),
  ).toEqual([])
  expect(await astrale(home, ['studio', 'legacy', 'status'])).toMatchObject({ code: 0, stdout: '' })
  expect(await astrale(home, ['studio', 'legacy', 'stop', root])).toMatchObject({
    code: 0,
    stdout: '',
  })
}, 90_000)

test('a background Studio that cannot start says why, with the launch’s exit status, and leaves nothing', async () => {
  const home = folder('astrale-home-')
  homes.push(home)
  // a place that names nothing is refused before anything starts
  const nowhere = await astrale(home, [
    'studio',
    'legacy',
    '--background',
    '--at',
    'crm/table/Customer',
  ])
  expect(nowhere.code).toBe(STUDIO_EXIT.usage)
  expect(nowhere.stdout).toBe('')
  expect(existsSync(join(home, 'studio', 'running'))).toBe(false)
  const missing = join(folder('astrale-studio-background-'), 'missing')
  const failed = await astrale(home, ['studio', 'legacy', missing, '--background'])
  expect(failed.code).toBe(STUDIO_EXIT.badFolder)
  expect(failed.stdout).toBe('')
  expect(JSON.parse(failed.stderr.trim().split('\n').at(-1)!)).toMatchObject({
    error: 'FILE_NOT_FOUND',
    message: `Path not found: ${missing}`,
  })
  const running = join(home, 'studio', 'running')
  expect(readdirSync(running).filter((name) => !name.endsWith('.lock'))).toEqual([])
}, 60_000)

test('--background with --embedded is refused: an embedded Studio ends with its app', async () => {
  const home = folder('astrale-home-')
  const refused = await astrale(home, ['studio', '--background', '--embedded'])
  expect(refused.code).toBe(STUDIO_EXIT.usage)
  expect(refused.stdout).toContain('--background cannot be combined with --embedded')
}, 30_000)
