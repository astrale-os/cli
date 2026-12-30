import { describe, expect, it } from 'bun:test'

import { close, listenOnFree, PORTS } from '../../__tests__/fixtures/ports'
import { findFreePort, portAnswers, portFree } from '../port'

const BAND = PORTS.port

describe('port', () => {
  it('portFree: true for an unbound port, false once it is bound', async () => {
    const { port, server } = await listenOnFree(BAND, portFree)
    try {
      expect(await portFree(port)).toBe(false)
    } finally {
      await close(server)
    }
  })

  it('findFreePort: skips a busy port for a later free one, and an empty band has none', async () => {
    expect(await findFreePort(BAND.start, 0)).toBeNull()
    const { port, server } = await listenOnFree(BAND, portFree)
    try {
      const next = await findFreePort(port, BAND.span)
      expect(next).not.toBeNull()
      expect(next as number).toBeGreaterThan(port)
    } finally {
      await close(server)
    }
  })

  it('portAnswers: true only while something accepts connections on the port', async () => {
    // ::1 may be unavailable (IPv6 disabled): that must read as "nobody answers", not hang.
    const silent = async (port: number) =>
      !(await portAnswers(port, '127.0.0.1')) && !(await portAnswers(port, '::1'))
    const { port, server } = await listenOnFree(BAND, silent)
    try {
      expect(await portAnswers(port, '127.0.0.1')).toBe(true)
    } finally {
      await close(server)
    }
  })
})
