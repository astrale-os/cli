/**
 * The CLI's half of the embedding contract, unit by unit: the plan a launch makes, its launch
 * generation, the events it writes, and readiness as the server's channel reports it. The whole
 * launch, real processes and all, is covered by studio-embedding.test.ts.
 */
import { expect, test } from 'bun:test'

import {
  STUDIO_EVENT_MAX_BYTES,
  STUDIO_EXIT,
  STUDIO_LAUNCH_ENV,
  STUDIO_TOKEN_ENV,
} from '../../../studio/shared/contracts/launch'
import { AstraleError } from '../../errors'
import { channelReadiness } from '../studio'
import {
  launchEvents,
  launchGenerationOf,
  planStudioLaunch,
  serverArgs,
  serverRefusal,
  studioExitOf,
} from '../studio-launch'

const TOKEN = 'x'.repeat(32)
const options = (over: Partial<Parameters<typeof planStudioLaunch>[3]> = {}) => ({
  cwd: '/work',
  launch: 'gen-1',
  stdinPiped: true,
  holdsProject: async () => true,
  ...over,
})

test('an embedded launch opens no Project unless named, holds the token, and watches the app’s pipe', async () => {
  const env: NodeJS.ProcessEnv = { [STUDIO_TOKEN_ENV]: TOKEN }
  const plan = await planStudioLaunch(undefined, { embedded: true }, env, options())
  expect(plan).toEqual({
    target: null,
    embedded: true,
    token: TOKEN,
    launch: 'gen-1',
    machine: true,
    stdinPiped: true,
  })
  // the token left the environment: no process this one starts inherits it
  expect(env[STUDIO_TOKEN_ENV]).toBeUndefined()
  expect(serverArgs(plan, 0)).toEqual([
    '--no-project',
    '--port',
    '0',
    '--report',
    '3',
    '--embedded',
    '--parent',
    'stdin',
  ])
  const named = await planStudioLaunch(
    'p',
    { embedded: true },
    { [STUDIO_TOKEN_ENV]: TOKEN },
    options(),
  )
  expect(named.target).toBe('/work/p')
})

test('a terminal launch opens the folder it stands in when it holds a Project, and ignores a token', async () => {
  const env: NodeJS.ProcessEnv = { [STUDIO_TOKEN_ENV]: TOKEN }
  const plan = await planStudioLaunch(undefined, {}, env, options())
  expect(plan).toMatchObject({ target: '/work', embedded: false, stdinPiped: false })
  expect(plan).not.toHaveProperty('token')
  expect(env[STUDIO_TOKEN_ENV]).toBeUndefined()
  expect(
    (await planStudioLaunch(undefined, {}, {}, options({ holdsProject: async () => false })))
      .target,
  ).toBeNull()
})

test('an embedded launch refuses what an app cannot have, with the status that says so', async () => {
  const refusals: [Record<string, boolean>, NodeJS.ProcessEnv, string][] = [
    [{ open: true }, { [STUDIO_TOKEN_ENV]: TOKEN }, 'INVALID_FLAG'],
    [{ dev: true }, { [STUDIO_TOKEN_ENV]: TOKEN }, 'INVALID_FLAG'],
    [{ install: true }, { [STUDIO_TOKEN_ENV]: TOKEN }, 'INVALID_FLAG'],
    [{}, {}, 'STUDIO_TOKEN_MISSING'],
    [{}, { [STUDIO_TOKEN_ENV]: 'short' }, 'STUDIO_TOKEN_MISSING'],
  ]
  for (const [flags, env, code] of refusals) {
    const failure = await planStudioLaunch(undefined, { embedded: true, ...flags }, env, options())
      .then(() => undefined)
      .catch((error: AstraleError) => error)
    expect([flags, failure?.code]).toEqual([flags, code])
    // a refusal never repeats the token
    expect(failure?.message).not.toContain(TOKEN)
  }
  expect(studioExitOf(new AstraleError('INVALID_FLAG', 'x'))).toBe(STUDIO_EXIT.usage)
  expect(studioExitOf(new AstraleError('STUDIO_TOKEN_MISSING', 'x'))).toBe(STUDIO_EXIT.tokenMissing)
  expect(studioExitOf(new AstraleError('STUDIO_TIMEOUT', 'x'))).toBe(STUDIO_EXIT.failed)
  // a server's refusal is the CLI's, status for status
  for (const status of [
    STUDIO_EXIT.usage,
    STUDIO_EXIT.portBusy,
    STUDIO_EXIT.badFolder,
    STUDIO_EXIT.tokenMissing,
  ])
    expect(studioExitOf(serverRefusal(status)!)).toBe(status)
  expect(serverRefusal(STUDIO_EXIT.failed)).toBeUndefined()
})

test('the launch generation is the app’s when it is one, else drawn here; it leaves the environment', () => {
  const env: NodeJS.ProcessEnv = { [STUDIO_LAUNCH_ENV]: 'desktop:42' }
  expect(launchGenerationOf(env)).toEqual({ launch: 'desktop:42' })
  expect(env[STUDIO_LAUNCH_ENV]).toBeUndefined()
  expect(launchGenerationOf({}).launch).toMatch(/^[0-9a-f-]{36}$/)
  const refused = launchGenerationOf({ [STUDIO_LAUNCH_ENV]: 'a b' })
  expect(refused.refused).toBeString()
  expect(refused.launch).not.toBe('a b')
  expect(launchGenerationOf({ [STUDIO_LAUNCH_ENV]: 'x'.repeat(65) }).refused).toBeString()
})

test('every event is one line, names its kind and launch first, and fits the bound', () => {
  const lines: string[] = []
  const events = launchEvents('gen-9', (line) => lines.push(line))
  events.emit({ event: 'progress', phase: 'server' })
  events.emit({ event: 'error', code: 'X', message: `"é\n`.repeat(5_000), exit: 1 })
  expect(lines[0]).toBe('{"event":"progress","launch":"gen-9","phase":"server"}\n')
  for (const line of lines) {
    expect(line.endsWith('\n')).toBe(true)
    expect(line.slice(0, -1)).not.toContain('\n')
    expect(Buffer.byteLength(line.slice(0, -1))).toBeLessThanOrEqual(STUDIO_EVENT_MAX_BYTES)
  }
  const error = JSON.parse(lines[1]!)
  expect(error).toMatchObject({ event: 'error', launch: 'gen-9', code: 'X', exit: 1 })
  expect(error.message).toEndWith('…')
})

test('readiness is the bind in time, then each Domain within the quiet budget, then the index done', async () => {
  const ready = channelReadiness({ bindMs: 1_000, quietMs: 1_000 })
  const settled = ready.probe(new AbortController().signal)
  ready.heard({ bound: { port: 1, pid: 1 } })
  ready.heard({ indexing: { done: 1, total: 2 } })
  ready.heard({ indexed: { failed: 0 } })
  expect(await settled).toBe(true)

  // no bind in time
  const silent = channelReadiness({ bindMs: 20, quietMs: 1_000 })
  expect(await silent.probe(new AbortController().signal)).toBe(false)

  // bound, then indexing goes quiet: the budget runs from the last report
  const quiet = channelReadiness({ bindMs: 1_000, quietMs: 50 })
  const quieted = quiet.probe(new AbortController().signal)
  quiet.heard({ bound: { port: 1, pid: 1 } })
  await Bun.sleep(30)
  quiet.heard({ indexing: { done: 1, total: 3 } })
  await Bun.sleep(30)
  quiet.heard({ indexing: { done: 2, total: 3 } })
  expect(await quieted).toBe(false)

  // the wait aborted
  const abort = new AbortController()
  const aborted = channelReadiness({ bindMs: 1_000, quietMs: 1_000 }).probe(abort.signal)
  abort.abort()
  expect(await aborted).toBe(false)
})
