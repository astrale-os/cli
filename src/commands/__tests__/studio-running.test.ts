/**
 * The record each `astrale studio` keeps of the Studio it supervises, and what status reads of
 * them: a record goes with its writer, however it ended, and never outlives it in a reused pid.
 * The commands that read them, real processes and all, are covered by studio-background.test.ts.
 */
import { afterEach, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { statusLines, statusOf } from '../studio-control'
import {
  logOf,
  projectOf,
  readRecords,
  recordStudio,
  studioRecordOf,
  writerRuns,
  type StudioRecord,
} from '../studio-running'

const made: string[] = []
afterEach(() => {
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true })
})

function folder(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'astrale-studio-running-')))
  made.push(dir)
  return dir
}

const recordFile = (dir: string, pid: number): unknown =>
  JSON.parse(readFileSync(join(dir, `${pid}.json`), 'utf8'))

/** A record as another process would have written it. */
function written(dir: string, record: Partial<StudioRecord> & { pid: number }): StudioRecord {
  const whole: StudioRecord = {
    version: 1,
    owner: 'terminal',
    launch: 'a-launch',
    startedAt: new Date().toISOString(),
    project: null,
    state: 'ready',
    ...record,
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${whole.pid}.json`), JSON.stringify(whole))
  writeFileSync(logOf(dir, whole.launch), 'its output\n')
  return whole
}

/** A process that ran and ended: its pid names no process now. */
async function endedPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
  await new Promise((settle) => child.once('exit', settle))
  return child.pid!
}

test("a supervisor's record follows its Studio, from the start to the end", () => {
  const dir = join(folder(), 'running')
  const project = folder()
  const record = recordStudio({ owner: 'agent', launch: 'the-launch', project }, dir)
  try {
    expect(recordFile(dir, process.pid)).toMatchObject({
      version: 1,
      pid: process.pid,
      owner: 'agent',
      launch: 'the-launch',
      project,
      state: 'starting',
    })
    record.port(4471)
    expect(recordFile(dir, process.pid)).toMatchObject({ port: 4471, state: 'starting' })
    record.heard({ bound: { port: 4471, pid: 123 } })
    expect(recordFile(dir, process.pid)).toMatchObject({ server: 123, state: 'indexing' })
    record.heard({ indexing: { done: 1, total: 2 } })
    record.failed('indexing stalled')
    expect(recordFile(dir, process.pid)).toMatchObject({
      state: 'error',
      error: 'indexing stalled',
    })
    record.ready()
    expect(recordFile(dir, process.pid)).not.toHaveProperty('error')
    // the page opened another Project: the record names its folder as `projectOf` does
    const other = folder()
    writeFileSync(join(other, 'astrale.config.ts'), '')
    record.heard({ workspace: { root: other } })
    expect(recordFile(dir, process.pid)).toMatchObject({ project: other, state: 'ready' })
    // what its page shows, while a page says
    record.heard({ shown: { mode: 'live', instance: 'staging', behind: [] } })
    expect(recordFile(dir, process.pid)).toMatchObject({
      shown: { mode: 'live', instance: 'staging', behind: [] },
    })
    expect(readRecords(dir)).toEqual([record.current])
    record.heard({ shown: null })
    expect(recordFile(dir, process.pid)).not.toHaveProperty('shown')
  } finally {
    record.remove()
  }
  expect(existsSync(join(dir, `${process.pid}.json`))).toBe(false)
  expect(readRecords(dir)).toEqual([])
})

test('a record its writer left is dropped by the next read, its output with it', async () => {
  const dir = folder()
  const gone = written(dir, { pid: await endedPid(), launch: 'gone' })
  const runs = written(dir, { pid: process.pid, launch: 'runs' })
  expect(readRecords(dir)).toEqual([runs])
  expect(existsSync(join(dir, `${gone.pid}.json`))).toBe(false)
  expect(existsSync(logOf(dir, 'gone'))).toBe(false)
  expect(existsSync(logOf(dir, 'runs'))).toBe(true)
})

test('a reused pid is not the writer: a process started after the record never owns it', async () => {
  const later = spawn('sleep', ['30'], { stdio: 'ignore' })
  try {
    await new Promise((settle) => later.once('spawn', settle))
    const dir = folder()
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString()
    const stale = written(dir, { pid: later.pid!, startedAt: hourAgo })
    expect(writerRuns(stale)).toBe(false)
    expect(readRecords(dir)).toEqual([])
    // the writer itself started before its record
    expect(writerRuns(written(dir, { pid: process.pid }))).toBe(true)
  } finally {
    later.kill('SIGKILL')
  }
})

test("a file that holds no record is left as it is: another version's, or none", () => {
  const dir = folder()
  const newer = { ...written(dir, { pid: process.pid }), version: 2 }
  writeFileSync(join(dir, `${process.pid}.json`), JSON.stringify(newer))
  writeFileSync(join(dir, '1.json'), 'not json')
  expect(readRecords(dir)).toEqual([])
  expect(existsSync(join(dir, `${process.pid}.json`))).toBe(true)
  expect(existsSync(join(dir, '1.json'))).toBe(true)
  expect(studioRecordOf({ ...newer, version: 1, state: 'asleep' })).toBeUndefined()
  expect(studioRecordOf({ ...newer, version: 1, port: -1 })).toBeUndefined()
  // the page it serves: the cloud Studio's, or (absent) the local Studio's
  expect(studioRecordOf({ ...newer, version: 1, ui: 'cloud' })).toMatchObject({ ui: 'cloud' })
  expect(studioRecordOf({ ...newer, version: 1, ui: 'legacy' })).toBeUndefined()
  expect(studioRecordOf({ ...newer, version: 1, shown: { mode: 'build', behind: [] } })).toBe(
    undefined,
  )
})

test('a Project is its folder: a config file names its directory, a symlink its target', () => {
  const real = folder()
  const link = join(folder(), 'link')
  symlinkSync(real, link, 'dir')
  expect(projectOf(link)).toBe(real)
  expect(projectOf(join(link, 'astrale.config.ts'))).toBe(real)
  expect(projectOf(join(real, 'missing'))).toBe(join(real, 'missing'))
})

test('status in Live: the instance, whom it is viewed as, and what is behind there', () => {
  const studio = {
    version: 1,
    pid: 21,
    owner: 'agent',
    launch: 'l',
    startedAt: '2026-12-08T10:00:00.000Z',
    project: '/work/billing',
    state: 'ready',
    port: 4400,
  } as const satisfies StudioRecord
  const at = (shown: StudioRecord['shown']) => statusLines([statusOf({ ...studio, shown })])[0]
  expect(at({ mode: 'build' })).toBe('billing  http://localhost:4400  ready  build')
  expect(at({ mode: 'live', instance: 'staging', behind: [] })).toBe(
    'billing  http://localhost:4400  ready  live staging',
  )
  expect(
    at({
      mode: 'live',
      instance: 'prod',
      viewAs: 'Ada',
      behind: ['billing.example', 'crm.example'],
    }),
  ).toBe(
    'billing  http://localhost:4400  ready  live prod as Ada · behind: billing.example, crm.example',
  )
  expect(at({ mode: 'live', instance: 'staging', behind: null })).toBe(
    'billing  http://localhost:4400  ready  live staging · behind: unknown',
  )
  // fields that do not apply are left out; one that applies and is not known is null
  expect(statusOf({ ...studio, shown: { mode: 'build' } })).not.toHaveProperty('instance')
  expect(statusOf({ ...studio, shown: { mode: 'live' } })).toMatchObject({
    mode: 'live',
    instance: null,
    behind: null,
  })
  expect(statusOf({ ...studio, shown: { mode: 'live' } })).not.toHaveProperty('viewAs')
})

test('status: one line per Studio, its project and URL columns aligned, nothing else', () => {
  const base = {
    version: 1,
    launch: 'l',
    startedAt: '2026-12-08T10:00:00.000Z',
    state: 'ready',
  } as const
  const studios = [
    { ...base, pid: 11, owner: 'terminal', project: '/work/domains', port: 4319 },
    { ...base, pid: 12, owner: 'desktop', project: '/work/admin', port: 50123 },
    {
      ...base,
      pid: 13,
      owner: 'agent',
      project: null,
      port: 4330,
      state: 'error',
      error: 'not answering',
    },
    { ...base, pid: 14, owner: 'agent', project: '/work/qa', state: 'starting' },
  ] satisfies StudioRecord[]
  expect(statusLines(studios.map(statusOf))).toEqual([
    'domains  http://localhost:4319  ready  unknown',
    'admin    desktop app            ready  unknown',
    '-        http://localhost:4330  error: not answering  unknown',
    'qa       -                      starting  unknown',
  ])
  expect(statusLines([])).toEqual([])
  expect(statusOf(studios[1])).toEqual({
    project: '/work/admin',
    url: null,
    owner: 'desktop',
    state: 'ready',
    mode: 'unknown',
    pid: 12,
    startedAt: '2026-12-08T10:00:00.000Z',
  })
  expect(statusOf(studios[2])).toMatchObject({ state: 'error', error: 'not answering' })
})
