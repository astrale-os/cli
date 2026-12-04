/**
 * The private channel to `astrale studio` (`--report fd`, fd 3): one socket, both ways.
 *
 * In: under `--embedded`, the CLI's first and only line, the grant (`ServerGrant`): the app's
 * token and the key this server proves itself with. Nothing secret reaches this process any other
 * way: not its environment, not its arguments. Then the CLI's end closing, which is its end.
 *
 * Out: the reports (report.ts), one JSON line each.
 *
 * One reader holds the descriptor from the start, so the grant and the end are never read twice
 * or missed between two readers.
 */
import { createReadStream } from 'node:fs'

import {
  STUDIO_TOKEN_MAX_LENGTH,
  STUDIO_TOKEN_MIN_LENGTH,
  STUDIO_TOKEN_PATTERN,
  type ServerGrant,
} from '../../shared/contracts/launch'
import { pipeLink, type ParentLink } from './parent'

/** The longest grant line read: the token and the key, quoted, with room to spare. */
const GRANT_MAX_BYTES = STUDIO_TOKEN_MAX_LENGTH + 256

export type Grant = ServerGrant['grant']

export interface LaunchChannel {
  /** the CLI's grant, or why there is none: a channel that ended, a line that is not one, or none in time */
  grant(waitMs: number): Promise<Grant>
  /** `astrale studio` is gone when its end closes */
  readonly link: ParentLink
}

/** The grant a line carries, or undefined when it carries none. */
export function grantOf(line: string): Grant | undefined {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return undefined
  }
  const grant = (value as Partial<ServerGrant> | null)?.grant
  if (typeof grant !== 'object' || grant === null) return undefined
  const { token, proofKey } = grant as Record<string, unknown>
  if (
    typeof token !== 'string' ||
    token.length < STUDIO_TOKEN_MIN_LENGTH ||
    token.length > STUDIO_TOKEN_MAX_LENGTH ||
    !STUDIO_TOKEN_PATTERN.test(token)
  )
    return undefined
  if (typeof proofKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proofKey)) return undefined
  return { token, proofKey }
}

/** The channel on `fd`, read from now on. */
export function launchChannel(
  stream: NodeJS.ReadableStream = createReadStream('', { fd: 3, autoClose: false }),
): LaunchChannel {
  let pending = ''
  let line: string | undefined
  let ended = false
  const waiters = new Set<() => void>()
  const wake = () => {
    for (const waiter of [...waiters]) waiter()
  }
  stream.setEncoding?.('utf8')
  const take = (chunk: string | Buffer) => {
    if (line !== undefined) return
    pending += String(chunk)
    const at = pending.indexOf('\n')
    if (at >= 0) {
      line = pending.slice(0, at)
      pending = ''
      wake()
    } else if (Buffer.byteLength(pending) > GRANT_MAX_BYTES) {
      line = ''
      pending = ''
      wake()
    }
  }
  stream.on('data', take)
  const end = () => {
    ended = true
    wake()
  }
  stream.once('end', end)
  stream.once('close', end)
  stream.once('error', end)

  return {
    grant(waitMs) {
      return new Promise((resolve, reject) => {
        const settle = () => {
          if (line !== undefined) {
            done()
            const grant = grantOf(line)
            line = '' // read once: the secret is not kept here
            return grant
              ? resolve(grant)
              : reject(new Error('the channel’s first line is not a grant'))
          }
          if (ended) {
            done()
            reject(new Error('astrale studio ended before it handed the grant'))
          }
        }
        const timer = setTimeout(() => {
          done()
          reject(new Error(`no grant on the channel within ${waitMs} ms`))
        }, waitMs)
        const done = () => {
          clearTimeout(timer)
          waiters.delete(settle)
        }
        waiters.add(settle)
        settle()
      })
    },
    link: {
      watch(gone) {
        if (ended) {
          gone('astrale studio ended')
          return () => {}
        }
        return pipeLink(stream, 'astrale studio ended').watch(gone)
      },
    },
  }
}
