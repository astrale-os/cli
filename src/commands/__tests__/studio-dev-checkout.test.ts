import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../../../bin/astrale.ts', import.meta.url))

/**
 * `--dev` runs a Studio source checkout. The published package has no Vite config or client
 * sources: a `--dev` on it is refused with the way to link a checkout, before anything starts.
 */
test('--dev on the published package is refused, saying how to link a checkout', () => {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'astrale-studio-dev-')))
  try {
    const packaged = join(temporary, 'studio')
    mkdirSync(join(packaged, 'server', 'launch'), { recursive: true })
    writeFileSync(join(packaged, 'server', 'launch', 'studio.ts'), '')
    mkdirSync(join(temporary, 'empty'))
    const result = spawnSync(process.execPath, [cli, 'studio', 'legacy', '--dev', '--json'], {
      cwd: join(temporary, 'empty'),
      env: {
        ...process.env,
        ASTRALE_HOME: join(temporary, 'home'),
        ASTRALE_STUDIO_DIR: packaged,
        ASTRALE_TELEMETRY: '0',
      },
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('pnpm studio:link <checkout>')
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}, 40_000)
