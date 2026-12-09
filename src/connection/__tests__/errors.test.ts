import { NodeUnavailableError, ResponseError, SessionError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { describe, expect, test } from 'bun:test'
import { stripVTControlCharacters } from 'node:util'

import { AstraleError } from '../../errors'
import { formatKernelError } from '../errors'
import { failureExitCode } from '../installation-result'
import { functionInputIssues, queryInputRepair } from '../reasons'
import { NEWER_DOMAIN, refusedBundle, transportFailure } from './failure-fixtures'

const INVOCATION = { source: 'https://kernel.test', id: 'errors' } as ConstructorParameters<
  typeof ResponseError
>[2]
/** An install whose call failed before the Kernel answered any Execution. */
const LIFECYCLE = {
  lifecycle: 'install' as const,
  recovery: { operation: 'operation-1', fresh: 'astrale domain install https://a.test' },
}

type ResponseArguments = ConstructorParameters<typeof ResponseError>

function refusal(code: number, reason?: { code: string; details: Record<string, unknown> }) {
  return new ResponseError(
    code as ResponseArguments[0],
    'Refused by the Kernel.',
    INVOCATION,
    reason as ResponseArguments[3],
  )
}

/** The one JSON document a machine-mode failure writes on stderr, and everything written. */
async function machine(
  error: unknown,
  options: Parameters<typeof formatKernelError>[4] & { url?: string; debug?: boolean } = {},
) {
  const writes: string[] = []
  const original = process.stderr.write
  process.stderr.write = ((chunk: string | Uint8Array) => {
    writes.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk))
    return true
  }) as typeof process.stderr.write
  try {
    await formatKernelError(error, true, options.url, options.debug, options)
  } finally {
    process.stderr.write = original
  }
  return { json: JSON.parse(writes[0]!) as Record<string, unknown>, text: writes.join('') }
}

/** What an interactive failure prints, without styling. */
async function human(error: unknown): Promise<string> {
  const lines: string[] = []
  const originalError = console.error
  const originalLog = console.log
  console.error = console.log = (...values: unknown[]) => void lines.push(values.join(' '))
  try {
    await formatKernelError(error, false)
  } finally {
    console.error = originalError
    console.log = originalLog
  }
  return stripVTControlCharacters(lines.join('\n'))
}

describe('transport failures', () => {
  /** @evidence TEST-CLI-CONNECTION-MAPS-TYPED-TRANSPORT */
  test('name the phase and typed context, never the native cause', async () => {
    const acquisition = Object.assign(
      transportFailure('Release discovery failed.', 'connect', {
        kind: 'acquisition',
        resource: 'release',
      }),
      { cause: new Error('connect ECONNREFUSED private') },
    )
    const { json, text } = await machine(acquisition, {
      url: 'https://kernel.test',
      lifecycle: LIFECYCLE,
    })
    expect(json).toEqual({
      error: 'CONNECTION_ERROR',
      message: 'Release discovery failed.',
      phase: 'connect',
      transport: { kind: 'acquisition', resource: 'release' },
      url: 'https://kernel.test',
    })
    expect(text).not.toContain('private')
  })

  test('name the operation only when an invocation may have been delivered', async () => {
    const unknown = transportFailure('Timed out.', 'timeout', {
      kind: 'invocation',
      delivery: 'unknown',
    })
    const delivered = (await machine(unknown, { lifecycle: LIFECYCLE })).json
    expect(delivered).toMatchObject({
      error: 'TIMEOUT',
      transport: { kind: 'invocation', delivery: 'unknown' },
      ...LIFECYCLE.recovery,
    })
    // Never the same operation again: a rerun is planned anew and may conflict.
    expect(delivered).not.toHaveProperty('replay')
    const notSent = transportFailure('Send failed.', 'send', {
      kind: 'invocation',
      delivery: 'not-sent',
    })
    expect((await machine(notSent, { lifecycle: LIFECYCLE })).json).not.toHaveProperty('operation')
  })
})

describe('Kernel refusals', () => {
  /** @evidence TEST-CLI-CONNECTION-PRESERVES-PUBLIC-SEMANTIC-REASON */
  test('keep the code and reason, adding only a recovery hint', async () => {
    const removal = {
      code: 'DATA_MIGRATION_REQUIRED',
      details: { requirements: [{ operation: 'remove-facts', reason: 'destructive-change' }] },
    }
    expect((await machine(refusal(4001, removal), { fields: { domain: 'x' } })).json).toEqual({
      domain: 'x',
      error: 'RESPONSE_ERROR',
      code: 4001,
      message: 'Refused by the Kernel.',
      reason: removal,
      hint: 'Delete this data explicitly, then retry. No data was deleted.',
    })
    // 2002 does not tell an unknown account from a stale credential: the hint serves both.
    const credentialHint = (await machine(refusal(2002))).json.hint
    expect(credentialHint).toContain('signing in again does not help: ask an administrator')
    expect(credentialHint).toContain('If it had access, sign in again with `astrale auth login`.')
    const upgrade = {
      code: 'SCHEMA_UPGRADE_INCOMPATIBLE',
      details: { origin: 'grc.example', issue: 'in-flight-limit', inFlight: 8 },
    }
    expect((await machine(refusal(5001, upgrade))).json).toMatchObject({
      reason: upgrade,
      hint: expect.stringContaining('--revoke-previous'),
    })
    // A Schedule refusal (ADR-10) keeps its reason; the hint names what to change.
    const declared = { code: 'SCHEDULE_DECLARED', details: {} }
    expect((await machine(refusal(4009, declared))).json).toMatchObject({
      reason: declared,
      hint: expect.stringContaining('through a Release of its Domain'),
    })
    const interval = { code: 'SCHEDULE_REFUSED', details: { cause: 'INTERVAL' } }
    expect((await machine(refusal(4003, interval))).json).toMatchObject({
      reason: interval,
      hint: expect.stringContaining('minInterval'),
    })
    expect(
      (await machine(refusal(4003, { code: 'SCHEDULE_DENIED', details: {} }))).json.hint,
    ).toContain('its creator act on it')
    const privateSource = { code: 'SCHEMA_DOMAIN_ADDRESS_NOT_PUBLIC', details: {} }
    expect((await machine(refusal(1003, privateSource))).json).toMatchObject({
      message: 'Expose the Domain through a public HTTPS URL or public tunnel, then retry.',
    })
  })

  test('INSTANCE_UNCERTIFIED is named, keeps the Kernel message and asks an operator to validate', async () => {
    const message =
      "This Instance's data has not been validated. An operator must validate it before this can be read."
    const reason = { code: 'INSTANCE_UNCERTIFIED', details: {} }
    const uncertified = new ResponseError(4001, message, INVOCATION, reason)
    const printed = await human(uncertified)
    expect(printed).toContain(`INSTANCE_UNCERTIFIED: ${message}`)
    expect(printed).not.toContain('RESPONSE_ERROR')
    expect(printed).not.toContain('reason: INSTANCE_UNCERTIFIED')
    expect(printed).toContain('An operator (root) must validate this Instance')
    expect(printed).toContain('installing its active release')
    expect(printed).toContain('lifts the mark')
    // --json keeps the Kernel's code and reason object, beside the same hint.
    expect((await machine(uncertified)).json).toEqual({
      error: 'RESPONSE_ERROR',
      code: 4001,
      message,
      reason,
      hint: expect.stringContaining('An operator (root) must validate this Instance'),
    })
    expect(failureExitCode(uncertified)).toBe(1)
    // The reason names it only on the Kernel's CONFLICT, as isInstanceUncertified reads it.
    expect(await human(new ResponseError(5001, message, INVOCATION, reason))).toContain(
      'RESPONSE_ERROR(5001)',
    )
  })

  test('INSTANCE_MAINTENANCE says plainly that the Instance is in maintenance, to retry later', async () => {
    const reason = { code: 'INSTANCE_MAINTENANCE', details: { retryAfterMs: 1_000 } }
    const maintenance = refusal(5001, reason)
    const printed = await human(maintenance)
    expect(printed).toContain('INSTANCE_MAINTENANCE: The Instance is in maintenance')
    expect(printed).toContain('Retry later.')
    expect(printed).not.toContain('Refused by the Kernel.')
    expect((await machine(maintenance)).json).toEqual({
      error: 'INSTANCE_MAINTENANCE',
      message: expect.stringContaining('The Instance is in maintenance'),
      hint: 'Retry later.',
      details: { code: 5001, reason },
    })
    // An install refused for maintenance does not claim that its operation was unused.
    expect((await machine(maintenance, { lifecycle: LIFECYCLE })).json).not.toHaveProperty('fresh')
    expect(failureExitCode(maintenance)).toBe(75)
  })

  /** @evidence TEST-CLI-CONNECTION-PRESENTS-BOUNDED-REPAIRS */
  test('print the issues, repairs and issuers a human can act on', async () => {
    const input = await human(
      refusal(1003, {
        code: 'FUNCTION_INPUT_INVALID',
        details: {
          issues: [{ code: 'INVALID_FORMAT', path: '/customer/email', message: 'Not an email.' }],
        },
      }),
    )
    expect(input).toContain('/customer/email: Not an email. (INVALID_FORMAT)')
    expect(input).not.toContain('astrale introspect')

    const query = await human(
      refusal(1003, {
        code: 'QUERY_INPUT_INVALID',
        details: { phase: 'plan', issue: 'QUERY_DEFINITION_NOT_EDGE', path: '/steps/0/via/0' },
      }),
    )
    expect(query).toContain('/steps/0/via/0  QUERY_DEFINITION_NOT_EDGE')

    const issuer = await human(
      refusal(5001, {
        code: 'SCHEMA_UPGRADE_INCOMPATIBLE',
        details: {
          origin: 'grc.example',
          issue: 'issuer-changed',
          installedIssuer: 'https://old.example',
          replacementIssuer: 'https://new.example',
        },
      }),
    )
    expect(issuer).toContain('installed issuer: https://old.example')
    expect(issuer).toContain('replacement issuer: https://new.example')
    expect(issuer).toContain('--allow-issuer-change=grc.example')
  })

  /** @evidence TEST-CLI-CONNECTION-ADMITS-BOUNDED-REASONS */
  test('admit only bounded, well-formed public reason details', () => {
    expect(
      functionInputIssues({
        code: 'FUNCTION_INPUT_INVALID',
        details: {
          issues: [
            { code: 'INVALID_FORMAT', path: '/safe', message: 'Safe message.' },
            { code: 'INVALID_FORMAT', path: 'not-a-pointer', message: 'Unsafe path.' },
            { code: 'INVALID_FORMAT', path: '/unsafe', message: 'Unsafe\nmessage.' },
          ],
        },
      }),
    ).toEqual([{ code: 'INVALID_FORMAT', path: '/safe', message: 'Safe message.' }])
    expect(
      queryInputRepair({
        code: 'QUERY_INPUT_INVALID',
        details: { phase: 'limit', limit: 'steps', maximum: 4, actual: 5 },
      }),
    ).toEqual({ phase: 'limit', limit: 'steps', maximum: 4, actual: 5 })
    expect(
      queryInputRepair({
        code: 'QUERY_INPUT_INVALID',
        details: { phase: 'plan', issue: 'QUERY_DEFINITION_NOT_EDGE', provider: 'private' },
      }),
    ).toBeUndefined()
  })
})

describe('client and unknown failures', () => {
  test('map SDK error identities to stable CLI codes', async () => {
    const pathError = (() => {
      try {
        Path.parse('not-a-path')
      } catch (error) {
        return error
      }
    })()
    expect((await machine(pathError)).json).toMatchObject({ error: 'PATH_INVALID' })
    expect(
      (await machine(new SessionError('Session timed out.', { failure: 'timeout' }))).json,
    ).toEqual({ error: 'TIMEOUT', message: 'Session timed out.' })
    // Missing and authorization-masked reads stay indistinguishable.
    const unavailable = new NodeUnavailableError(Path.parse('/:example.test:core.root'))
    expect((await machine(unavailable)).json).toMatchObject({
      error: 'NODE_UNAVAILABLE',
      hint: expect.stringContaining('-i/--as'),
    })
  })

  /** @evidence TEST-CLI-CONNECTION-PRESENTS-TYPED-DETAILS */
  test('a typed CLI failure keeps its code, message, hint, and details', async () => {
    const refusal = new AstraleError(
      'AGENT_BROWSER_NOT_INSTALLED',
      'agent-browser is missing.',
      'Install it.',
    )
    refusal.details = { repo: 'vercel-labs/agent-browser' }
    expect((await machine(refusal)).json).toEqual({
      error: 'AGENT_BROWSER_NOT_INSTALLED',
      message: 'agent-browser is missing.',
      hint: 'Install it.',
      details: { repo: 'vercel-labs/agent-browser' },
    })
  })

  /** @evidence TEST-CLI-CONNECTION-UNREADABLE-BUNDLE-IS-OUTDATED */
  test('a Bundle the SDK decoder refuses is CLI_OUTDATED wherever it was decoded', async () => {
    const { json } = await machine(await refusedBundle())
    expect(json).toMatchObject({
      error: 'CLI_OUTDATED',
      message: expect.stringContaining(`a Domain Bundle: ${NEWER_DOMAIN.pointer}: `),
      hint: expect.stringMatching(/astrale update$/u),
      details: { refusals: [{ code: 'STRUCTURE_UNKNOWN_FIELD', pointer: NEWER_DOMAIN.pointer }] },
    })
  })

  /** @evidence TEST-CLI-CONNECTION-FAILURE-SAFETY */
  test('never print a native failure, except its children under --debug', async () => {
    const failure = new AggregateError([new Error('first private')], 'private provider detail')
    const ordinary = await machine(failure)
    expect(ordinary.json).toEqual({
      error: 'UNEXPECTED_ERROR',
      message: 'The CLI encountered an unexpected internal failure.',
    })
    expect(ordinary.text).not.toContain('private')
    expect((await machine(failure, { debug: true })).text).toContain(
      'aggregate: Error: first private',
    )
  })
})
