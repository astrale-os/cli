import type { DependencyState, InstallRun } from '@shared/contracts/dependencies'

import { expect, test } from 'bun:test'

import { lineCauses } from '../studio/dependencies/words'
import { dependencyView, withRun } from './installs'

const ROOT = '/work/notes'
const command = { cwd: ROOT, argv: ['pnpm', 'install', '--frozen-lockfile'] }
const locked = { installRoot: ROOT, lockfile: `${ROOT}/pnpm-lock.yaml`, command }
const MISSING: DependencyState = { status: 'missing', ...locked }
const OK: DependencyState = { status: 'ok', ...locked }

function run(status: InstallRun['status'], endedAt?: string): InstallRun {
  return {
    root: ROOT,
    domainIds: ['notes'],
    status,
    command,
    startedAt: '2026-12-02T10:00:00.000Z',
    ...(endedAt ? { endedAt } : {}),
    output: [],
  }
}

test('each state asks one thing of the reader', () => {
  expect(dependencyView(null, []).kind).toBe('ready')
  expect(dependencyView(OK, []).kind).toBe('ready')
  expect(dependencyView(MISSING, []).kind).toBe('install')
  const failure = {
    message: 'pnpm install failed (exit 1).',
    output: '',
    exitCode: 1,
    timedOut: false,
    at: '',
  }
  expect(
    dependencyView(
      {
        status: 'install-failed',
        ...locked,
        cause: 'missing',
        differences: [],
        transitive: 0,
        failure,
      },
      [],
    ),
  ).toMatchObject({ kind: 'failed', failure })
  const unlocked = { installRoot: ROOT, command: { cwd: ROOT, argv: ['pnpm', 'install'] } }
  expect(dependencyView({ status: 'no-lockfile', ...unlocked, installed: false }, []).kind).toBe(
    'unpinned',
  )
  // nothing pins it, but what is installed reads it
  expect(dependencyView({ status: 'no-lockfile', ...unlocked, installed: true }, []).kind).toBe(
    'ready',
  )
})

test('a run at the install root is under way until the state read after it arrives', () => {
  expect(dependencyView(MISSING, [run('running')]).kind).toBe('installing')
  // a run at another root is another Domain's
  expect(dependencyView(MISSING, [{ ...run('running'), root: '/work/other' }]).kind).toBe('install')

  const ended = '2026-12-02T10:01:00.000Z'
  const readBefore = Date.parse(ended) - 1_000
  const readAfter = Date.parse(ended) + 1_000
  // succeeded, but the list still says missing as read before it ended: its next read is coming
  expect(dependencyView(MISSING, [run('succeeded', ended)], readBefore).kind).toBe('installing')
  // read after it ended and still missing: the reader is asked again, never left spinning
  expect(dependencyView(MISSING, [run('succeeded', ended)], readAfter).kind).toBe('install')
  expect(dependencyView(OK, [run('succeeded', ended)], readBefore).kind).toBe('ready')
})

test('a run that ended stays ended when the answer that started it arrives after', () => {
  const ended = '2026-12-02T10:00:00.020Z'
  const failed: InstallRun = {
    ...run('failed', ended),
    failure: {
      message: 'pnpm install failed (exit 1).',
      output: '',
      exitCode: 1,
      timedOut: false,
      at: ended,
    },
  }
  // the event said it failed; the click's answer, read after, still says running
  expect(withRun([failed], run('running'))).toEqual([failed])
  expect(dependencyView(MISSING, withRun([failed], run('running'))).kind).not.toBe('installing')
  // in order, each says what it is
  expect(withRun([], run('running'))).toEqual([run('running')])
  expect(withRun([run('running')], failed)).toEqual([failed])
  // a run started again after it is the root's run; an older one never takes its place
  const again = { ...run('running'), startedAt: '2026-12-02T10:00:05.000Z' }
  expect(withRun([failed], again)).toEqual([again])
  expect(withRun([again], failed)).toEqual([again])
  // another root's run is left as it is
  const other = { ...run('running'), root: '/work/other' }
  expect(withRun([other], failed)).toEqual([other, failed])
})

test('the Project line says each cause in a word or two, by folder or by count', () => {
  const STALE: DependencyState = {
    status: 'stale',
    ...locked,
    differences: [{ name: '@astrale-os/sdk', locked: '0.6.0-beta.76', installed: '0.6.0-beta.18' }],
    transitive: 3,
  }
  const folders = new Map([
    ['notes-adc9f27f', 'notes'],
    ['issues-0be1d2c3', 'issues'],
  ])
  const line = (views: Record<string, ReturnType<typeof dependencyView>>) =>
    lineCauses(new Map(Object.entries(views)), folders).map(({ who, state }) => `${who} ${state}`)
  // one Domain is named by its folder, never by its id
  expect(line({ 'notes-adc9f27f': dependencyView(STALE, []) })).toEqual(['notes out of date'])
  // several are counted; missing and out of date share one state
  expect(
    line({
      'notes-adc9f27f': dependencyView(STALE, []),
      'issues-0be1d2c3': dependencyView(MISSING, []),
    }),
  ).toEqual(['2 Domains to install'])
  expect(
    line({
      'notes-adc9f27f': dependencyView(MISSING, [run('running')]),
      'issues-0be1d2c3': dependencyView({ ...MISSING, installRoot: '/work/issues' }, []),
      ready: { kind: 'ready' },
    }),
  ).toEqual(['issues not installed', 'notes installing…'])
})

test('a Domain no lockfile pins is installed by the reader’s click, said quietly until it fails', () => {
  const unlocked = { installRoot: ROOT, command: { cwd: ROOT, argv: ['pnpm', 'install'] } }
  const UNPINNED: DependencyState = { status: 'no-lockfile', ...unlocked, installed: false }
  const writes = (status: InstallRun['status'], endedAt?: string): InstallRun => ({
    ...run(status, endedAt),
    command: unlocked.command,
  })
  const folders = new Map([['notes-adc9f27f', 'notes']])
  const cause = (view: ReturnType<typeof dependencyView>) =>
    lineCauses(new Map([['notes-adc9f27f', view]]), folders)

  // a new Domain: nothing installed yet, which is no warning
  expect(dependencyView(UNPINNED, [])).toEqual({ kind: 'unpinned', state: UNPINNED })
  expect(cause(dependencyView(UNPINNED, []))).toEqual([
    { kind: 'unpinned', who: 'notes', state: 'not installed', tone: 'muted' },
  ])

  // its install runs, and once it succeeded it is under way until the state read after it
  expect(dependencyView(UNPINNED, [writes('running')]).kind).toBe('installing')
  const ended = '2026-12-02T10:01:00.000Z'
  expect(dependencyView(UNPINNED, [writes('succeeded', ended)], Date.parse(ended) - 1).kind).toBe(
    'installing',
  )
  expect(dependencyView(UNPINNED, [writes('succeeded', ended)], Date.parse(ended) + 1).kind).toBe(
    'unpinned',
  )

  // one that failed says so, in the warning tone, until the next one
  const failure = {
    message: 'pnpm install finished, but no pnpm-lock.yaml pins the Domain yet.',
    output: '',
    exitCode: 0,
    timedOut: false,
    at: ended,
  }
  const failed = dependencyView(UNPINNED, [{ ...writes('failed', ended), failure }])
  expect(failed).toEqual({ kind: 'unpinned', state: UNPINNED, failure })
  expect(cause(failed)).toEqual([
    { kind: 'unpinned', who: 'notes', state: 'install failed', tone: 'warning' },
  ])
  // a failure at another root is another Domain's
  expect(
    dependencyView(UNPINNED, [{ ...writes('failed', ended), root: '/work/other', failure }]),
  ).toEqual({ kind: 'unpinned', state: UNPINNED })
})
