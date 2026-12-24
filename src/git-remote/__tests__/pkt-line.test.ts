import { expect, test } from 'bun:test'

import {
  errPacket,
  fatalBand,
  FLUSH,
  MAXIMUM_PKT_PAYLOAD,
  pktLine,
  readPktLines,
} from '../pkt-line'

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

test('a pkt-line is its length in 4 hex digits, the length included, then its payload', () => {
  expect(text(pktLine('# service=git-upload-pack\n'))).toBe('001e# service=git-upload-pack\n')
  expect(text(pktLine(''))).toBe('0004')
  expect(text(FLUSH)).toBe('0000')
  expect(() => pktLine(new Uint8Array(MAXIMUM_PKT_PAYLOAD + 1))).toThrow(RangeError)
})

test('an ERR packet holds one line git prints as a remote error', () => {
  expect(readPktLines(errPacket('No access.\nAsk an administrator.'))).toEqual([
    'ERR No access. Ask an administrator.',
  ])
})

test('a band-3 packet carries a fatal message to a push that asked for side-band', () => {
  const packet = fatalBand('Too large.')
  expect(packet[4]).toBe(3)
  expect(text(packet.subarray(5))).toBe('Too large.')
})

test('readPktLines reads data and flush packets and refuses a truncated one', () => {
  const buffer = new Uint8Array([...pktLine('a\n'), ...FLUSH, ...pktLine('b')])
  expect(readPktLines(buffer)).toEqual(['a\n', null, 'b'])
  expect(() => readPktLines(new TextEncoder().encode('00ffab'))).toThrow(SyntaxError)
})
