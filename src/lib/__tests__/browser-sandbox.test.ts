import { afterEach, describe, expect, mock, test } from 'bun:test'

import type { RunResult } from '../proc'

const REFUSED = {
  code: 71,
  stdout: '',
  stderr: 'sandbox-exec: sandbox_apply: Operation not permitted',
}
const runMock = mock(async (_file: string, _args: string[]): Promise<RunResult> => REFUSED)

mock.module('../proc', () => ({ findOnPath: async () => null, run: runMock }))

const { insideMacSandbox } = await import('../browser/agent-browser')

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
const on = (value: string) => Object.defineProperty(process, 'platform', { ...platform, value })

afterEach(() => {
  runMock.mockClear()
  Object.defineProperty(process, 'platform', platform)
})

describe('insideMacSandbox', () => {
  test('is true where macOS refuses a sandbox inside another', async () => {
    on('darwin')
    expect(await insideMacSandbox()).toBe(true)
  })

  test('is false where macOS starts one', async () => {
    on('darwin')
    runMock.mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' })
    expect(await insideMacSandbox()).toBe(false)
  })

  test('is false when the probe cannot run', async () => {
    on('darwin')
    runMock.mockRejectedValueOnce(new Error('ENOENT'))
    expect(await insideMacSandbox()).toBe(false)
  })

  test('does not probe outside macOS', async () => {
    on('linux')
    expect(await insideMacSandbox()).toBe(false)
    expect(runMock).not.toHaveBeenCalled()
  })
})
