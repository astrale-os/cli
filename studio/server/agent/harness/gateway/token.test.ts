import { expect, test } from 'bun:test'

import type { HarnessGatewayConfig } from '../../../../shared/contracts/agent'

import { HarnessTokenBroker, HarnessTokenError } from './token'

function jwt(audience: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none' })}.${encode({ aud: audience, exp: Math.floor(Date.now() / 1000) + 3600 })}.signature`
}

const acquire = (
  broker: HarnessTokenBroker,
  auth: HarnessGatewayConfig['auth'],
  audience = 'https://gateway.example',
) => broker.acquireGatewayToken({ enabled: true, baseUrl: audience, auth }, audience)

async function failure(pending: Promise<unknown>): Promise<string> {
  const error = await pending.then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(HarnessTokenError)
  return (error as HarnessTokenError).kind
}

test('a static token is trimmed, and a blank one is refused', async () => {
  const broker = new HarnessTokenBroker()
  expect(await acquire(broker, { mode: 'token', token: ' x ' })).toBe('x')
  expect(await failure(acquire(broker, { mode: 'token', token: ' ' }))).toBe('config')
})

test('mints once per audience and instance, coalescing concurrent callers', async () => {
  const calls: { command: readonly string[]; timeoutMs: number }[] = []
  const broker = new HarnessTokenBroker({
    run: async (command, options) => {
      calls.push({ command, timeoutMs: options.timeoutMs })
      await Promise.resolve()
      const audience = command[command.indexOf('--audience') + 1]!
      return { exitCode: 0, stdout: `${jwt(audience)}\n`, stderr: '', timedOut: false }
    },
  })
  const audience = 'https://gateway.example'
  const [first, second] = await Promise.all([
    acquire(broker, { mode: 'mint', instance: 'prod' }),
    acquire(broker, { mode: 'mint', instance: 'prod' }),
  ])
  expect(second).toBe(first!)
  expect(await acquire(broker, { mode: 'mint', instance: 'prod' })).toBe(first!)
  expect(calls).toEqual([
    {
      command: ['astrale', 'token', '--audience', audience, '--ttl', '240', '--raw', '-i', 'prod'],
      timeoutMs: 12_000,
    },
  ])

  await acquire(broker, { mode: 'mint', instance: 'staging' })
  await acquire(broker, { mode: 'mint', instance: 'prod' }, 'https://two.example')
  expect(calls).toHaveLength(3)
})

test('turns failed, cut short, blank, or wrong-audience mint output into a typed failure', async () => {
  const ran = { exitCode: 0, stderr: '', timedOut: false }
  for (const result of [
    { ...ran, exitCode: 7, stdout: '', stderr: 'not signed in' },
    { ...ran, stdout: jwt('https://gateway.example'), timedOut: true },
    { ...ran, stdout: ' ' },
    { ...ran, stdout: jwt('https://other.example') },
  ]) {
    const broker = new HarnessTokenBroker({ run: async () => result })
    expect(await failure(acquire(broker, { mode: 'mint' }))).toBe('mint-failed')
  }
})
