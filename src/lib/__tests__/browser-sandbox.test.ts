import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'

import type { RunResult } from '../proc'

type Call = { file: string; args: string[]; browserArgs?: string }

const OPENED = { code: 0, stdout: '{"success":true,"data":{}}', stderr: '' }
const FAILED = {
  code: 1,
  stdout: '{"success":false,"error":"CDP response channel closed"}',
  stderr: '',
}
const NESTED = {
  code: 71,
  stdout: '',
  stderr: 'sandbox-exec: sandbox_apply: Operation not permitted',
}

const calls: Call[] = []
let answer: (call: Call) => RunResult = () => OPENED

mock.module('../proc', () => ({
  findOnPath: async () => '/usr/bin/agent-browser',
  run: async (file: string, args: string[], opts?: { env?: NodeJS.ProcessEnv }) => {
    const call = { file, args, browserArgs: opts?.env?.AGENT_BROWSER_ARGS }
    calls.push(call)
    return answer(call)
  },
}))

const { openLocalPage } = await import('../browser/agent-browser')

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
const on = (value: string) => Object.defineProperty(process, 'platform', { ...platform, value })
const open = () => openLocalPage('http://127.0.0.1:4400/', { profile: '/tmp/p', headed: false })
const opens = () => calls.filter(({ args }) => args.includes('open'))
const isProbe = ({ file }: Call) => file === '/usr/bin/sandbox-exec'

beforeEach(() => {
  calls.length = 0
  delete process.env.AGENT_BROWSER_ARGS
  on('darwin')
})
afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
})

describe('openLocalPage', () => {
  test('keeps the sandbox of Chrome when it starts', async () => {
    answer = () => OPENED
    expect((await open()).ok).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.browserArgs).toBeUndefined()
  })

  test('opens without it inside another macOS sandbox, once its first daemon is closed', async () => {
    process.env.AGENT_BROWSER_ARGS = '--lang=fr'
    answer = (call) => (isProbe(call) ? NESTED : call.browserArgs ? OPENED : FAILED)
    expect((await open()).ok).toBe(true)
    expect(opens().map(({ browserArgs }) => browserArgs)).toEqual([
      undefined,
      '--lang=fr,--no-sandbox',
    ])
    expect(calls.at(-2)?.args).toContain('close')
  })

  test.each([
    ['macOS outside a sandbox', 'darwin'],
    ['Linux', 'linux'],
  ])('keeps it when Chrome fails on %s', async (_where, value) => {
    on(value)
    answer = (call) => (isProbe(call) ? OPENED : FAILED)
    expect(await open()).toMatchObject({ ok: false, error: 'CDP response channel closed' })
    expect(opens()).toHaveLength(1)
  })
})
