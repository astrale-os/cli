import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { cliRuns, runCli } from './fixtures/process'

let home: string

const local = {
  url: 'https://admin.example.test/api',
  domainIssuer: 'https://domain.example.test',
}
const hosted = { url: 'https://admin.eu.astrale.ai/api', source: 'default' }

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'astrale-admin-use-'))
  await writeFile(
    join(home, 'instances.json'),
    JSON.stringify({
      version: 1,
      active: 'plain',
      instances: {
        local,
        plain: { url: 'https://plain.example.test/api' },
        malformed: { ...local, domainIssuer: 'notaurl' },
      },
    }),
  )
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

/** The Admin the next command resolves, read back from what was saved. */
async function target(): Promise<Record<string, unknown>> {
  const status = await runCli(home, ['admin', 'status', '--json'])
  expect(status.stderr).toBe('')
  return JSON.parse(status.stdout).target
}

/** Walk the Admin step of `astrale setup`, which the command itself reaches only in a terminal. */
async function setupAdmin(opts: Record<string, string>) {
  const step = new URL('../../setup/steps/admin.ts', import.meta.url).pathname
  const script = `
    const { adminStep } = await import(${JSON.stringify(step)})
    const opts = ${JSON.stringify(opts)}
    await adminStep.ensure({ interactive: true, machine: false, opts }).then(
      (outcome) => console.log(outcome),
      (error) => console.log(error.code ?? error.name),
    )`
  const child = Bun.spawn(['bun', '-e', script], {
    env: { ...process.env, ASTRALE_HOME: home },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'inherit',
  })
  const [stdout] = await Promise.all([new Response(child.stdout).text(), child.exited])
  return stdout.trim().split('\n').at(-1)
}

test.each(['local', local.url])(
  'admin use %s selects the bookmark, with its own Domain issuer',
  async (bookmark) => {
    const used = await runCli(home, ['admin', 'use', bookmark])
    expect(used.stderr).toBe('')
    expect(used.exitCode).toBe(0)
    expect(used.stdout).toContain(`Admin target: local (${local.url})`)
    expect(await target()).toMatchObject({ name: 'local', ...local, source: 'config-instance' })
  },
  cliRuns(2),
)

test(
  'a bookmark replaces a direct URL target, and a direct URL replaces a bookmark',
  async () => {
    const other = { url: 'https://other.example.test/api', domainIssuer: 'https://o.example.test' }
    const direct = ['admin', 'use', '--url', other.url, '--domain-issuer', other.domainIssuer]
    expect((await runCli(home, direct)).exitCode).toBe(0)
    expect((await runCli(home, ['admin', 'use', 'local'])).exitCode).toBe(0)
    expect(await target()).toMatchObject({ ...local, source: 'config-instance' })
    expect((await runCli(home, direct)).exitCode).toBe(0)
    expect(await target()).toMatchObject({ ...other, source: 'config-url' })
  },
  cliRuns(5),
)

test.each([
  [['missing'], 'INSTANCE_NOT_FOUND'],
  [['plain'], 'ADMIN_DOMAIN_ISSUER_MISSING'],
  [['malformed'], 'INVALID_URL'],
  [['local', '--domain-issuer', 'https://o.example.test'], 'INVALID_FLAG'],
  [['local', '--kernel-issuer', 'https://o.example.test'], 'INVALID_FLAG'],
  [['local', '--name', 'other'], 'INVALID_FLAG'],
  [['--url', local.url, '--domain-issuer', local.domainIssuer, '--name', ''], 'INVALID_NAME'],
  [[], 'MISSING_ARG'],
])(
  'admin use %j is refused with %s and saves nothing',
  async (args, error) => {
    const refused = await runCli(home, ['admin', 'use', ...args])
    expect(refused.exitCode).toBe(1)
    expect(JSON.parse(refused.stderr)).toMatchObject({ error })
    await expect(readFile(join(home, 'config.json'))).rejects.toThrow('ENOENT')
  },
  cliRuns(1),
)

test(
  'setup --admin saves the same target as admin use',
  async () => {
    expect(await setupAdmin({ admin: 'local' })).toBe('fixed')
    expect(await target()).toMatchObject({ name: 'local', ...local, source: 'config-instance' })
  },
  cliRuns(2),
)

test.each([
  [{ admin: 'missing' }, 'INSTANCE_NOT_FOUND'],
  [{ admin: 'plain' }, 'ADMIN_DOMAIN_ISSUER_MISSING'],
  [{ adminUrl: 'notaurl' }, 'INVALID_URL'],
])(
  'setup with %j is refused with %s and keeps the hosted Admin',
  async (opts, error) => {
    expect(await setupAdmin(opts)).toBe(error)
    expect(await target()).toMatchObject(hosted)
  },
  cliRuns(2),
)
