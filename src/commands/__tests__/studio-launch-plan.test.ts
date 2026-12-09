/**
 * The CLI's half of the embedding contract, unit by unit: the plan a launch makes, its launch
 * generation, the events it writes, and readiness as the server's channel reports it. The whole
 * launch, real processes and all, is covered by studio-embedding.test.ts.
 */
import {
  launchProofText,
  SESSION_ROUTES,
  STUDIO_CHALLENGE_HEADER,
  STUDIO_CONTRACT,
  STUDIO_EVENT_MAX_BYTES,
  STUDIO_EXIT,
  STUDIO_FOLDER_MAX_LENGTH,
  STUDIO_LAUNCH_BUDGET,
  STUDIO_LAUNCH_ENV,
  serverReportOf,
  type LaunchProof,
  type ServerReport,
} from '@astrale-os/studio/launch'
import { expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { PassThrough } from 'node:stream'

import { AstraleError } from '../../errors'
import { channelReadiness } from '../studio'
import {
  grantLine,
  launchesEmbedded,
  launchEvents,
  launchGenerationOf,
  newProofKey,
  planStudioLaunch,
  proveServer,
  readLaunchToken,
  readReports,
  refuseEmbeddedArguments,
  reportOrder,
  serverArgs,
  serverRefusal,
  stopLatch,
  studioExitOf,
  type StudioLaunchOpts,
} from '../studio-launch'

const TOKEN = 'x'.repeat(32)
const options = (over: Partial<Parameters<typeof planStudioLaunch>[2]> = {}) => ({
  cwd: '/work',
  launch: 'gen-1',
  stdinPiped: true,
  readToken: async () => TOKEN,
  holdsProject: async () => true,
  ...over,
})

test('an embedded launch opens no Project unless named, reads the token from stdin, and watches the app’s pipe', async () => {
  const plan = await planStudioLaunch(undefined, { embedded: true }, options())
  expect(plan).toEqual({
    target: null,
    embedded: true,
    token: TOKEN,
    launch: 'gen-1',
    machine: true,
    stdinPiped: true,
    link: '',
  })
  // the token is never among the server's arguments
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
  expect((await planStudioLaunch('p', { embedded: true }, options())).target).toBe('/work/p')
})

test('a terminal launch opens the folder it stands in when it holds a Project, and reads no token', async () => {
  let read = false
  const plan = await planStudioLaunch(
    undefined,
    {},
    options({ readToken: async () => ((read = true), TOKEN) }),
  )
  expect(plan).toMatchObject({ target: '/work', embedded: false, stdinPiped: false })
  expect(plan).not.toHaveProperty('token')
  expect(read).toBe(false)
  expect(
    (await planStudioLaunch(undefined, {}, options({ holdsProject: async () => false }))).target,
  ).toBeNull()
})

test('--at names a place of the Studio, its link after the URL, or is refused before anything starts', async () => {
  const at = (place: string) => planStudioLaunch(undefined, { at: place }, options())
  expect((await at('crm/class/Customer')).link).toBe(
    '/domain/crm?lens=structure&select=class.Customer',
  )
  expect((await at('project')).link).toBe('/project')
  expect((await planStudioLaunch(undefined, {}, options())).link).toBe('')
  const refused = await at('crm/table/Customer').catch((error: AstraleError) => error)
  expect(refused).toMatchObject({ code: 'INVALID_FLAG' })
  expect((refused as AstraleError).message).toContain('table')
})

test('an embedded launch refuses what an app cannot have, with the status that says so', async () => {
  const refusals: [StudioLaunchOpts, Partial<Parameters<typeof planStudioLaunch>[2]>, string][] = [
    [{ open: true }, {}, 'INVALID_FLAG'],
    [{ at: 'crm' }, {}, 'INVALID_FLAG'],
    [{ dev: true }, {}, 'INVALID_FLAG'],
    [{ install: true }, {}, 'INVALID_FLAG'],
    [{}, { readToken: () => readLaunchToken(stdin('short\n')) }, 'STUDIO_TOKEN_MISSING'],
  ]
  for (const [flags, over, code] of refusals) {
    const failure = await planStudioLaunch(undefined, { embedded: true, ...flags }, options(over))
      .then(() => undefined)
      .catch((error: AstraleError) => error)
    expect([flags, failure?.code]).toEqual([flags, code])
    // a refusal never repeats the token
    expect(failure?.message).not.toContain(TOKEN)
  }
  expect(studioExitOf(new AstraleError('INVALID_FLAG', 'x'))).toBe(STUDIO_EXIT.usage)
  expect(studioExitOf(new AstraleError('STUDIO_TOKEN_MISSING', 'x'))).toBe(STUDIO_EXIT.tokenMissing)
  expect(studioExitOf(new AstraleError('STUDIO_TIMEOUT', 'x'))).toBe(STUDIO_EXIT.failed)
  expect(studioExitOf(new AstraleError('STUDIO_PROTOCOL', 'x'))).toBe(STUDIO_EXIT.failed)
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

/** A stdin that holds `text`, then stays open unless `end`. */
function stdin(text: string, end = false): PassThrough {
  const stream = new PassThrough()
  stream.write(text)
  if (end) stream.end()
  return stream
}

test('the token is the first line on stdin, read within the wait, and only it', async () => {
  expect(await readLaunchToken(stdin(`${TOKEN}\n`))).toBe(TOKEN)
  expect(await readLaunchToken(stdin(`${TOKEN}\r\nwhat follows is not read`))).toBe(TOKEN)
  const late = new PassThrough()
  const reading = readLaunchToken(late)
  late.write(TOKEN.slice(0, 10))
  late.write(`${TOKEN.slice(10)}\n`)
  expect(await reading).toBe(TOKEN)

  const refusals: [Parameters<typeof readLaunchToken>, string][] = [
    [[stdin(TOKEN, true)], 'stdin ended'],
    [[stdin('')!, { waitMs: 20 }], 'within 20 ms'],
    [[stdin(`${'y'.repeat(600)}`)], 'runs past'],
    [[stdin(`${'y'.repeat(513)}\n`)], 'more than 512'],
    [[stdin(`${'y'.repeat(20)} ${'y'.repeat(20)}\n`)], 'printable ASCII'],
    [[stdin(`${'é'.repeat(40)}\n`)], 'printable ASCII'],
  ]
  for (const [args, said] of refusals) {
    const failure = await readLaunchToken(...args).catch((error: AstraleError) => error)
    expect(failure).toBeInstanceOf(AstraleError)
    expect((failure as AstraleError).code).toBe('STUDIO_TOKEN_MISSING')
    expect((failure as AstraleError).message).toContain(said)
  }

  // a stop meanwhile ends the wait at once, with its reason
  const stop = stopLatch()
  const waiting = readLaunchToken(new PassThrough(), { signal: stop.signal })
  stop.ask(STUDIO_EXIT.terminated)
  expect(((await waiting.catch((error) => error)) as AstraleError).code).toBe('STUDIO_STOPPED')
  expect(stop.status).toBe(STUDIO_EXIT.terminated)
})

test('a stop is latched: the first status holds, every ask is heard', () => {
  const stop = stopLatch()
  const heard: number[] = []
  stop.each(() => heard.push(heard.length))
  stop.ask(STUDIO_EXIT.stopped)
  stop.ask(STUDIO_EXIT.interrupted)
  expect(stop.status).toBe(STUDIO_EXIT.stopped)
  expect(stop.signal.aborted).toBe(true)
  expect(heard).toEqual([0, 1])
})

test('the grant is one line on the channel, the token and a fresh key', () => {
  const key = newProofKey()
  expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(newProofKey()).not.toBe(key)
  const line = grantLine(TOKEN, key)
  expect(line.endsWith('\n')).toBe(true)
  expect(JSON.parse(line)).toEqual({ grant: { token: TOKEN, proofKey: key } })
})

/** The reports and the break `lines` make, fed to the reader in two halves. */
function readAll(lines: string) {
  const stream = new PassThrough()
  const heard: ServerReport[] = []
  const broken: string[] = []
  readReports(
    stream,
    (report) => heard.push(report),
    (why) => broken.push(why),
  )
  const bytes = Buffer.from(lines)
  stream.write(bytes.subarray(0, 5))
  stream.write(bytes.subarray(5))
  return { heard, broken }
}

test('the server’s reports are read strictly: a line that is not one breaks the channel, unrepeated', async () => {
  const bootstrap = 'b'.repeat(43)
  const good = readAll(
    `{"bound":{"port":4400,"pid":7}}\n{"indexed":{"failed":0,"bootstrap":"${bootstrap}"}}\n{"group":{"held":90}}\n{"workspace":{"root":"/a/b"}}\n`,
  )
  await Bun.sleep(0)
  expect(good.heard).toEqual([
    { bound: { port: 4400, pid: 7 } },
    { indexed: { failed: 0, bootstrap } },
    { group: { held: 90 } },
    { workspace: { root: '/a/b' } },
  ])
  expect(good.broken).toEqual([])

  const secret = 'S'.repeat(43)
  for (const [lines, said] of [
    [`not json ${secret}\n`, 'not JSON'],
    [`{"bound":{"port":0,"pid":7}}\n`, 'not a report'],
    [`{"indexed":{"failed":0,"bootstrap":"short"}}\n`, 'not a report'],
    [`{"bound":{"port":1,"pid":7},"extra":1}\n`, 'not a report'],
    // a folder is a full path, of a length an event holds, with no control character
    [`{"workspace":{"root":"a/b"}}\n`, 'not a report'],
    [`{"workspace":{"root":"/a\\nb"}}\n`, 'not a report'],
    [`{"workspace":{"root":"/${'w'.repeat(STUDIO_FOLDER_MAX_LENGTH)}"}}\n`, 'not a report'],
    [`{"workspace":{"root":"/a","name":"a"}}\n`, 'not a report'],
    [`{"rendered":true,"pad":"${'p'.repeat(STUDIO_EVENT_MAX_BYTES)}"}\n`, 'runs past'],
    [`{"rendered":"${'p'.repeat(STUDIO_EVENT_MAX_BYTES + 10)}`, 'runs past'],
  ] as const) {
    const read = readAll(`{"bound":{"port":4400,"pid":7}}\n${lines}{"rendered":true}\n`)
    await Bun.sleep(0)
    expect(read.broken).toHaveLength(1)
    expect(read.broken[0]).toContain(said)
    // the reason never repeats the line: one may carry a secret
    expect(read.broken[0]).not.toContain(secret)
    // nothing is read past the break
    expect(read.heard).toEqual([{ bound: { port: 4400, pid: 7 } }])
  }
})

test('the reports keep their order: bound first and by the process started, indexed once', () => {
  const run = (reports: ServerReport[], expected = { pid: 7, guarded: true }) => {
    const order = reportOrder(expected)
    return reports.map(order).find((why) => why !== undefined)
  }
  const bootstrap = 'b'.repeat(43)
  expect(
    run([
      { group: { held: 50 } },
      { bound: { port: 1, pid: 7 } },
      { committed: true }, // a page the app loaded early: heard, not a break
      { workspace: { root: '/b' } }, // a folder the app opened early, likewise
      { indexing: { done: 1, total: 1 } },
      { indexed: { failed: 0, bootstrap } },
      { committed: true },
      { rendered: true },
      { workspace: { root: '/c' } },
      { group: { released: 50 } },
    ]),
  ).toBeUndefined()
  expect(run([{ indexing: { done: 0, total: 1 } }])).toContain('before it reported its port')
  expect(run([{ workspace: { root: '/b' } }])).toContain('before it reported its port')
  expect(run([{ bound: { port: 1, pid: 8 } }])).toContain('process 8, not of 7')
  expect(run([{ bound: { port: 1, pid: 8 } }], { pid: undefined as never, guarded: true })).toBe(
    undefined,
  )
  expect(run([{ bound: { port: 1, pid: 7 } }, { bound: { port: 1, pid: 7 } }])).toContain('twice')
  // a server under `bun --watch` binds again at each edit, and indexes again
  const reloads = { pid: undefined as never, guarded: false, reloads: true }
  const once = [{ bound: { port: 1, pid: 7 } }, { indexed: { failed: 0 } }] as ServerReport[]
  expect(run([...once, ...once], reloads)).toBeUndefined()
  expect(run([...once, { indexed: { failed: 0 } }], reloads)).toContain('twice')
  expect(run([{ bound: { port: 1, pid: 7 } }, { indexed: { failed: 0 } }])).toContain(
    'without the page’s bootstrap',
  )
  expect(
    run([{ bound: { port: 1, pid: 7 } }, { indexed: { failed: 0, bootstrap } }], {
      pid: 7,
      guarded: false,
    }),
  ).toContain('without a token')
  expect(
    run([
      { bound: { port: 1, pid: 7 } },
      { indexed: { failed: 0, bootstrap } },
      { indexed: { failed: 0, bootstrap } },
    ]),
  ).toContain('twice')
})

/** A server answering the proof route as `answer` says, given the challenge it was asked. */
function proofServer(answer: (challenge: string, port: number) => unknown): Bun.Server<undefined> {
  const server: Bun.Server<undefined> = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (req: Request): Response => {
      const challenge = req.headers.get(STUDIO_CHALLENGE_HEADER) ?? ''
      if (new URL(req.url).pathname !== SESSION_ROUTES.proof || req.headers.has('authorization'))
        return new Response(null, { status: 404 })
      return Response.json(answer(challenge, server.port!))
    },
  })
  return server
}

test('ready waits on the proof: the HMAC of this launch’s claims under the key, for a fresh challenge', async () => {
  const key = newProofKey()
  const sign = (claims: Omit<LaunchProof, 'proof'>, challenge: string, under = key) => ({
    ...claims,
    proof: createHmac('sha256', under)
      .update(launchProofText(claims, challenge))
      .digest('base64url'),
  })
  const claimsOf = (port: number): Omit<LaunchProof, 'proof'> => ({
    contract: STUDIO_CONTRACT,
    launch: 'gen-1',
    pid: 7,
    port,
    indexed: true,
    auth: 'token',
  })
  const challenges: string[] = []
  const cases: [string, (challenge: string, port: number) => unknown][] = [
    ['', (c, port) => (challenges.push(c), sign(claimsOf(port), c))],
    ['key', (c, port) => sign(claimsOf(port), c, newProofKey())],
    ['key', (_c, port) => sign(claimsOf(port), 'another-challenge-of-the-right-size')],
    ['this launch', (c, port) => sign({ ...claimsOf(port), launch: 'gen-2' }, c)],
    ['this launch', (c, port) => sign({ ...claimsOf(port), pid: 8 }, c)],
    ['this launch', (c, port) => sign({ ...claimsOf(port), port: port + 1 }, c)],
    ['not indexed', (c, port) => sign({ ...claimsOf(port), indexed: false }, c)],
    ['token', (c, port) => sign({ ...claimsOf(port), auth: 'none' }, c)],
    ['contract', (c, port) => sign({ ...claimsOf(port), contract: 1 }, c)],
    ['not a proof', () => ({ proof: 'x' })],
  ]
  for (const [refused, answer] of cases) {
    const server = proofServer(answer)
    try {
      const failure = await proveServer({
        base: `http://127.0.0.1:${server.port}`,
        launch: 'gen-1',
        bound: { port: server.port!, pid: 7 },
        proofKey: key,
        signal: new AbortController().signal,
      }).catch((error: AstraleError) => error)
      if (refused === '') expect(failure).toBeUndefined()
      else
        expect([refused, (failure as AstraleError).message]).toEqual([
          refused,
          expect.stringContaining(refused),
        ])
    } finally {
      void server.stop(true)
    }
  }
  // each proof answers a challenge of its own, drawn fresh
  const again = proofServer((c, port) => (challenges.push(c), sign(claimsOf(port), c)))
  try {
    await proveServer({
      base: `http://127.0.0.1:${again.port}`,
      launch: 'gen-1',
      bound: { port: again.port!, pid: 7 },
      proofKey: key,
      signal: new AbortController().signal,
    })
  } finally {
    void again.stop(true)
  }
  expect(challenges).toHaveLength(2)
  expect(challenges[0]).not.toBe(challenges[1])
})

test('arguments Commander refuses under --embedded are an error event too', () => {
  expect(launchesEmbedded(['bun', 'astrale', 'studio', '--embedded', '--port'])).toBe(true)
  expect(launchesEmbedded(['bun', 'astrale', '--debug', 'studio', '--embedded'])).toBe(true)
  expect(launchesEmbedded(['bun', 'astrale', 'studio', '--port', '1'])).toBe(false)
  expect(launchesEmbedded(['bun', 'astrale', 'graph', '--embedded'])).toBe(false)

  const lines: string[] = []
  const write = (line: string) => lines.push(line)
  const env: NodeJS.ProcessEnv = { [STUDIO_LAUNCH_ENV]: 'gen-5' }
  expect(
    refuseEmbeddedArguments("error: option '--port <n>' argument missing\n(hint)", env, write),
  ).toBe(STUDIO_EXIT.usage)
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    // the first event gives the app the launch's budget, which its own watchdog allows at least
    expect.objectContaining({
      event: 'hello',
      launch: 'gen-5',
      contract: STUDIO_CONTRACT,
      budget: { bindMs: STUDIO_LAUNCH_BUDGET.bindMs, quietMs: STUDIO_LAUNCH_BUDGET.quietMs },
    }),
    {
      event: 'error',
      launch: 'gen-5',
      code: 'INVALID_FLAG',
      message: "option '--port <n>' argument missing",
      exit: STUDIO_EXIT.usage,
    },
  ])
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
  // the longest folder the Studio opens, in characters that take the most bytes, fits its line
  const deepest = `/${'中'.repeat(STUDIO_FOLDER_MAX_LENGTH - 1)}`
  expect(serverReportOf({ workspace: { root: deepest } })).toBeDefined()
  // what a page shows is told only when its report fits its line
  const origins = (count: number) =>
    Array.from({ length: count }, (_, i) => `${'中'.repeat(60)}-${i}.example`)
  expect(serverReportOf({ shown: { mode: 'live', behind: origins(30) } })).toBeUndefined()
  expect(serverReportOf({ shown: { mode: 'live', behind: origins(2) } })).toBeDefined()
  expect(serverReportOf({ shown: null })).toEqual({ shown: null })
  expect(serverReportOf({ shown: { mode: 'build', viewAs: 'Ada' } })).toBeUndefined()
  // how far the index is: counts, and the time left only once the server can tell it
  expect(serverReportOf({ indexing: { done: 2, total: 24 } })).toEqual({
    indexing: { done: 2, total: 24 },
  })
  expect(serverReportOf({ indexing: { done: 9, total: 24, remainingMs: 4_200 } })).toEqual({
    indexing: { done: 9, total: 24, remainingMs: 4_200 },
  })
  for (const wrong of [
    { done: 25, total: 24 },
    { done: 9, total: 24, remainingMs: -1 },
    { done: 9, total: 24, remainingMs: 4.5 },
    { done: 9, total: 24, remainingMs: null },
  ])
    expect(serverReportOf({ indexing: wrong })).toBeUndefined()
  expect(Buffer.byteLength(JSON.stringify({ workspace: { root: deepest } }))).toBeLessThanOrEqual(
    STUDIO_EVENT_MAX_BYTES,
  )
  const longest = launchEvents('x'.repeat(64), (line) => lines.push(line))
  longest.emit({ event: 'workspace', workspace: `/${'\u{10000}'.repeat(511)}` })
  longest.emit({ event: 'workspace', workspace: deepest })
  expect(lines.splice(2).map((line) => JSON.parse(line).workspace)).toHaveLength(2)
  // an event with no message to cut that would not fit is never written
  expect(() =>
    events.emit({
      event: 'ready',
      contract: 2,
      url: 'http://127.0.0.1:1',
      port: 1,
      pid: 1,
      server: 2,
      mode: 'prod',
      workspace: `/${'w'.repeat(STUDIO_EVENT_MAX_BYTES)}`,
      failed: 0,
    }),
  ).toThrow(expect.objectContaining({ code: 'STUDIO_PROTOCOL' }))
  expect(lines).toHaveLength(2)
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

  // an estimate taken back indexes nothing: the budget still runs from the last Domain indexed
  const lapsed = channelReadiness({ bindMs: 1_000, quietMs: 100 })
  const stalled = lapsed.probe(new AbortController().signal)
  lapsed.heard({ bound: { port: 1, pid: 1 } })
  await Bun.sleep(60)
  lapsed.heard({ indexing: { done: 1, total: 3, remainingMs: 2_000 } })
  await Bun.sleep(60)
  lapsed.heard({ indexing: { done: 1, total: 3 } })
  await Bun.sleep(60)
  lapsed.heard({ indexing: { done: 2, total: 3 } })
  lapsed.heard({ indexed: { failed: 0 } })
  expect(await stalled).toBe(false)

  // the wait aborted
  const abort = new AbortController()
  const aborted = channelReadiness({ bindMs: 1_000, quietMs: 1_000 }).probe(abort.signal)
  abort.abort()
  expect(await aborted).toBe(false)
})
