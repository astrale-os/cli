import { afterEach, beforeEach } from 'bun:test'
import { createServer } from 'node:net'
import { stripVTControlCharacters } from 'node:util'

import type { MachineOpts } from '../../../lib/terminal/output'

import { reportFailure } from '../../../connection/errors'

/** `process.exit` made observable: a command that exits throws this instead. */
export class ExitError extends Error {
  constructor(readonly code: number | string | null | undefined) {
    super(`process.exit(${String(code)})`)
  }
}

export interface CapturedProcess {
  stdout: string
  stderr: string
  /** The last stderr line as JSON: the structured failure a machine run ends on. */
  failure(): Record<string, unknown> & { readonly details?: any; readonly reason?: any }
}

/**
 * Capture stdout, stderr and `process.exit` for every test of the calling file. Each test starts
 * with empty buffers; the originals are restored after it.
 */
export function captureProcess(): CapturedProcess {
  const captured: CapturedProcess = {
    stdout: '',
    stderr: '',
    failure: () => JSON.parse(captured.stderr.trim().split('\n').at(-1)!),
  }
  const original = {
    exit: process.exit,
    stdout: process.stdout.write,
    stderr: process.stderr.write,
  }
  const text = (chunk: string | Uint8Array) =>
    typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
  beforeEach(() => {
    captured.stdout = ''
    captured.stderr = ''
    process.exit = ((code?: number | string | null) => {
      throw new ExitError(code)
    }) as typeof process.exit
    process.stdout.write = ((chunk: string | Uint8Array) => {
      captured.stdout += text(chunk)
      return true
    }) as typeof process.stdout.write
    process.stderr.write = ((chunk: string | Uint8Array) => {
      captured.stderr += text(chunk)
      return true
    }) as typeof process.stderr.write
  })
  afterEach(() => {
    process.exit = original.exit
    process.stdout.write = original.stdout
    process.stderr.write = original.stderr
  })
  return captured
}

/** Run `action` for a human: a terminal on stdout, console lines captured without color. */
export async function human(
  action: () => Promise<unknown>,
): Promise<{ readonly lines: string; readonly warnings: string; readonly all: string }> {
  const lines: string[] = []
  const warnings: string[] = []
  const original = { log: console.log, error: console.error, tty: process.stdout.isTTY }
  console.log = (...args: unknown[]) => void lines.push(args.map(String).join(' '))
  console.error = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
  process.stdout.isTTY = true
  try {
    await action()
  } finally {
    console.log = original.log
    console.error = original.error
    process.stdout.isTTY = original.tty
  }
  const shown = {
    lines: stripVTControlCharacters(lines.join('\n')),
    warnings: stripVTControlCharacters(warnings.join('\n')),
  }
  return { ...shown, all: `${shown.lines}\n${shown.warnings}` }
}

/**
 * Run a command action in process as the binary runs it: a failure it throws gets the binary's one
 * report, which ends in `process.exit(1)`. An action that already exited has made its own report.
 */
export async function asBinary(action: () => Promise<unknown>, opts: MachineOpts = {}) {
  try {
    await action()
  } catch (error) {
    if (error instanceof ExitError) throw error
    await reportFailure(error, opts)
  }
}

const ENTRY = new URL('../../../../bin/astrale.ts', import.meta.url).pathname

/**
 * Time to budget for each `runCli` of a test. Each one starts Bun and loads the whole CLI from
 * source: about 0.5 s on a laptop, 0.7 to 1.5 s on a CI runner (2026-11-06: a test of five runs took
 * 3.5 to 4.4 s and once crossed Bun's 5 s default). Size a test's timeout by its runs, and keep a
 * test to a few runs.
 */
export const CLI_RUN_MS = 2_500

/** The timeout of a test that makes `runs` calls to `runCli`. */
export const cliRuns = (runs: number): number => runs * CLI_RUN_MS

/**
 * Run the real CLI in a separate process against the CLI home `home`. `stdin: 'pipe'` leaves its
 * input open and silent; `timeout` kills a run that never ends.
 */
export async function runCli(
  home: string,
  args: readonly string[],
  options: {
    readonly env?: Record<string, string>
    readonly stdin?: Blob | 'pipe'
    readonly timeout?: number
  } = {},
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const child = Bun.spawn(['bun', ENTRY, ...args], {
    env: { ...process.env, ASTRALE_HOME: home, NO_UPDATE_NOTIFIER: '1', ...options.env },
    stdin: options.stdin ?? 'ignore',
    timeout: options.timeout,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

/** A loopback TCP port that counts every connection made to it. */
export async function observeConnections() {
  let connections = 0
  const server = createServer((socket) => {
    connections += 1
    socket.destroy()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected an observing TCP port')
  return {
    url: `http://127.0.0.1:${address.port}`,
    count: () => connections,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
