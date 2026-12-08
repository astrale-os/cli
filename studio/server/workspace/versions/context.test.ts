/**
 * `DOMAIN_STUDIO_REGISTRY` names a module the Studio imports: an E2E run's registry. A build of the
 * CLI defines `__ASTRALE_BUNDLED__` (`scripts/build.ts`, the release workflow), and must leave that
 * read out, so no environment can make a shipped binary load a module.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const CONTEXT = join(import.meta.dirname, 'context.ts')

async function bundled(define: Record<string, string>): Promise<string> {
  const build = await Bun.build({
    entrypoints: [CONTEXT],
    target: 'bun',
    packages: 'external',
    define,
  })
  expect(build.success).toBe(true)
  return (await Promise.all(build.outputs.map((output) => output.text()))).join('\n')
}

test('a build of the CLI never reads DOMAIN_STUDIO_REGISTRY; a run from source does', async () => {
  expect(await bundled({ __ASTRALE_BUNDLED__: 'true' })).not.toContain('DOMAIN_STUDIO_REGISTRY')
  expect(await bundled({})).toContain('process.env.DOMAIN_STUDIO_REGISTRY')
})
