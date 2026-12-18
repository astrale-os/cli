/** Git's pkt-line framing, as smart HTTP carries it: a 4-hex-digit length, then the payload. */

const encoder = new TextEncoder()

/** The longest payload one pkt-line holds (65520 bytes in all, its 4-byte length included). */
export const MAXIMUM_PKT_PAYLOAD = 65_516

/** One data pkt-line holding `payload`. */
export function pktLine(payload: string | Uint8Array): Uint8Array {
  const bytes = typeof payload === 'string' ? encoder.encode(payload) : payload
  if (bytes.byteLength > MAXIMUM_PKT_PAYLOAD) {
    throw new RangeError(`A pkt-line holds at most ${MAXIMUM_PKT_PAYLOAD} bytes.`)
  }
  const out = new Uint8Array(bytes.byteLength + 4)
  out.set(encoder.encode((bytes.byteLength + 4).toString(16).padStart(4, '0')), 0)
  out.set(bytes, 4)
  return out
}

/** The flush packet `0000`. */
export const FLUSH = encoder.encode('0000')

/**
 * An `ERR` packet: git stops at once and prints `fatal: remote error: <message>`. The message is
 * one line, cut to fit one packet.
 */
export function errPacket(message: string): Uint8Array {
  const line = message.replace(/\s*\n\s*/gu, ' ').trim()
  return pktLine(`ERR ${line}`.slice(0, 1_000))
}

/** A side-band packet on band 3: git stops and prints `remote error: <message>`. */
export function fatalBand(message: string): Uint8Array {
  const text = encoder.encode(
    `${message
      .replace(/\s*\n\s*/gu, ' ')
      .trim()
      .slice(0, 1_000)}`,
  )
  const payload = new Uint8Array(text.byteLength + 1)
  payload[0] = 3
  payload.set(text, 1)
  return pktLine(payload)
}

/** Read the pkt-lines of a buffer, `null` for a flush: for tests and diagnostics. */
export function readPktLines(buffer: Uint8Array): (string | null)[] {
  const decoder = new TextDecoder()
  const lines: (string | null)[] = []
  let offset = 0
  while (offset < buffer.byteLength) {
    const header = decoder.decode(buffer.subarray(offset, offset + 4))
    if (!/^[0-9a-f]{4}$/u.test(header))
      throw new SyntaxError(`Invalid pkt-line length "${header}".`)
    const length = Number.parseInt(header, 16)
    if (length === 0) {
      lines.push(null)
      offset += 4
      continue
    }
    if (length < 4 || offset + length > buffer.byteLength) {
      throw new SyntaxError(`Truncated pkt-line of length ${length}.`)
    }
    lines.push(decoder.decode(buffer.subarray(offset + 4, offset + length)))
    offset += length
  }
  return lines
}
