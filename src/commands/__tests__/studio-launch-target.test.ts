import { extractionDigest } from '@astrale-os/studio/extraction'
import { STUDIO_CONTRACT } from '@astrale-os/studio/launch'
import { describe, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cliRoot = fileURLToPath(new URL('../../../', import.meta.url))
const studioModule = fileURLToPath(new URL('../studio.ts', import.meta.url))
const assetsModule = fileURLToPath(new URL('../../lib/embedded-assets.ts', import.meta.url))
const invocationModule = fileURLToPath(new URL('../../lib/self-invocation.ts', import.meta.url))
const devServerModule = fileURLToPath(new URL('../../studio-host/dev-server.ts', import.meta.url))

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  child.kill('SIGTERM')
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5_000)
  try {
    await exited
  } finally {
    clearTimeout(timeout)
  }
}

type Descriptor = { url: string; mode: string; workspace: string }

/**
 * The programs a launch runs, fixed sources: what each needs (the modules the launcher mocks, the
 * server double, the client folder, dev or not, the launch contract) it reads at run time from
 * `launch.json` in the temporary root, never from values written into its code.
 */
const LAUNCH_PLAN = 'launch.json'

/** Runs `astrale studio` with the embedded assets, the self-invocation and the dev server mocked. */
const LAUNCHER = `
import { mock } from 'bun:test'
import { readFileSync } from 'node:fs'
const plan = JSON.parse(readFileSync(new URL('./launch.json', import.meta.url), 'utf8'))
mock.module(plan.assetsModule, () => ({ materializeEmbeddedAssets: async () => plan.client }))
mock.module(plan.invocationModule, () => ({ selfInvocation: (args) => ({ file: process.execPath, args: [plan.server, ...args] }) }))
mock.module(plan.devServerModule, () => ({ devServerPath: () => plan.server }))
const { legacyStudioCommand: command } = await import(plan.studioModule)
await command.action(process.argv[2], { json: true, dev: plan.dev })
`

/** The server double, at `src/studio-host/server.ts` under the temporary root. */
const SERVER = `
import { readFileSync, writeSync } from 'node:fs'
const { contract } = JSON.parse(readFileSync(new URL('../../launch.json', import.meta.url), 'utf8'))
const all = process.argv.slice(2)
const args = all[0] === '__studio-server' ? all.slice(1) : all
const target = args[0]
const server = Bun.serve({ hostname: '127.0.0.1', port: Number(args[args.indexOf('--port') + 1]), fetch(request) {
  if (new URL(request.url).pathname === '/api/launch') return Response.json({ contract, launch: process.env.ASTRALE_STUDIO_LAUNCH, pid: process.pid, project: target, indexed: true, auth: 'none' })
  return Response.json({ cwd: process.cwd(), target, descriptor: JSON.parse(process.env.DOMAIN_STUDIO_CLI_DESCRIPTOR!) })
} })
// the private channel: the port bound, then the index done
const channel = Number(args[args.indexOf('--report') + 1])
writeSync(channel, JSON.stringify({ bound: { port: server.port, pid: process.pid } }) + '\\n')
writeSync(channel, JSON.stringify({ indexed: { failed: 0 } }) + '\\n')
`

/** The Vite double: it answers on the port it is given. */
const VITE = `#!/usr/bin/env bun
const args = process.argv.slice(2); Bun.serve({ hostname: '127.0.0.1', port: Number(args[args.indexOf('--port') + 1]), fetch: () => new Response('Vite ready') })
`

/** The descriptor `--json` prints once the Studio answers: one JSON object, alone on stdout. */
function waitForDescriptor(child: ChildProcess): Promise<Descriptor> {
  return new Promise((resolve, reject) => {
    let output = ''
    let failure = ''
    const deadline = setTimeout(
      () => reject(new Error(`Studio launcher did not become ready\n${failure || output}`)),
      10_000,
    )
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk
      if (!output.endsWith('}\n')) return
      clearTimeout(deadline)
      resolve(JSON.parse(output) as Descriptor)
    })
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
      failure += chunk
    })
    child.on('error', (error) => {
      clearTimeout(deadline)
      reject(error)
    })
    child.on('exit', (code) => {
      clearTimeout(deadline)
      reject(new Error(`Studio launcher exited with ${code}\n${failure || output}`))
    })
  })
}

describe('Studio launch targets', () => {
  /** @evidence TEST-CLI-STUDIO-CONFIG-TARGET-SPAWNS-FROM-DIRECTORY */
  test.each([
    { target: 'relative-config', dev: false },
    { target: 'directory', dev: false },
    { target: 'absolute-config', dev: true },
  ] as const)(
    'launches $target in dev=$dev without changing its target or CLI descriptor',
    async ({ target, dev }) => {
      const temporary = realpathSync(await mkdtemp(join(tmpdir(), 'astrale-studio-launch-')))
      const project = join(temporary, 'project')
      const config = join(project, 'astrale.config.ts')
      const studio = join(temporary, 'studio')
      const launcher = join(temporary, 'launch.ts')
      let child: ChildProcess | undefined
      try {
        await mkdir(project)
        await writeFile(config, 'export default {}\n')
        await mkdir(join(studio, 'server', 'launch'), { recursive: true })
        await writeFile(join(studio, 'server', 'launch', 'studio.ts'), '')
        await mkdir(join(temporary, 'src', 'studio-host'), { recursive: true })
        await mkdir(join(studio, 'client', 'src'), { recursive: true })
        await mkdir(join(studio, 'node_modules', '.bin'), { recursive: true })
        await writeFile(join(studio, 'vite.config.ts'), 'export default {}\n')

        // Only the launched server/Vite programs are narrow doubles. The actual
        // Studio launcher must spawn them with a valid OS cwd, wait on real HTTP
        // readiness and pass the exact target and calling-CLI descriptor. The
        // server double stands for this CLI's host, which a dev launch runs from source.
        const server = join(temporary, 'src', 'studio-host', 'server.ts')
        await writeFile(server, SERVER)
        const vite = join(studio, 'node_modules', '.bin', 'vite')
        await writeFile(vite, VITE)
        await chmod(vite, 0o755)
        await writeFile(launcher, LAUNCHER)
        await writeFile(
          join(temporary, LAUNCH_PLAN),
          JSON.stringify({
            assetsModule,
            invocationModule,
            devServerModule,
            studioModule,
            server,
            client: join(studio, 'client'),
            dev,
            contract: STUDIO_CONTRACT,
          }),
        )
        const argument =
          target === 'relative-config'
            ? 'project/astrale.config.ts'
            : target === 'directory'
              ? project
              : config
        child = spawn(process.execPath, [launcher, argument], {
          cwd: temporary,
          env: {
            ...process.env,
            ASTRALE_HOME: join(temporary, 'home'),
            ASTRALE_STUDIO_DIR: studio,
            ASTRALE_TELEMETRY: '0',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        const descriptor = await waitForDescriptor(child)
        const expectedTarget = target === 'directory' ? project : config
        expect(descriptor.workspace).toBe(expectedTarget)
        expect(descriptor.mode).toBe(dev ? 'dev' : 'prod')
        const response = await fetch(`${descriptor.url}/proof`)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
          cwd: realpathSync(dev ? studio : project),
          target: expectedTarget,
          descriptor: {
            version: 1,
            executable: process.execPath,
            args: [realpathSync(launcher)],
            extraction: extractionDigest(),
          },
        })
      } finally {
        if (child) await stop(child)
        await rm(temporary, { recursive: true, force: true })
      }
    },
    20_000,
  )
})
