import { afterEach, describe, expect, test } from 'bun:test'
import { gzipSync } from 'node:zlib'

import { pktLine, readPktLines } from '../pkt-line'
import {
  requestsSideBand,
  routeRequest,
  startGitProxy,
  type GitProxy,
  type GitRelayRequest,
} from '../proxy'

describe('routeRequest maps smart HTTP onto the git Functions', () => {
  test.each([
    ['GET', '/s/info/refs?service=git-upload-pack', { service: 'upload-pack', phase: 'advertise' }],
    [
      'GET',
      '/s/info/refs?service=git-receive-pack',
      { service: 'receive-pack', phase: 'advertise' },
    ],
    ['POST', '/s/git-upload-pack', { service: 'upload-pack', phase: 'exchange' }],
    ['POST', '/s/git-receive-pack', { service: 'receive-pack', phase: 'exchange' }],
  ])('%s %s', (method, url, route) => {
    expect(routeRequest(method, url, 's')).toEqual(route as never)
  })

  test.each([
    ['GET', '/other/info/refs?service=git-upload-pack'],
    ['GET', '/s/info/refs?service=git-upload-archive'],
    ['GET', '/s/info/refs'],
    ['POST', '/s/info/refs'],
    ['GET', '/s/git-upload-pack'],
    ['GET', '/s/HEAD'],
  ])('refuses %s %s', (method, url) => {
    expect(routeRequest(method, url, 's')).toBeUndefined()
  })
})

test('requestsSideBand reads the capabilities of the first push command', () => {
  const zero = '0'.repeat(40)
  const command = (caps: string) => pktLine(`${zero} ${'1'.repeat(40)} refs/heads/main\0${caps}\n`)
  expect(requestsSideBand(command('report-status side-band-64k agent=git/2'))).toBe(true)
  expect(requestsSideBand(command('report-status agent=git/2'))).toBe(false)
  expect(requestsSideBand(new Uint8Array())).toBe(false)
})

describe('the loopback relay', () => {
  let proxy: GitProxy | undefined
  afterEach(async () => {
    await proxy?.close()
    proxy = undefined
  })

  const seen: GitRelayRequest[] = []
  async function start(
    relay: (request: GitRelayRequest) => Promise<never> | Promise<object>,
    maximum = 1024,
  ) {
    seen.length = 0
    proxy = await startGitProxy({
      relay: async (request) => {
        seen.push(request)
        return (await relay(request)) as never
      },
      maximumRequestBytes: maximum,
      describe: (error) => ({ message: `worded: ${error instanceof Error ? error.message : ''}` }),
      tooLarge: () => ({ message: 'too large' }),
    })
    return proxy
  }

  test('listens on loopback under a secret path and refuses anything else', async () => {
    const { url } = await start(async () => ({ mediaType: 'x', body: new Uint8Array() }))
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{24}$/u)
    const guessed = new URL(url)
    guessed.pathname = '/info/refs'
    expect((await fetch(`${guessed}?service=git-upload-pack`)).status).toBe(404)
    expect(seen).toEqual([])
  })

  test('relays an advertisement with the Git-Protocol header and the answer as is', async () => {
    const { url } = await start(async () => ({
      status: 200,
      mediaType: 'application/x-git-upload-pack-advertisement',
      body: (async function* () {
        yield new TextEncoder().encode('000eversion 2\n')
        yield new TextEncoder().encode('0000')
      })(),
    }))
    const response = await fetch(`${url}/info/refs?service=git-upload-pack`, {
      headers: { 'git-protocol': 'version=2' },
    })
    expect(response.headers.get('content-type')).toBe('application/x-git-upload-pack-advertisement')
    expect(await response.text()).toBe('000eversion 2\n0000')
    expect(seen).toEqual([
      { service: 'upload-pack', phase: 'advertise', protocol: 'version=2', body: new Uint8Array() },
    ])
  })

  test('decompresses a gzip request body before relaying it', async () => {
    const { url } = await start(async () => ({ mediaType: 'r', body: new Uint8Array([1]) }))
    await fetch(`${url}/git-upload-pack`, {
      method: 'POST',
      headers: { 'content-encoding': 'gzip' },
      body: gzipSync(Buffer.from('0009done\n')),
    })
    expect(new TextDecoder().decode(seen[0]!.body)).toBe('0009done\n')
  })

  test('a failed advertisement answers an ERR packet git prints as a remote error', async () => {
    const { url } = await start(async () => {
      throw new Error('denied')
    })
    const response = await fetch(`${url}/info/refs?service=git-receive-pack`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'application/x-git-receive-pack-advertisement',
    )
    expect(readPktLines(new Uint8Array(await response.arrayBuffer()))).toEqual([
      'ERR worded: denied',
    ])
  })

  test('a request over the limit is refused before the relay, on band 3 for a side-band push', async () => {
    const { url } = await start(async () => ({ mediaType: 'r', body: new Uint8Array() }), 64)
    const command = pktLine(
      `${'0'.repeat(40)} ${'1'.repeat(40)} refs/heads/main\0report-status side-band-64k\n`,
    )
    const response = await fetch(`${url}/git-receive-pack`, {
      method: 'POST',
      body: new Uint8Array([...command, ...new Uint8Array(200)]),
    })
    const lines = readPktLines(new Uint8Array(await response.arrayBuffer()))
    expect(lines).toEqual(['\u0003too large', null])
    expect(seen).toEqual([])
  })
})
