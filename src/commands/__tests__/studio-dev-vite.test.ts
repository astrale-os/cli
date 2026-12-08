import { expect, test } from 'bun:test'
/**
 * Regression guard: `astrale studio --dev` takes for its own Vite only the one it started. Two dev
 * Studios started together race for the same Vite port: the loser exits (`--strictPort`) while the
 * winner answers on that port, and the launch used to take that answer for its own Vite, then stop
 * everything once its own had exited, killing a server that was still indexing (exit 137).
 */
import { type ChildProcess, spawn } from 'node:child_process'

import { startOwnVite, VITE_LAUNCH_PATH } from '../studio'

/** A stand-in Vite: binds `port` after `delayMs` and answers the launch path with its value. */
const FAKE_VITE = `
setTimeout(() => {
  Bun.serve({
    port: Number(process.env.PORT),
    hostname: '127.0.0.1',
    fetch: (request) =>
      new URL(request.url).pathname === ${JSON.stringify(VITE_LAUNCH_PATH)}
        ? new Response(process.env.LAUNCH)
        : new Response('<html></html>'),
  })
}, Number(process.env.DELAY))
`

function fakeVite(delayMs = 0) {
  const started: ChildProcess[] = []
  const start = (port: number, launch: string) => {
    const child = spawn(process.execPath, ['-e', FAKE_VITE], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, PORT: String(port), LAUNCH: launch, DELAY: String(delayMs) },
    })
    started.push(child)
    return child
  }
  return { start, started }
}

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const port = server.port!
  server.stop(true)
  return port
}

const gone = (child: ChildProcess) =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise<void>((resolve) => child.once('exit', () => resolve()))

/** Another Studio's Vite, on the port this launch was handed first. */
function otherVite() {
  return Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) =>
      new Response(new URL(request.url).pathname === VITE_LAUNCH_PATH ? 'another launch' : 'ok'),
  })
}

test('a port another Studio’s Vite answers is not taken for this launch’s: it starts on the next', async () => {
  const other = otherVite()
  const next = freePort()
  const ports = [other.port!, next]
  const vite = fakeVite()
  try {
    const started = await startOwnVite({
      pickPort: async () => ports.shift()!,
      start: vite.start,
      stop: new AbortController().signal,
    })
    if (typeof started !== 'object') throw new Error(`expected a Vite, got ${started}`)
    expect(started.port).toBe(next)
    expect(started.child).toBe(vite.started[1]!)
    expect(started.child.exitCode).toBeNull()
    // the first one lost the port, and nothing was left of it
    expect(vite.started[0]!.exitCode).not.toBeNull()
  } finally {
    other.stop(true)
    for (const child of vite.started) child.kill('SIGKILL')
  }
}, 30_000)

test('a Vite that answers late is waited for, and one that never gets a port fails the launch', async () => {
  const slow = fakeVite(1_500)
  try {
    const started = await startOwnVite({
      pickPort: async () => freePort(),
      start: slow.start,
      stop: new AbortController().signal,
    })
    expect(typeof started === 'object' && started.child.exitCode === null).toBe(true)
  } finally {
    for (const child of slow.started) child.kill('SIGKILL')
  }

  const other = otherVite()
  const taken = fakeVite()
  try {
    expect(
      await startOwnVite({
        pickPort: async () => other.port!,
        start: taken.start,
        stop: new AbortController().signal,
        attempts: 2,
      }),
    ).toBe('failed')
    expect(taken.started).toHaveLength(2)
  } finally {
    other.stop(true)
    for (const child of taken.started) child.kill('SIGKILL')
  }
}, 30_000)

test('a launch stopped while its Vite starts puts that Vite down', async () => {
  const vite = fakeVite(60_000)
  const stop = new AbortController()
  try {
    const starting = startOwnVite({
      pickPort: async () => freePort(),
      start: vite.start,
      stop: stop.signal,
    })
    await Bun.sleep(300)
    stop.abort()
    expect(await starting).toBe('stopped')
    expect(vite.started).toHaveLength(1)
    await gone(vite.started[0]!)
  } finally {
    for (const child of vite.started) child.kill('SIGKILL')
  }
}, 30_000)
