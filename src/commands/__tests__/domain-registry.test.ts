import { describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'

import type { AdminRegistryApi, RegistryIndexV1 } from '../../admin/registry'
import type { RegistryCommandDependencies } from '../domain-registry/shared'

import { deploymentFixture, recordServer } from '../../__tests__/fixtures/deployment-record'
import { connectAdminRegistry } from '../../admin/registry'
import {
  declared,
  digestOf,
  fakeAdmin,
  publication,
  release,
  type FakeAdminOptions,
  type FakeDomain,
} from '../../admin/registry/__tests__/fake-admin'
import { readDeploymentRecord } from '../../lib/deployment/record'
import { stripAnsi } from '../../lib/terminal/format'
import { runBundle } from '../domain-registry/bundle'
import { runClaim } from '../domain-registry/claim'
import { runPublish } from '../domain-registry/publish'
import { readRequest, runRegistryCommand } from '../domain-registry/shared'
import { runYank } from '../domain-registry/yank'
import { renderVersions, runVersions, versionRows } from '../domain/versions'

const ORIGIN = 'issues.astrale.ai'
const r150 = release('r150')
const r142 = release('r142')
const r200 = release('r200')

function domain(): FakeDomain {
  return {
    id: 'domain-issues',
    origin: ORIGIN,
    admins: new Set(['publisher']),
    installers: new Set(['installer']),
    publications: [
      publication('p150', '1.5.0', r150),
      publication('p142', '1.4.2', r142, { yankedAt: '2026-10-01T00:00:00.000Z' }),
      publication('p200rc', '2.0.0-rc.1', r200),
    ],
  }
}

/** Run `work` as on a terminal: stdout is a TTY. */
async function onTerminal(work: () => Promise<void>): Promise<void> {
  const isTTY = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')
  Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true })
  try {
    await work()
  } finally {
    if (isTTY === undefined) delete (process.stdout as { isTTY?: boolean }).isTTY
    else Object.defineProperty(process.stdout, 'isTTY', isTTY)
  }
}

/** A command run against the fake Admin: what it printed and whether it opened Admin at all. */
function harness(
  caller: string,
  domains: FakeDomain[] = [domain()],
  over: Partial<FakeAdminOptions> = {},
) {
  const admin = fakeAdmin({ caller, domains, releases: [r150], ...over })
  const written: string[] = []
  let opened = 0
  const dependencies: RegistryCommandDependencies = {
    open: async <Value>(_opts: unknown, work: (registry: AdminRegistryApi) => Promise<Value>) => {
      opened += 1
      return work(connectAdminRegistry(admin.context))
    },
    write: (text) => written.push(text),
  }
  return {
    admin,
    dependencies,
    stdout: () => JSON.parse(written.join('')) as Record<string, unknown>,
    written: () => written,
    opened: () => opened,
  }
}

describe('astrale domain versions', () => {
  test('prints one astrale.registry-index document, as JSON or YAML, and a refusal as one error', async () => {
    const run = harness('installer')
    expect(await runVersions(ORIGIN, { json: true }, run.dependencies)).toBe(0)
    const index = run.stdout() as unknown as RegistryIndexV1
    expect(index.format).toBe('astrale.registry-index')
    expect(index.publications.map((entry) => entry.version)).toEqual([
      '2.0.0-rc.1',
      '1.5.0',
      '1.4.2',
    ])

    const yaml = harness('installer')
    expect(await runVersions(ORIGIN, { format: 'yaml' }, yaml.dependencies)).toBe(0)
    expect(parseYaml(yaml.written().join(''))).toEqual(index)

    const refused = harness('outsider')
    expect(await runVersions(ORIGIN, { format: 'yaml' }, refused.dependencies)).toBe(1)
    expect(parseYaml(refused.written().join(''))).toEqual({
      error: {
        code: 'REGISTRY_DOMAIN_NOT_FOUND',
        message: expect.stringContaining(ORIGIN),
        details: { origin: ORIGIN },
      },
    })
  })

  test('on a TTY, --format json prints the document instead of the table', async () => {
    await onTerminal(async () => {
      const run = harness('installer')
      expect(await runVersions(ORIGIN, { format: 'json' }, run.dependencies)).toBe(0)
      expect((run.stdout() as unknown as RegistryIndexV1).format).toBe('astrale.registry-index')
    })
  })

  test('the human table follows Résolution [.79737]', async () => {
    const admin = fakeAdmin({ caller: 'installer', domains: [domain()] })
    const index = await connectAdminRegistry(admin.context).index(ORIGIN)
    expect(versionRows(index, [])).toEqual([
      {
        version: '2.0.0-rc.1',
        digest: `${r200.releaseDigest.slice(0, 19)}…`,
        sdk: 'unknown',
        status: 'pre-release',
      },
      {
        version: '1.5.0',
        digest: `${r150.releaseDigest.slice(0, 19)}…`,
        sdk: 'unknown',
        status: '',
      },
      {
        version: '1.4.2',
        digest: `${r142.releaseDigest.slice(0, 19)}…`,
        sdk: 'unknown',
        status: 'yanked',
      },
    ])
    expect(renderVersions({ ...index, publications: [] }, [])).toContain(
      'has no published version readable by this caller',
    )
  })
})

describe('the SDK version of each published version', () => {
  const deployed = (seed: string, sdkVersion?: string) => {
    const deployment = deploymentFixture({
      origin: ORIGIN,
      environment: 'production',
      release: digestOf(Buffer.from(`release:${seed}`)),
      build: digestOf(Buffer.from(`build:${seed}`)),
      ...(sdkVersion === undefined ? {} : { sdkVersion }),
    })
    return {
      ...deployment,
      releaseDigest: deployment.record.releaseDigest,
      buildDigest: deployment.record.buildDigest,
    }
  }
  const declared = deployed('1.5.0', '0.6.0-beta.91')
  const undeclared = deployed('1.4.2')
  const retired = deployed('1.4.1', '0.6.0-beta.91')
  // Its host serves the record of another release: nothing it declares is this version's.
  const mismatched = deployed('1.4.0')
  const published: FakeDomain = {
    ...domain(),
    publications: [
      publication('p150', '1.5.0', declared),
      publication('p142', '1.4.2', undeclared),
      publication('p141', '1.4.1', retired),
      publication('p140', '1.4.0', mismatched),
    ],
  }
  const served = () =>
    recordServer([declared, undeclared, { url: mismatched.url, record: declared.record }])

  test('the table reads it from the record of each deployment, "unknown" without one', async () => {
    const run = harness('installer', [published])
    const records = served()
    const log = spyOn(console, 'log').mockImplementation(() => undefined)
    let table: string
    try {
      await onTerminal(async () => {
        const code = await runVersions(
          ORIGIN,
          {},
          {
            ...run.dependencies,
            record: (pinned) => readDeploymentRecord(pinned, records.fetchImpl),
          },
        )
        expect(code).toBe(0)
      })
      table = stripAnsi(String(log.mock.calls[0]?.[0]))
    } finally {
      log.mockRestore()
    }
    const cells = table.split('\n').map((line) => line.trim().split(/\s{2,}/u))
    expect(cells.map(([version, , sdk]) => [version, sdk])).toEqual([
      ['VERSION', 'SDK'],
      ['1.5.0', '0.6.0-beta.91'],
      ['1.4.2', 'unknown'],
      ['1.4.1', 'unknown'],
      ['1.4.0', 'unknown'],
    ])
    expect(records.requests).toHaveLength(4)
  })

  test('the document stays the index as Admin answers it, and reads no record', async () => {
    const run = harness('installer', [published])
    const read: string[] = []
    const code = await runVersions(
      ORIGIN,
      { json: true },
      {
        ...run.dependencies,
        record: async (pinned) => {
          read.push(pinned.url)
          return declared.record
        },
      },
    )
    expect(code).toBe(0)
    expect(run.written().join('')).not.toContain('sdkVersion')
    expect(read).toEqual([])
  })
})

describe('astrale __domain-registry', () => {
  test.each([
    [
      'versions of a version',
      (d: RegistryCommandDependencies) => runVersions(`${ORIGIN}@1.5`, { json: true }, d),
      'INVALID_ARGUMENT',
    ],
    [
      'claim of no origin',
      (d: RegistryCommandDependencies) => runClaim('Tasks.Acme', {}, d),
      'INVALID_ARGUMENT',
    ],
    [
      'publish of a malformed request',
      (d: RegistryCommandDependencies) =>
        runPublish({}, { ...d, request: async () => ({ format: 'x' }) }),
      'INVALID_INPUT',
    ],
    [
      'yank of a line',
      (d: RegistryCommandDependencies) => runYank(`${ORIGIN}@1.5`, {}, d),
      'PUBLICATION_VERSION_INVALID',
    ],
    [
      'bundle without --output',
      (d: RegistryCommandDependencies) => runBundle(`${ORIGIN}@1.5.0`, {}, d),
      'MISSING_ARG',
    ],
  ] as const)('refuses a %s before Admin is opened', async (_name, command, code) => {
    const run = harness('publisher')
    expect(await command(run.dependencies)).toBe(1)
    expect((run.stdout().error as { code: string }).code).toBe(code)
    expect(run.opened()).toBe(0)
  })

  test('an origin that is not proven is one error document, and one sentence for a person', async () => {
    const claimed = 'tasks.acme.example'
    const details = {
      origin: claimed,
      reason: 'no-verified-domain',
      verifyAt: 'https://console.example.test/domains',
    }
    const claimRefusal = () => declared(4001, 'DOMAIN_ORIGIN_NOT_PROVEN', details, 'Prove it.')
    const message = `Admin refuses ${claimed} until it is proven: no verified domain covers it. An administrator of your organization verifies it, or a parent of it, at ${details.verifyAt}.`
    const machine = harness('publisher', [], { claimRefusal })
    expect(await runClaim(claimed, {}, machine.dependencies)).toBe(1)
    expect(machine.stdout()).toEqual({
      error: { code: 'REGISTRY_ORIGIN_NOT_PROVEN', message, details },
    })

    const person = harness('publisher', [], { claimRefusal })
    const printed = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const code = await runRegistryCommand({
        opts: {},
        machine: false,
        action: 'change',
        admit: () => claimed,
        work: (registry, origin) => registry.claim(origin),
        dependencies: person.dependencies,
      })
      expect(code).toBe(1)
      expect(printed.mock.calls.map((line) => stripAnsi(line.join(' ')))).toEqual([
        `✖ REGISTRY_ORIGIN_NOT_PROVEN: ${message}`,
      ])
      expect(person.written()).toEqual([])
    } finally {
      printed.mockRestore()
    }
  })

  test('a document escapes what Admin wrote that a terminal would act on, and loses nothing', async () => {
    const text = 'on\u001b[2J hold\u009b1m\u202e.'
    const run = harness('publisher', [], {
      claimRefusal: () => declared(4001, 'DOMAIN_ON_HOLD', { note: text }, text),
    })
    expect(await runClaim('tasks.acme.example', {}, run.dependencies)).toBe(1)
    for (const character of ['\u001b', '\u009b', '\u202e'])
      expect(run.written().join('')).not.toContain(character)
    expect(run.stdout()).toMatchObject({
      error: { details: { refusal: { message: text, details: { note: text } } } },
    })
  })

  test('claim prints the claim result, and a refusal as one error document', async () => {
    const claimed = 'tasks.acme.example'
    const run = harness('publisher', [])
    expect(await runClaim(claimed, {}, run.dependencies)).toBe(0)
    expect(run.stdout()).toEqual({
      format: 'astrale.registry-claim-result',
      version: 1,
      origin: claimed,
    })

    const held = {
      id: 'domain-tasks',
      origin: claimed,
      admins: new Set(['publisher']),
      installers: new Set<string>(),
      publications: [],
    }
    const other = harness('someone-else', [held])
    expect(await runClaim(claimed, {}, other.dependencies)).toBe(1)
    expect(other.stdout()).toEqual({
      error: { code: 'REGISTRY_ORIGIN_CLAIMED', message: expect.any(String), details: {} },
    })
  })

  test('publish reads one request and prints the publish result', async () => {
    const run = harness('publisher')
    const code = await runPublish(
      {},
      {
        ...run.dependencies,
        request: async () => ({
          format: 'astrale.registry-publish-request',
          version: 1,
          publication: {
            origin: ORIGIN,
            version: '1.6.0',
            url: r150.url,
            releaseDigest: r150.releaseDigest,
            dirty: false,
          },
        }),
      },
    )
    expect(code).toBe(0)
    expect(run.stdout()).toMatchObject({
      format: 'astrale.registry-publish-result',
      status: 'created',
      publication: { version: '1.6.0', releaseDigest: r150.releaseDigest },
      retention: 'marked',
    })
  })

  test('yank and yank --undo print the changed Publication', async () => {
    const run = harness('publisher')
    expect(await runYank(`${ORIGIN}@1.5.0`, {}, run.dependencies)).toBe(0)
    expect(run.stdout()).toMatchObject({ status: 'changed', publication: { yanked: true } })
    const undo = harness('publisher')
    expect(await runYank(`${ORIGIN}@1.4.2`, { undo: true }, undo.dependencies)).toBe(0)
    expect(undo.stdout()).toMatchObject({ status: 'changed', publication: { yanked: false } })
  })

  test('bundle writes only the bytes whose digest the release names', async () => {
    const run = harness('installer')
    const output = join(mkdtempSync(join(tmpdir(), 'astrale-registry-command-')), 'bundle.json')
    expect(await runBundle(`${ORIGIN}@1.5.0`, { output }, run.dependencies)).toBe(0)
    expect(run.stdout()).toEqual({
      format: 'astrale.registry-bundle',
      version: 1,
      publication: { origin: ORIGIN, version: '1.5.0' },
      bundle: {
        digest: digestOf(r150.bytes),
        mediaType: 'application/vnd.astrale.domain-bundle+json;v=1',
        size: r150.bytes.length,
      },
    })
    expect(Buffer.from(readFileSync(output)).equals(Buffer.from(r150.bytes))).toBe(true)

    const tampered = harness('installer', [domain()], {
      servedBytes: new TextEncoder().encode('{"bundle":"r15x"}'),
    })
    const directory = mkdtempSync(join(tmpdir(), 'astrale-registry-command-'))
    expect(
      await runBundle(
        `${ORIGIN}@1.5.0`,
        { output: join(directory, 'b.json') },
        tampered.dependencies,
      ),
    ).toBe(1)
    expect(tampered.stdout()).toMatchObject({
      error: { code: 'PUBLICATION_RELEASE_MISMATCH', details: { reason: 'bundle-mismatch' } },
    })
    expect(readdirSync(directory)).toEqual([])
  })

  test('the request reader refuses a terminal, oversize input and invalid JSON', async () => {
    const chunks = (values: string[], isTTY = false) =>
      Object.assign(
        (async function* () {
          yield* values
        })(),
        { isTTY },
      )
    expect(await readRequest(chunks(['{"a":', '1}']))).toEqual({ a: 1 })
    await expect(readRequest(chunks([], true))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(readRequest(chunks(['x'.repeat(20)]), 10)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
    await expect(readRequest(chunks(['{']))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })
})
