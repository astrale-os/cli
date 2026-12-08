import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { groupAlive } from './groups'
import {
  captureProcess,
  createChildRunner,
  operandProblem,
  watchGroups,
  type GroupChange,
} from './process'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-process-'))
  roots.push(root)
  return root
}

/**
 * A child that notes its start and its end in `dir`'s log. A gated one ends only once the test
 * lets it (`letEnd`), so the order of the log is the runner's alone, never a race of timers.
 */
const child = (dir: string, name: string, gated = true): string[] => [
  '/bin/sh',
  '-c',
  `echo "start ${name}" >> "${dir}/log"; ${
    gated ? `until [ -e "${dir}/end-${name}" ]; do sleep 0.01; done; ` : ''
  }echo "end ${name}" >> "${dir}/log"`,
]

const letEnd = (dir: string, name: string) => writeFileSync(join(dir, `end-${name}`), '')

const log = (dir: string): string[] =>
  existsSync(join(dir, 'log')) ? readFileSync(join(dir, 'log'), 'utf8').trim().split('\n') : []

/** Once `ready` holds: the test's own timeout bounds the wait, not a count of polls. */
async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await Bun.sleep(10)
}

const gone = (pid: number) => () => {
  try {
    process.kill(pid, 0)
    return false
  } catch {
    return true
  }
}

test('at most `running` children run at once; the next waits in arrival order, its deadline from its start', async () => {
  const dir = folder()
  const run = createChildRunner({ running: 2, waiting: 4 })
  const answers = Promise.all([
    run(child(dir, 'a'), { timeoutMs: 30_000 }),
    run(child(dir, 'b'), { timeoutMs: 30_000 }),
    // c waits for a slot past its own deadline: a deadline counted from the call would end it
    run(child(dir, 'c', false), { timeoutMs: 1_000 }),
    run(child(dir, 'd'), { timeoutMs: 30_000 }),
  ])
  await until(() => log(dir).length === 2)
  await Bun.sleep(1_100)
  expect(log(dir).sort()).toEqual(['start a', 'start b'])

  letEnd(dir, 'a')
  // c takes a's slot; d waits for the next one, which c gives back as it ends
  await until(() => log(dir).includes('start d'))
  expect(log(dir).slice(2)).toEqual(['end a', 'start c', 'end c', 'start d'])
  letEnd(dir, 'b')
  letEnd(dir, 'd')
  expect((await answers).map((answer) => [answer.exitCode, answer.timedOut])).toEqual([
    [0, false],
    [0, false],
    [0, false],
    [0, false],
  ])
}, 15_000)

test('one more than `waiting` is refused at once, and a caller that gives up leaves the queue', async () => {
  const dir = folder()
  const run = createChildRunner({ running: 1, waiting: 1 })
  const first = run(child(dir, 'a'), { timeoutMs: 30_000 })
  const controller = new AbortController()
  const waiting = run(child(dir, 'b', false), { timeoutMs: 30_000, signal: controller.signal })
  expect(await run(child(dir, 'c', false), { timeoutMs: 30_000 })).toMatchObject({
    exitCode: -1,
    spawnError: 'the Studio already runs 1 processes and 1 wait: try again',
  })
  controller.abort()
  expect(await waiting).toMatchObject({ exitCode: -1, aborted: true })
  // the place it left is free again
  const next = run(child(dir, 'd', false), { timeoutMs: 30_000 })
  letEnd(dir, 'a')
  await Promise.all([first, next])
  expect(log(dir)).toEqual(['start a', 'end a', 'start d', 'end d'])
})

test('every child names a deadline and a command', async () => {
  expect(await captureProcess(['true'], { timeoutMs: 0 })).toMatchObject({
    exitCode: -1,
    spawnError: 'a child runs within a deadline',
  })
  expect(await captureProcess([], { timeoutMs: 1_000 })).toMatchObject({
    spawnError: 'no command to run',
  })
})

test('a child past its deadline is killed with every process it started, deaf to SIGTERM or not', async () => {
  const answer = await captureProcess(
    ['/bin/sh', '-c', `trap '' TERM; (exec sleep 30) & echo $$; echo $!; sleep 30`],
    { timeoutMs: 1_000 },
  )
  expect(answer.timedOut).toBe(true)
  const started = answer.stdout.trim().split('\n').map(Number)
  expect(started).toHaveLength(2)
  for (const pid of started) await until(gone(pid))
}, 15_000)

test('a child that ends leaving work in its group has it put down, deaf to SIGTERM or not, then let go', async () => {
  const changes: GroupChange[] = []
  watchGroups((change) => changes.push(change))
  try {
    // the leader exits at once; what it started stays in its group, one of them deaf to SIGTERM
    const answer = await captureProcess(
      [
        '/bin/sh',
        '-c',
        `ps -o pgid= -p $$; sleep 30 >/dev/null 2>&1 & echo $!; (trap '' TERM; exec sleep 30) >/dev/null 2>&1 & echo $!`,
      ],
      { timeoutMs: 10_000 },
    )
    // the group is the runner's leader's (another test's may be heard meanwhile)
    const [pgid, ...left] = answer.stdout.trim().split('\n').map(Number)
    expect(left).toHaveLength(2)
    const ours = () => changes.filter((change) => Object.values(change)[0] === pgid)
    await until(() => ours().length >= 2)
    expect(ours()).toEqual([{ held: pgid }, { released: pgid }])
    expect(groupAlive(pgid)).toBe(false)
    for (const pid of left) await until(gone(pid))
  } finally {
    watchGroups(() => {})
  }
}, 15_000)

test('a value that would read as an option is no operand', () => {
  expect(operandProblem('-rf', 'the instance name')).toBe(
    'the instance name "-rf" starts with "-", which a command reads as an option',
  )
  expect(operandProblem('--instance=prod', 'the instance name')).toContain('starts with "-"')
  expect(operandProblem('', 'the instance name')).toBe('the instance name is empty')
  expect(operandProblem('astrale-01', 'the instance name')).toBeUndefined()
})

test('a caller that gives up on a running child has it killed', async () => {
  const controller = new AbortController()
  const run = await captureProcess(['/bin/sh', '-c', 'echo running; sleep 30'], {
    timeoutMs: 60_000,
    signal: controller.signal,
    onStdout: () => controller.abort(),
  })
  // killed, not ended: a child left to finish would have exited 0
  expect(run).toMatchObject({ exitCode: -1, aborted: true, timedOut: false })
})
