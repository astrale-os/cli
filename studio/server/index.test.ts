/**
 * `astrale studio` stops waiting the moment this server exits, so with nothing to open
 * the server must exit, non-zero, instead of idling on a port it never bound.
 */
import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const workspaces: string[] = []

afterEach(() => {
  while (workspaces.length) rmSync(workspaces.pop()!, { recursive: true, force: true })
})

test('the server refuses a workspace with no domain and exits non-zero', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'studio-empty-workspace-'))
  workspaces.push(workspace)
  // A port the server must never reach: it has to give up before binding.
  const port = 45_999

  const server = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, 'index.ts'),
      workspace,
      '--port',
      `${port}`,
      '--no-open',
    ],
    { stdout: 'pipe', stderr: 'pipe' },
  )
  const timer = setTimeout(() => server.kill(), 30_000)
  const [exitCode, stderr] = await Promise.all([
    server.exited,
    new Response(server.stderr).text(),
  ]).finally(() => clearTimeout(timer))

  expect(exitCode).toBe(1)
  expect(stderr).toContain('No Astrale domains found')
  expect(stderr).toContain(workspace)
  await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow()
})

test('a loopback server answers only to its local host names', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'studio-host-workspace-'))
  workspaces.push(workspace)
  mkdirSync(join(workspace, 'schema'))
  writeFileSync(
    join(workspace, 'astrale.config.ts'),
    `import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain })
`,
  )
  writeFileSync(join(workspace, 'schema/index.ts'), 'export const Test = {}\n')
  writeFileSync(
    join(workspace, 'domain.ts'),
    `import { defineDomain } from '@astrale-os/sdk/domain'
import { Test } from './schema/index.js'
export default defineDomain({ schema: Test, runtime: {} as never })
`,
  )
  const port = 46_000 + Math.floor(Math.random() * 1000)

  const server = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, 'index.ts'),
      workspace,
      '--port',
      `${port}`,
      '--no-open',
    ],
    {
      stdout: 'ignore',
      stderr: 'ignore',
      env: { ...process.env, ASTRALE_HOME: join(workspace, '.astrale'), DOMAIN_STUDIO_HOST: '' },
    },
  )
  try {
    const status = async (path: string, host: string) => {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { host } })
      await res.body?.cancel()
      return res.status
    }
    for (let i = 0; i < 100; i++) {
      if (await status('/api/ready', `127.0.0.1:${port}`).catch(() => 0)) break
      await Bun.sleep(100)
    }

    for (const path of ['/api/ready', '/api/events', '/api/workspace']) {
      expect(await status(path, `attacker.example:${port}`)).toBe(403)
      expect(await status(path, `localhost.attacker.example:${port}`)).toBe(403)
    }
    for (const host of [
      `localhost:${port}`,
      `127.0.0.1:${port}`,
      `[::1]:${port}`,
      'localhost:3001',
    ]) {
      expect(await status('/api/workspace', host)).toBe(200)
    }
  } finally {
    server.kill()
    await server.exited
  }
}, 30_000)
