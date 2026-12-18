import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cliRoot = join(import.meta.dir, '../../..')
const MARK = 'ASTRALE_TEST_KERNEL_SCHEMA_COMPILED'

/**
 * The commands an agent runs most: each one starts without compiling the Kernel Schema, which
 * costs most of a start. Commands that read the Kernel's own Classes (logs, view, domain, instance)
 * still compile it, and prove the probe sees it.
 */
const WITHOUT_KERNEL_SCHEMA = [
  ['--version'],
  ['query', '--help'],
  ['call', '--help'],
  ['get', '--help'],
  ['mutate', '--help'],
  ['introspect', '--help'],
  ['upload', '--help'],
  ['download', '--help'],
  ['token', '--help'],
  ['status', '--help'],
  ['whoami', '--help'],
  ['execution', '--help'],
  ['identity', '--help'],
  ['auth', '--help'],
  ['skills', '--help'],
]
const WITH_KERNEL_SCHEMA = [['logs', '--help'], ['--help']]

/** @evidence TEST-CLI-PROGRAM-HOT-COMMANDS-SKIP-KERNEL-SCHEMA */
test('the released bundle starts the hot commands without compiling the Kernel Schema', async () => {
  // The release bundles every module into one file; what a start evaluates depends on that bundle,
  // so the probe builds it the same way, marking the module that compiles the Kernel Schema.
  const root = await mkdtemp(join(tmpdir(), 'astrale-startup-loading-'))
  try {
    const built = await Bun.build({
      entrypoints: [join(cliRoot, 'bin/astrale.ts')],
      outdir: join(root, 'dist'),
      target: 'bun',
      format: 'esm',
      define: {
        __ASTRALE_BUNDLED__: 'true',
        __ASTRALE_SOURCE_REVISION__: '"startup-loading-test"',
      },
      plugins: [
        {
          name: 'mark-kernel-schema',
          setup(build) {
            build.onLoad(
              { filter: /[\\/]kernel-core[\\/]dist[\\/]schema[\\/]kernel[\\/]schema\.js$/ },
              async ({ path }) => ({
                contents: `process.env.${MARK} && process.stderr.write('${MARK}\\n');\n${await readFile(path, 'utf8')}`,
                loader: 'js',
              }),
            )
          },
        },
      ],
    })
    expect(built.success).toBe(true)
    const entry = built.outputs.find((output) => output.kind === 'entry-point')!.path
    const home = join(root, 'home')
    const compiles = (args: readonly string[]) => {
      const run = Bun.spawnSync([process.execPath, entry, ...args], {
        env: { ...process.env, HOME: home, USERPROFILE: home, [MARK]: '1', NO_COLOR: '1' },
        stdin: 'ignore',
      })
      expect(run.exitCode).toBe(0)
      return run.stderr.toString().includes(MARK)
    }
    for (const args of WITH_KERNEL_SCHEMA)
      expect({ args, compiles: compiles(args) }).toEqual({ args, compiles: true })
    for (const args of WITHOUT_KERNEL_SCHEMA)
      expect({ args, compiles: compiles(args) }).toEqual({ args, compiles: false })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 120_000)
