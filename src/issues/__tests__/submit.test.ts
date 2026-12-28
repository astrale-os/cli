import { issuer } from '@astrale-os/sdk/auth'
import { ResponseError, TransportError } from '@astrale-os/sdk/client'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { refusedForNow, routedDomain } from '../../__tests__/fixtures/routed-domain'
import { createPathCall } from '../../connection'
import { ISSUE_REPORT_PATH, ReportRefused, submitIssue, type IssuePayload } from '../submit'

type ResponseArguments = ConstructorParameters<typeof ResponseError>
const INVOCATION = { source: issuer.accept('https://admin.test'), id: 'submission' }

/** A Kernel answer to `reportIssue`, as the Kernel client raises it. */
function answer(code: number, reason?: { code: string; details: Record<string, unknown> }) {
  return new ResponseError(
    code as ResponseArguments[0],
    'Answered by the Kernel.',
    INVOCATION,
    reason as ResponseArguments[3],
  )
}

let directory: string
const scope = {
  principal: 'alice',
  kernelIssuer: 'https://admin.test/api',
  domainIssuer: 'https://admin-domain.test',
}
const content = {
  title: 'A request failed',
  body: 'Context and reproduction',
  context: { observedAt: '2026-09-28', instance: { issuer: 'https://staging.test' } },
}
const receipt = { id: 'issue-id', reference: 'ASTRALE-42' }
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'astrale-report-'))
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('issue delivery', () => {
  it.each([5001, 5002] as const)(
    'sends a report answered %i once more, under the same id',
    async (code) => {
      const unavailable = new ResponseError(code, 'Unavailable', {
        source: issuer.accept('https://admin.test'),
        id: 'submission',
      })
      const requests: IssuePayload[] = []
      const send = mock(async (payload: IssuePayload) => {
        requests.push(payload)
        if (requests.length === 1) throw unavailable
        return receipt
      })
      await expect(submitIssue({ content, scope, directory, send })).resolves.toEqual(receipt)
      expect(requests).toHaveLength(2)
      expect(requests[0]).toEqual(requests[1])
      const alwaysUnavailable = mock(async () => {
        if (alwaysUnavailable.mock.calls.length > 2) throw new Error('sent again without end')
        throw unavailable
      })
      const failure = await submitIssue({
        content,
        scope,
        directory,
        send: alwaysUnavailable,
      }).catch((error: unknown) => error)
      const sends = alwaysUnavailable.mock.calls.length
      expect(sends > 2 ? 'an issue report is sent again without end' : `${sends} sends`).toBe(
        '2 sends',
      )
      expect(failure).toMatchObject({ code: 'ISSUE_NOT_CONFIRMED' })
      expect(await readdir(directory)).toHaveLength(1)
    },
  )
  it('durably writes private exact input before sending and clears it only after a valid receipt', async () => {
    const send = mock(async (payload: IssuePayload) => {
      const path = join(directory, `${payload.requestId}.json`)
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
        version: 1,
        scope,
        payload: { ...content, requestId: payload.requestId },
      })
      expect((await stat(path)).mode & 0o777).toBe(0o600)
      return receipt
    })
    await expect(submitIssue({ content, scope, directory, send })).resolves.toEqual(receipt)
    expect(send).toHaveBeenCalledTimes(1)
    expect(await readdir(directory)).toEqual([])
  })

  it('retains the same key and metadata after a lost response, without recollecting context', async () => {
    let original: IssuePayload | undefined
    await expect(
      submitIssue({
        content,
        scope,
        directory,
        send: async (payload) => {
          original = payload
          throw new Error('Response lost after commit')
        },
      }),
    ).rejects.toMatchObject({
      code: 'ISSUE_NOT_CONFIRMED',
      hint: expect.stringContaining('astrale issue --retry'),
    })
    const send = mock(async (payload: IssuePayload) => {
      expect(payload).toEqual(original!)
      return receipt
    })
    await expect(
      submitIssue({ retry: original!.requestId, scope, directory, send }),
    ).resolves.toEqual(receipt)
    expect(await readdir(directory)).toEqual([])
  })

  it.each(['principal', 'kernelIssuer', 'domainIssuer'] as const)(
    'refuses a retry under a changed %s',
    async (field) => {
      let requestId = ''
      await submitIssue({
        content,
        scope,
        directory,
        send: async (payload) => {
          requestId = payload.requestId
          throw new Error('offline')
        },
      }).catch(() => {})
      const send = mock(async () => receipt)
      await expect(
        submitIssue({ retry: requestId, scope: { ...scope, [field]: 'other' }, directory, send }),
      ).rejects.toMatchObject({ code: 'ISSUE_RETRY_SCOPE_CHANGED' })
      expect(send).not.toHaveBeenCalled()
      expect(await readdir(directory)).toHaveLength(1)
    },
  )

  it('rejects path traversal and never sends a missing retry', async () => {
    const send = mock(async () => receipt)
    await expect(
      submitIssue({ retry: '../../credentials', scope, directory, send }),
    ).rejects.toMatchObject({ code: 'ISSUE_RETRY_INVALID' })
    await expect(
      submitIssue({ retry: '00000000-0000-4000-8000-000000000001', scope, directory, send }),
    ).rejects.toMatchObject({ code: 'ISSUE_RETRY_UNAVAILABLE' })
    expect(send).not.toHaveBeenCalled()
  })

  /** Refusals of the report itself, which sending the same request again does not help, as Admin gives them. */
  const REJECTED = [
    answer(1003, {
      code: 'FUNCTION_INPUT_INVALID',
      details: {
        issues: [
          {
            code: 'VALUE_SCHEMA_INSTANCE_INVALID',
            path: '/context/project/packages/0/name',
            message: 'String exceeds maxLength.',
          },
        ],
      },
    }),
    // The same check by the SDK, when the call went straight to the Domain.
    answer(1003, { code: 'CALLABLE_INPUT_INVALID', details: {} }),
    answer(1003, { code: 'INVALID_REPORT', details: {} }),
    answer(4001, { code: 'REPORT_REQUEST_CONFLICT', details: {} }),
  ]

  /** Every other refusal: the same request can be accepted later, or this CLI cannot tell. */
  const PASSING = [
    // Several reports arrived together, eight times in a row.
    answer(4001, { code: 'MUTATION_PRECONDITION_FAILED', details: { phase: 'preState' } }),
    answer(4001, { code: 'ISSUE_REPORTING_NOT_CONFIGURED', details: {} }),
    answer(4001, { code: 'REPORT_SENDER_NOT_REGISTERED', details: {} }),
    answer(4001, { code: 'PROJECT_ARCHIVED', details: {} }),
    answer(4001, { code: 'A_REASON_OF_A_LATER_ADMIN', details: {} }),
    answer(4001),
    answer(1002),
    answer(1003),
    answer(1003, { code: 'A_REASON_OF_A_LATER_ADMIN', details: {} }),
    // The code of one refusal beside the reason of another is neither.
    answer(4001, { code: 'INVALID_REPORT', details: {} }),
    answer(2001),
    answer(2002),
    answer(2004),
    answer(3001),
    answer(3002),
  ]

  it('shows a refusal of the report itself, sent once, as it is and keeps nothing', async () => {
    for (const refusal of REJECTED) {
      const send = mock(async () => {
        throw refusal
      })
      await expect(submitIssue({ content, scope, directory, send })).rejects.toBe(refusal)
      expect(send).toHaveBeenCalledTimes(1)
      expect(await readdir(directory)).toEqual([])
    }
  })

  it('keeps a request refused for anything else, and says how to retry and how to drop it', async () => {
    for (const refusal of PASSING) {
      let requestId = ''
      const send = mock(async (payload: IssuePayload) => {
        requestId = payload.requestId
        throw refusal
      })
      const failure = await submitIssue({ content, scope, directory, send }).catch((cause) => cause)
      expect(send).toHaveBeenCalledTimes(1)
      expect(await readdir(directory)).toEqual([`${requestId}.json`])
      const file = join(directory, `${requestId}.json`)
      const kept = `The request is saved in ${file}: delete that file to drop it. Once the cause of the refusal is gone, retry without changing its context: astrale issue --retry ${requestId}`
      expect(failure).toBeInstanceOf(ReportRefused)
      expect(failure).toMatchObject({ refusal, kept })
      expect(failure.kept).not.toContain('may have created')

      // Refused again, still nothing of it can exist. Then it is accepted, under the same id.
      const again = submitIssue({ retry: requestId, scope, directory, send })
      await expect(again).rejects.toMatchObject({ refusal, kept })
      const accept = mock(async (_: IssuePayload) => receipt)
      await expect(
        submitIssue({ retry: requestId, scope, directory, send: accept }),
      ).resolves.toEqual(receipt)
      expect(accept.mock.calls[0]![0]).toEqual({ ...content, requestId })
      expect(await readdir(directory)).toEqual([])
    }
  })

  it('keeps the request for --retry only when the outcome is unknown, naming why', async () => {
    const lost = TransportError.invocation('The response was lost.', {
      phase: 'receive',
      delivery: 'unknown',
    })
    for (const [failure, summary] of [
      // A defect of the Function can follow its write.
      [answer(5000), '(5000)'],
      [answer(4005), '(4005)'],
      [answer(4004), '(4004)'],
      [lost, 'The response was lost (TRANSPORT_ERROR)'],
    ] as const) {
      await rm(directory, { recursive: true, force: true })
      const send = mock(async () => {
        throw failure
      })
      await expect(submitIssue({ content, scope, directory, send })).rejects.toMatchObject({
        code: 'ISSUE_NOT_CONFIRMED',
        message: expect.stringContaining(summary),
        hint: expect.stringContaining('astrale issue --retry'),
      })
      expect(send).toHaveBeenCalledTimes(1)
      expect(await readdir(directory)).toHaveLength(1)
    }
  })

  it('says that a report answered unknown twice may exist, and never not to retry', async () => {
    const send = mock(async () => {
      throw new ResponseError(5002, 'Unknown; do not retry automatically.', INVOCATION)
    })
    const failure = await submitIssue({ content, scope, directory, send }).catch((cause) => cause)
    expect(send).toHaveBeenCalledTimes(2)
    expect(failure).toMatchObject({
      code: 'ISSUE_NOT_CONFIRMED',
      message:
        'Admin has not confirmed the report: The Kernel could not say how this request ended (5002). It may already exist. The original request is saved.',
      hint: expect.stringContaining('Retry without changing its context: astrale issue --retry'),
    })
    // One that never left this machine cannot exist.
    const unsent = TransportError.invocation('Not sent.', { phase: 'send', delivery: 'not-sent' })
    const kept = submitIssue({
      content,
      scope,
      directory,
      send: async () => Promise.reject(unsent),
    })
    expect((await kept.catch((cause) => cause)).message).toBe(
      'Admin has not confirmed the report: Not sent (TRANSPORT_ERROR). The original request is saved.',
    )
  })

  it('resends at once a request the Kernel ran nothing for because its snapshot advanced', async () => {
    const stale = answer(4001, { code: 'MUTATION_SNAPSHOT_STALE', details: {} })
    const send = mock(async () => {
      if (send.mock.calls.length === 1) throw stale
      return receipt
    })
    await expect(submitIssue({ content, scope, directory, send })).resolves.toEqual(receipt)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('keeps a request that may have created the report, unless the report itself is refused', async () => {
    for (const refusal of [...PASSING, ...REJECTED]) {
      const rejected = REJECTED.includes(refusal)
      let requestId = ''
      const send = mock(async (payload: IssuePayload) => {
        requestId = payload.requestId
        throw send.mock.calls.length === 1 ? answer(5001) : refusal
      })
      const said = () => {
        const refused = `Admin refused the report when it was sent again: Answered by the Kernel (${refusal.code}). An earlier send may have created it`
        return rejected
          ? {
              code: 'ISSUE_REFUSED',
              message: `${refused}.`,
              hint: 'Look for it with `astrale issue list`. The request is not kept: Admin refused the report itself.',
            }
          : {
              code: 'ISSUE_NOT_CONFIRMED',
              message: `${refused}, so the original request is saved.`,
              hint: `Look for it with \`astrale issue list\`. The request is saved in ${join(directory, `${requestId}.json`)}: delete that file to drop it. If the report is not there, retry without changing its context once the cause of the refusal is gone: astrale issue --retry ${requestId}`,
            }
      }
      const failure = await submitIssue({ content, scope, directory, send }).catch((cause) => cause)
      expect(send).toHaveBeenCalledTimes(2)
      expect(failure).toMatchObject(said())
      expect(await readdir(directory)).toEqual(rejected ? [] : [`${requestId}.json`])

      // The same on a retry, after an answer that was lost.
      requestId = await savedAfter(async () => Promise.reject(answer(5002)), rejected ? 1 : 2)
      const retried = await submitIssue({
        retry: requestId,
        scope,
        directory,
        send: async () => Promise.reject(refusal),
      }).catch((cause) => cause)
      expect(retried).toMatchObject(said())
      expect(await readdir(directory)).toHaveLength(rejected ? 0 : 2)
      await rm(directory, { recursive: true, force: true })
    }
  })

  /** The id of the request a report leaves saved when `send` fails it. */
  async function savedAfter(send: (payload: IssuePayload) => Promise<unknown>, files = 1) {
    let requestId = ''
    await expect(
      submitIssue({
        content,
        scope,
        directory,
        send: (payload) => {
          requestId = payload.requestId
          return send(payload)
        },
      }),
    ).rejects.toMatchObject({ code: 'ISSUE_NOT_CONFIRMED' })
    const saved = await readdir(directory)
    expect(saved).toHaveLength(files)
    expect(saved).toContain(`${requestId}.json`)
    return requestId
  }

  it('does not say that a request no send of which can have created the report may have', async () => {
    const unsent = TransportError.invocation('Offline.', { phase: 'connect', delivery: 'not-sent' })
    const undispatched = async (payload: IssuePayload) => {
      const wire = routedDomain({
        domain: () => refusedForNow('SERVER_DRAINING', true, 10_000),
      })
      try {
        return await wire.session.call(createPathCall(ISSUE_REPORT_PATH, payload))
      } finally {
        wire.session.close()
      }
    }
    for (const first of [async () => Promise.reject(unsent), undispatched]) {
      for (const refusal of [REJECTED[0]!, answer(2004)]) {
        const requestId = await savedAfter(first)
        // Still unsent by a retry: still nothing to look for.
        await expect(
          submitIssue({ retry: requestId, scope, directory, send: first }),
        ).rejects.toMatchObject({ code: 'ISSUE_NOT_CONFIRMED' })
        const failure = await submitIssue({
          retry: requestId,
          scope,
          directory,
          send: async () => Promise.reject(refusal),
        }).catch((cause) => cause)
        if (refusal === REJECTED[0]) expect(failure).toBe(refusal)
        else expect(failure).toMatchObject({ refusal, kept: expect.any(String) })
        expect(await readdir(directory)).toHaveLength(refusal === REJECTED[0] ? 0 : 1)
        await rm(directory, { recursive: true, force: true })
      }
    }
    // A retry whose own outcome is unknown takes that proof away.
    const requestId = await savedAfter(async () => Promise.reject(unsent))
    for (const [failure, message] of [
      [answer(5002), 'has not confirmed'],
      [answer(2004), 'An earlier send may have created it'],
    ] as const) {
      await expect(
        submitIssue({
          retry: requestId,
          scope,
          directory,
          send: async () => {
            // Stopped here, the next command cannot tell what became of this send.
            expect(await readFile(join(directory, `${requestId}.json`), 'utf8')).not.toContain(
              'ranNothing',
            )
            throw failure
          },
        }),
      ).rejects.toMatchObject({ message: expect.stringContaining(message) })
    }
  })

  it('sends a refusal passed on once more, after the delay it asks for and within the time', async () => {
    for (const [timeoutMs, delays] of [
      [5_000, [1_000]],
      [500, []],
    ] as const) {
      const slept: number[] = []
      const left: number[] = []
      const wire = routedDomain({
        domain: () => refusedForNow('SERVER_DRAINING', undefined, 1_000),
      })
      await expect(
        submitIssue({
          content,
          scope,
          directory,
          timeoutMs,
          sleep: async (ms) => void slept.push(ms),
          send: (payload, remaining) => {
            left.push(remaining)
            return wire.session.call(createPathCall(ISSUE_REPORT_PATH, payload))
          },
        }),
      ).rejects.toMatchObject({ code: 'ISSUE_NOT_CONFIRMED' })
      wire.session.close()
      expect(slept).toEqual([...delays])
      expect(wire.sends.domain).toBe(delays.length + 1)
      expect(Math.max(...left)).toBeLessThanOrEqual(timeoutMs)
    }
  })

  it('leaves alone what the transport already sent again for as long as it could', async () => {
    const wire = routedDomain({
      timeoutMs: 1_000,
      domain: () => refusedForNow('SERVER_DRAINING', true),
    })
    await expect(
      submitIssue({
        content,
        scope,
        directory,
        send: (payload) => wire.session.call(createPathCall(ISSUE_REPORT_PATH, payload)),
      }),
    ).rejects.toMatchObject({ code: 'ISSUE_NOT_CONFIRMED' })
    expect(wire.sends.domain).toBe(2)
    wire.session.close()
  })

  it('does not say that a refused request may exist when each send before was proven to have run nothing', async () => {
    const denied = { error: { code: 2004, message: 'Access denied.' } }
    const stale = {
      error: {
        code: 4001,
        message: 'Stale.',
        data: { code: 'MUTATION_SNAPSHOT_STALE', details: {} },
      },
    }
    for (const first of [refusedForNow('SERVER_DRAINING', true), stale]) {
      const wire = routedDomain({ domain: (send) => (send === 1 ? first : denied) })
      const send = (payload: IssuePayload) =>
        wire.session.call(createPathCall(ISSUE_REPORT_PATH, payload))
      await expect(submitIssue({ content, scope, directory, send })).rejects.toMatchObject({
        refusal: { code: 2004 },
      })
      expect(wire.sends.domain).toBe(2)
      expect(await readdir(directory)).toHaveLength(1)
      await rm(directory, { recursive: true, force: true })
      wire.session.close()
    }
  })

  it('does not say that a refused request may exist after the Kernel declared each send before undispatched', async () => {
    const wire = routedDomain({
      kernel: (send) =>
        send === 1
          ? refusedForNow('SERVER_DRAINING', true)
          : { error: { code: 2004, message: 'Access denied.' } },
      domain: () => ({ value: receipt }),
    })
    const send = (payload: IssuePayload) =>
      wire.session.call(createPathCall(ISSUE_REPORT_PATH, payload))
    await expect(submitIssue({ content, scope, directory, send })).rejects.toMatchObject({
      refusal: { code: 2004 },
    })
    expect(wire.sends).toEqual({ kernel: 2, domain: 0 })
    expect(await readdir(directory)).toHaveLength(1)
    wire.session.close()
  })

  it('keeps a request the transport sent to the Kernel again before it was refused', async () => {
    const wire = routedDomain({
      kernel: (send) =>
        send === 1
          ? refusedForNow('INSTANCE_MAINTENANCE')
          : { error: { code: 2004, message: 'Access denied.' } },
      domain: () => ({ value: receipt }),
    })
    const send = (payload: IssuePayload) =>
      wire.session.call(createPathCall(ISSUE_REPORT_PATH, payload))
    await expect(submitIssue({ content, scope, directory, send })).rejects.toMatchObject({
      code: 'ISSUE_NOT_CONFIRMED',
    })
    expect(wire.sends).toEqual({ kernel: 2, domain: 0 })
    expect(await readdir(directory)).toHaveLength(1)
    wire.session.close()
  })

  it('refuses, naming the field or input path, a request that can never be sent', async () => {
    const send = mock(async () => receipt)
    for (const [refused, message] of [
      [{ ...content, title: 'T'.repeat(101) }, 'The title has 101 characters; the limit is 100.'],
      [{ ...content, body: 'before\u0000after' }, 'The body contains a NUL character (U+0000)'],
      [{ ...content, body: 'lone \ud800' }, 'The body contains an unpaired surrogate'],
      [
        { ...content, context: { project: { name: 'orders\u0000' } } },
        'The report cannot be sent: Portable strings must not contain U+0000 at /context/project/name.',
      ],
    ] as const) {
      await expect(submitIssue({ content: refused, scope, directory, send })).rejects.toMatchObject(
        { code: 'ISSUE_INPUT_INVALID', message: expect.stringContaining(message) },
      )
    }
    expect(send).not.toHaveBeenCalled()
    expect(await readdir(directory)).toEqual([])

    // Saved by an earlier CLI that allowed 200-character titles: no retry can send it.
    const requestId = '00000000-0000-4000-8000-000000000002'
    const path = join(directory, `${requestId}.json`)
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        scope,
        payload: { ...content, title: 'T'.repeat(150), requestId },
      }),
    )
    await expect(submitIssue({ retry: requestId, scope, directory, send })).rejects.toMatchObject({
      code: 'ISSUE_INPUT_INVALID',
      message: 'The title has 150 characters; the limit is 100.',
    })
    expect(send).not.toHaveBeenCalled()
    expect(await readdir(directory)).toEqual([])
  })

  it('does not dispatch if the request cannot be saved', async () => {
    const send = mock(async () => receipt)
    await expect(
      submitIssue({ content, scope, directory: '/dev/null/invalid', send }),
    ).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
  })
})
