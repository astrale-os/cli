import type { Fetch } from '@astrale-os/sdk/client'
import type { InstalledRelease } from '@astrale-os/sdk/client/schema'

import { ClientSession } from '@astrale-os/sdk/client/session'
import { defineSchema, schema } from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'

import type { ServedDeployment } from '../../../lib/deployment/release'
import type { ReferenceInstallDependencies, ReferenceInstallOpts } from '../release-install'

import { deploymentReleaseFor } from '../../../__tests__/fixtures/publication'
import { createClientSessionOptions } from '../../../connection/session'
import { DeploymentReadError } from '../../../lib/deployment/release'
import { asBinary, captureProcess, ExitError, human } from '../../__tests__/fixtures/process'
import { installByReference } from '../release-install'
import { heldOperations, IDENTITY, TARGET } from './operations.fixture'

/** The wire level that says `dryRun`: `install-dry-run`. */
const DRY_RUN_LEVEL = 11
const CRM = 'crm.test'
const BILLING = 'billing.test'
const A = 'https://crm-production-0123456789abcdef.deployments.test'
const A_NEXT = 'https://crm-production-fedcba9876543210.deployments.test'
const digest = (seed: string) => `sha256:${seed.repeat(64)}`
const REVISION = schema.revision(defineSchema(CRM, { name: 'Test Domain' }))
const short = (revision: string) => revision.slice(0, 'sha256:'.length + 12)
const move = (origin: string, revision: string) => ({ origin, revision, generation: digest('e') })
const JSON_OUTPUT = { json: true } as const

const io = captureProcess()

/** How the stand-in Kernel ends one install request it reads. */
type Answer =
  | { readonly state: 'completed'; readonly value: unknown }
  | { readonly state: 'failed'; readonly code: string; readonly details?: unknown }
  | { readonly state: 'expired' | 'running' }
  | { readonly refusal: number; readonly code: string; readonly details?: unknown }
  | 'lost'

const YES: Answer = {
  state: 'completed',
  value: { changed: false, wouldInstall: true, domains: [move(CRM, REVISION)] },
}
const NOTHING: Answer = {
  state: 'completed',
  value: { changed: false, domains: [move(CRM, REVISION)] },
}
const SUPERSEDED: Answer = { state: 'failed', code: 'SCHEMA_CHANGE_SUPERSEDED' }

/**
 * A Kernel behind the real Client: it answers over HTTP at `level`, each install with the next of
 * `answers`, the last one again once they are spent. It keeps every install request it received.
 */
function kernel(answers: readonly Answer[], options: { level?: number; installed?: unknown } = {}) {
  const { level = DRY_RUN_LEVEL, installed = [] } = options
  const received: Record<string, unknown>[] = []
  let current: Answer
  const respond = (requestId: unknown, body: object, status = 200) =>
    new Response(
      JSON.stringify({ requestId, invocation: { source: TARGET.url, id: 'call' }, ...body }),
      {
        status,
        headers: {
          'content-type': 'application/vnd.astrale+json',
          'cache-control': 'no-store',
          'x-astrale-wire-level': String(level),
        },
      },
    )
  const refuse = (requestId: unknown, code: number, status: number, data?: unknown) =>
    respond(
      requestId,
      { error: { code, message: 'Refused.', ...(data === undefined ? {} : { data }) } },
      status,
    )
  const fetch: Fetch = async (_input, init) => {
    const { requestId, call } = JSON.parse(await new Response(init?.body).text())
    const target = JSON.stringify(call.target)
    if (call.input?.kind === 'installed') {
      return new Response(JSON.stringify(installed), {
        headers: {
          'content-type': 'application/vnd.astrale.schema-introspection.v4+json',
          'cache-control': 'no-store',
          'x-astrale-wire-level': String(level),
          'x-astrale-request-id': String(requestId),
          'x-astrale-binary-headers': '-',
          'x-astrale-invocation': `${encodeURIComponent(TARGET.url)};call`,
        },
      })
    }
    if (call.input?.kind === 'inspect') {
      return refuse(requestId, 1003, 422, { code: 'SCHEMA_NOT_FOUND', details: {} })
    }
    if (target.includes('function.install')) {
      received.push(call.input)
      if (level < DRY_RUN_LEVEL && 'dryRun' in call.input) return refuse(requestId, 1003, 422)
      current = answers[Math.min(received.length, answers.length) - 1]!
      if (current === 'lost') throw new TypeError('The connection was lost.')
      if ('refusal' in current) {
        const { refusal, code, details = {} } = current
        return refuse(requestId, refusal, 409, { code, details })
      }
      return respond(requestId, { execution: `execution-${received.length}` })
    }
    const answer = current as Extract<Answer, { state: string }>
    const outcome =
      answer.state === 'completed'
        ? { kind: 'completed', value: (answer as { value: unknown }).value }
        : answer.state === 'failed'
          ? {
              kind: 'failed',
              error: {
                code: (answer as { code: string }).code,
                message: 'The Kernel says why.',
                details: (answer as { details?: unknown }).details ?? {},
              },
            }
          : undefined
    if (target.includes('.result')) {
      return outcome === undefined
        ? refuse(requestId, 4001, 409, { code: 'EXECUTION_PENDING', details: {} })
        : respond(requestId, { result: outcome })
    }
    return respond(requestId, {
      result: {
        id: `execution-${received.length}`,
        function: 'install-function',
        version: digest('a'),
        state: answer.state,
        createdAt: '2026-12-29T08:00:00.000Z',
        ...(outcome === undefined ? {} : { outcome }),
      },
    })
  }
  return { fetch, received }
}

function served(url: string): ServedDeployment {
  return {
    origin: CRM,
    issuer: url,
    revision: REVISION,
    pin: { kind: 'release', release: digest('1'), build: digest('b') },
    release: deploymentReleaseFor(defineSchema(CRM, { name: 'Test Domain' }), url).document,
  } as ServedDeployment
}

const installedAt = (origin: string, revision: string, url = A) =>
  ({
    origin,
    revision,
    issuer: url,
    url,
    pin: { kind: 'release', release: digest('9'), build: digest('8') },
    inFlight: [],
  }) as unknown as InstalledRelease

/** Run the command against `host`; `exit` is 0 when it ended by itself. */
async function run(
  host: ReturnType<typeof kernel>,
  opts: ReferenceInstallOpts = {},
  dependencies: Partial<ReferenceInstallDependencies> = {},
  url = A,
) {
  const operations = heldOperations()
  const deps: Partial<ReferenceInstallDependencies> = {
    withClientSession: (async (_opts: unknown, action: (context: never) => Promise<unknown>) => {
      const session = new ClientSession(
        createClientSessionOptions(TARGET, host.fetch, undefined, 2_000),
      )
      try {
        return await action({ session, target: TARGET, identity: IDENTITY } as never)
      } finally {
        session.close()
      }
    }) as unknown as ReferenceInstallDependencies['withClientSession'],
    readDeployment: async (address) => served(address),
    readBundle: async () => {
      throw new DeploymentReadError('No bundle.')
    },
    ask: async () => {
      throw new Error('A dry run asked for a confirmation.')
    },
    operations,
    ...dependencies,
  }
  let exit: unknown = 0
  const action = async () => {
    try {
      await asBinary(() => installByReference([url], opts, deps), opts)
    } catch (error) {
      if (!(error instanceof ExitError)) throw error
      exit = error.code
    }
  }
  io.stdout = ''
  io.stderr = ''
  const text = opts.json ? '' : (await human(action)).all
  if (opts.json) await action()
  return { exit, text, saved: operations.log }
}

const dry = (host: ReturnType<typeof kernel>, opts: ReferenceInstallOpts = {}, url = A) =>
  run(host, { dryRun: true, ...opts }, {}, url)

describe('install --dry-run', () => {
  test('sends what the install sends, but for the question and its operation', async () => {
    const opts = { validationScope: 'full', token: 'delivery', json: true } as const
    const asked = kernel([YES])
    const sent = kernel([NOTHING])
    expect((await dry(asked, opts)).saved).toEqual([])
    expect((await run(sent, opts)).saved).toHaveLength(2)
    const { dryRun, operation, ...question } = asked.received[0]!
    const { operation: other, ...install } = sent.received[0]!
    expect(dryRun).toBe(true)
    expect(install).not.toHaveProperty('dryRun')
    expect(question).toEqual(install)
    expect(operation).not.toBe(other)
  })

  test('yes: what would move, from which revision to which', async () => {
    const both: Answer = {
      state: 'completed',
      value: {
        changed: false,
        wouldInstall: true,
        domains: [move(BILLING, digest('d')), move(CRM, REVISION)],
      },
    }
    const installed = [installedAt(BILLING, digest('c')), installedAt(CRM, REVISION)]
    const first = await dry(kernel([YES]))
    expect(first.exit).toBe(0)
    expect(first.text).toContain(
      `Would be accepted now (nothing was installed): ${CRM} not installed -> ${short(REVISION)}`,
    )
    const { text } = await dry(kernel([both], { installed }))
    expect(text).toContain(`  ${BILLING} ${short(digest('c'))} -> ${short(digest('d'))}`)
    expect(text).toContain(`  ${CRM} ${short(REVISION)} (same revision)`)
    expect(text).not.toMatch(/install is sent|installed \(operation/u)

    expect((await dry(kernel([both], { installed }), JSON_OUTPUT)).exit).toBe(0)
    expect(JSON.parse(io.stdout)).toMatchObject({
      dryRun: true,
      answer: 'yes',
      changed: false,
      domains: [
        { ...move(BILLING, digest('d')), from: digest('c') },
        { ...move(CRM, REVISION), from: REVISION },
      ],
      execution: 'execution-1',
    })
  })

  test('nothing to install', async () => {
    const { exit, text } = await dry(kernel([NOTHING]))
    expect(exit).toBe(0)
    expect(text).toContain('Nothing to install: already current.')
    await dry(kernel([NOTHING]), JSON_OUTPUT)
    expect(JSON.parse(io.stdout)).toMatchObject({ dryRun: true, answer: 'nothing' })
  })

  test('no: nothing was installed, then the report of the install', async () => {
    const details = {
      requirements: [
        { subject: 'crm.test:class.Deal', operation: 'migrate', reason: 'changed', work: {} },
      ],
    }
    const refused: Answer = { state: 'failed', code: 'DATA_MIGRATION_REQUIRED', details }
    const { exit, text } = await dry(kernel([refused]))
    expect(exit).toBe(2)
    const said = text.slice(text.indexOf('Would be refused now. Nothing was installed.'))
    expect(said).toContain('DATA_MIGRATION_REQUIRED')
    expect(text).toContain(`Ask again: astrale domain install ${A} --dry-run`)
    expect(text).not.toMatch(/ran and was refused|is used/u)
    expect((await dry(kernel([refused]), JSON_OUTPUT)).exit).toBe(2)
    expect(io.failure()).toMatchObject({
      dryRun: true,
      answer: 'no',
      error: 'DATA_MIGRATION_REQUIRED',
      status: { state: 'failed' },
    })
  })

  test('no before a run: refused is 2, and 5 while another change is active', async () => {
    for (const [refusal, code, exit] of [
      [2003, 'PERMISSION_DENIED', 2],
      [4001, 'SCHEMA_CHANGE_ACTIVE', 5],
    ] as const) {
      const host = kernel([{ refusal, code }])
      expect((await dry(host, JSON_OUTPUT)).exit).toBe(exit)
      expect(io.failure()).toMatchObject({ dryRun: true, answer: 'no', reason: { code } })
      expect(host.received).toHaveLength(1)
    }
  })

  test('superseded and expired are asked again, under a new operation, and never told as a no', async () => {
    for (const again of [SUPERSEDED, { state: 'expired' }] as const) {
      const healed = kernel([again, YES])
      expect((await dry(healed)).exit).toBe(0)
      expect(new Set(healed.received.map(({ operation }) => operation)).size).toBe(2)

      const never = kernel([again])
      const { exit, text } = await dry(never, { timeout: '1500' })
      expect(exit).toBe(75)
      expect(never.received).toHaveLength(3)
      expect(text).toContain('Could not be told')
      expect(text).toContain(`Ask again: astrale domain install ${A} --dry-run`)
      expect(text).not.toContain('refused')
      await dry(kernel([again]), { ...JSON_OUTPUT, timeout: '1500' })
      expect(io.failure()).toMatchObject({ dryRun: true, answer: 'unknown' })
    }
  })

  test('a lost answer and a run that did not end in time are not told, and asked once', async () => {
    for (const answer of ['lost', { state: 'running' }] as const) {
      const host = kernel([answer])
      const { exit, text } = await dry(host, { timeout: '1500' })
      expect(exit).toBe(75)
      expect(text).toContain('Could not be told')
      expect(new Set(host.received.map(({ operation }) => operation)).size).toBe(1)
    }
  })

  test('an older Kernel: one sentence, and no install in place of the question', async () => {
    for (const level of [0, 10]) {
      const host = kernel([YES], { level })
      const { exit, text, saved } = await dry(host)
      expect(exit).toBe(1)
      expect(text).toContain('This Kernel is too old to answer --dry-run. Nothing was installed.')
      expect(host.received.every(({ dryRun }) => dryRun === true)).toBe(true)
      expect(saved).toEqual([])
      await dry(kernel([YES], { level }), JSON_OUTPUT)
      expect(io.failure()).toMatchObject({ error: 'DRY_RUN_UNSUPPORTED', answer: 'unknown' })
    }
  })

  test('no flag and no answer makes it send an install', async () => {
    const answers: readonly Answer[] = [
      YES,
      NOTHING,
      SUPERSEDED,
      { state: 'expired' },
      { state: 'failed', code: 'SCHEMA_DEPENDENCY_MISSING' },
      { refusal: 5001, code: 'SCHEMA_BACKEND_FAILED' },
      'lost',
    ]
    const flags: readonly ReferenceInstallOpts[] = [
      {},
      { yes: true },
      { token: 'delivery' },
      { validationScope: 'full', validationCounts: 'exact' },
      { allowIssuerChange: [''], revokePrevious: true },
      { mode: 'online' },
      { mode: 'maintenance' },
      { operation: '139137b5-af47-47ce-92b2-b64a2b0c63d7' },
      { wait: false },
    ]
    let asked = 0
    for (const level of [10, DRY_RUN_LEVEL]) {
      for (const answer of answers) {
        for (const opts of flags) {
          const host = kernel([answer], { level })
          const { saved } = await dry(host, { ...opts, json: true, timeout: '1500' })
          expect(host.received.filter(({ dryRun }) => dryRun !== true)).toEqual([])
          expect(saved).toEqual([])
          asked += host.received.length
        }
      }
    }
    expect(asked).toBeGreaterThan(0)
  }, 60_000)

  test('flags that contradict one question are refused before anything is sent', async () => {
    for (const opts of [
      { mode: 'maintenance' },
      { operation: '139137b5-af47-47ce-92b2-b64a2b0c63d7' },
      { wait: false },
    ] as const) {
      const host = kernel([YES])
      expect((await dry(host, { ...opts, json: true })).exit).toBe(1)
      expect(io.failure()).toMatchObject({ error: 'INVALID_FLAG' })
      expect(host.received).toEqual([])
    }
  })

  test('an issuer change is never confirmed: it names the flag the install needs', async () => {
    const installed = [installedAt(CRM, REVISION, A)]
    const host = kernel([YES], { installed })
    const { exit, text } = await dry(host, {}, A_NEXT)
    expect(exit).toBe(1)
    expect(text).toContain('ISSUER_CHANGE_NOT_CONSENTED')
    expect(text).not.toContain('interactively')
    expect(host.received).toEqual([])
    expect((await dry(host, { allowIssuerChange: [CRM] }, A_NEXT)).exit).toBe(0)
    expect(host.received).toMatchObject([
      { dryRun: true, domains: [{ consent: { issuer: { from: A, to: A_NEXT } } }] },
    ])
  })
})
