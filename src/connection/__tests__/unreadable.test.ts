import type { Fetch } from '@astrale-os/sdk/client'

import { issuer } from '@astrale-os/sdk/auth'
import { ResponseError } from '@astrale-os/sdk/client'
import { ClientSession } from '@astrale-os/sdk/client/session'
import { Path } from '@astrale-os/sdk/graph/path'
import { bundle } from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'

import pkg from '../../../package.json' with { type: 'json' }
import { AstraleError } from '../../errors'
import { resolveInstalledDomainView } from '../../lib/view/resolve'
import { classifyFailure } from '../errors'
import { createClientSessionOptions } from '../session'
import { CliOutdatedError, decodingKernelAnswers, unreadableData } from '../unreadable'
import { INTROSPECTION, NEWER_DOMAIN } from './failure-fixtures'

const KERNEL = issuer.accept('https://kernel.example')
const WHOAMI = Object.freeze({
  target: Path.parse('/:kernel.astrale.ai:function.whoami').raw,
  input: {},
})

/** A Kernel that answers each Schema read with `introspection` and every other call with a value. */
function kernel(introspection: (requestId: number) => Response): ClientSession {
  const fetch: Fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body)) as {
      requestId: number
      call: { target: string }
    }
    if (request.call.target !== WHOAMI.target) return introspection(request.requestId)
    return new Response(
      JSON.stringify({
        requestId: request.requestId,
        invocation: { source: KERNEL, id: `call-${request.requestId}` },
        result: 'answered',
      }),
      { headers: { 'cache-control': 'no-store', 'content-type': 'application/vnd.astrale+json' } },
    )
  }
  return decodingKernelAnswers(
    new ClientSession(
      createClientSessionOptions(
        { url: `${KERNEL}/invoke`, kernelIssuer: KERNEL },
        fetch,
        undefined,
        5_000,
        {
          read: () => undefined,
          write: () => undefined,
        },
      ),
    ),
  )
}

/** The binary Schema introspection answer the Kernel serves. */
function binary(body: string, mediaType = INTROSPECTION) {
  return (requestId: number) =>
    new Response(new TextEncoder().encode(body), {
      headers: {
        'content-type': mediaType,
        'cache-control': 'no-store',
        'x-astrale-request-id': String(requestId),
        'x-astrale-binary-headers': '-',
        'x-astrale-invocation': `${encodeURIComponent(KERNEL)};call-${requestId}`,
      },
    })
}

async function failure(pending: Promise<unknown>): Promise<unknown> {
  return pending.then(
    () => {
      throw new Error('The read succeeded.')
    },
    (error: unknown) => error,
  )
}

describe('received data this CLI cannot read', () => {
  /** @evidence TEST-CLI-CONNECTION-UNREADABLE-BUNDLE-IS-OUTDATED */
  test('a Bundle with a field this CLI does not know names the Domain, the field and the update', async () => {
    const session = kernel(binary(NEWER_DOMAIN.bundle))
    try {
      const error = await failure(session.schema.bundle(NEWER_DOMAIN.origin))
      expect(error).toBeInstanceOf(CliOutdatedError)
      const outdated = error as CliOutdatedError
      expect(outdated.message).toStartWith(
        `This CLI (${pkg.version}) cannot read the installed Domain Bundle of ${NEWER_DOMAIN.origin}: ${NEWER_DOMAIN.pointer}: `,
      )
      expect(outdated.details).toMatchObject({
        cliVersion: pkg.version,
        refusals: [{ code: 'STRUCTURE_UNKNOWN_FIELD', pointer: NEWER_DOMAIN.pointer }],
      })
      expect(classifyFailure(error)).toMatchObject({
        kind: 'simple',
        code: 'CLI_OUTDATED',
        hint: expect.stringMatching(/astrale update; .*: astrale update --channel beta$/u),
      })
    } finally {
      session.close()
    }
  })

  /** @evidence TEST-CLI-CONNECTION-UNREADABLE-BUNDLE-IS-OUTDATED */
  test('opening a View of a Domain whose Bundle a newer SDK built says to update the CLI', async () => {
    const session = kernel(binary(NEWER_DOMAIN.bundle))
    try {
      const error = await failure(
        resolveInstalledDomainView(
          { session, target: { url: KERNEL } },
          `/:${NEWER_DOMAIN.origin}:view.board`,
        ),
      )
      expect(classifyFailure(error)).toMatchObject({ kind: 'simple', code: 'CLI_OUTDATED' })
    } finally {
      session.close()
    }
  })

  /** @evidence TEST-CLI-CONNECTION-UNREADABLE-ANSWER-IS-OUTDATED */
  test.each([
    [
      'Domain information with a field this CLI does not know',
      binary(JSON.stringify({ ...JSON.parse(NEWER_DOMAIN.inspect), purge: { after: 'P30D' } })),
    ],
    [
      'an answer in a format this CLI does not know',
      binary(NEWER_DOMAIN.inspect, 'application/vnd.astrale.schema-introspection.v5+json'),
    ],
  ])('%s is outdated, never internal', async (_case, answer) => {
    const session = kernel(answer)
    try {
      const error = await failure(session.schema.inspect(NEWER_DOMAIN.origin))
      expect(classifyFailure(error)).toMatchObject({
        kind: 'simple',
        code: 'CLI_OUTDATED',
        message: expect.stringContaining(
          `This CLI (${pkg.version}) cannot read the installed Domain ${NEWER_DOMAIN.origin}: `,
        ),
      })
    } finally {
      session.close()
    }
  })

  /** @evidence TEST-CLI-CONNECTION-UNREADABLE-KEEPS-OTHER-FAILURES */
  test('Kernel refusals and the CLI own failures keep their identity; other members still work', async () => {
    const refused = kernel(
      (requestId) =>
        new Response(
          JSON.stringify({
            error: {
              code: 1003,
              message: 'Schema not found.',
              data: { code: 'SCHEMA_NOT_FOUND', details: {} },
            },
            requestId,
            invocation: { source: KERNEL, id: `call-${requestId}` },
          }),
          {
            status: 400,
            headers: {
              'cache-control': 'no-store',
              'content-type': 'application/vnd.astrale+json',
            },
          },
        ),
    )
    try {
      expect(await failure(refused.schema.inspect(NEWER_DOMAIN.origin))).toBeInstanceOf(
        ResponseError,
      )
      expect(await refused.call(WHOAMI)).toBe('answered')
      expect(refused.schema).toBe(refused.schema)
    } finally {
      refused.close()
    }
    const own = new AstraleError('OWN', 'The CLI refused.')
    const session = decodingKernelAnswers({
      schema: { inspect: async () => Promise.reject(own) },
    } as unknown as ClientSession)
    expect(await failure(session.schema.inspect(NEWER_DOMAIN.origin))).toBe(own)
  })

  test("the SDK's Bundle refusal is recognized by name and shape, wherever it is wrapped", () => {
    let refusal: unknown
    try {
      bundle.decode(new TextEncoder().encode('{"format":"not-a-bundle"}'))
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(bundle.Error)
    const diagnostics = (refusal as InstanceType<typeof bundle.Error>).diagnostics
    for (const wrapped of [
      refusal,
      new Error('outer', { cause: new Error('inner', { cause: refusal }) }),
    ]) {
      const outdated = unreadableData(wrapped)
      expect(outdated).toBeInstanceOf(CliOutdatedError)
      expect(outdated?.details).toEqual({
        cliVersion: pkg.version,
        refusals: diagnostics.map(({ code, pointer, message }) => ({ code, pointer, message })),
      })
    }
  })

  test('an Error only named like a Bundle refusal, or with no diagnostics, is not one', () => {
    const named = new Error('not a refusal')
    named.name = 'BundleError'
    const malformed = Object.assign(new Error('not a refusal'), {
      name: 'BundleError',
      diagnostics: [{ code: 1, pointer: '/', message: 'x' }],
    })
    const other = Object.assign(new Error('not a refusal'), {
      diagnostics: [{ code: 'C', pointer: '/', message: 'x' }],
    })
    for (const error of [named, malformed, other, 'BundleError', undefined])
      expect(unreadableData(error)).toBeUndefined()
  })
})
