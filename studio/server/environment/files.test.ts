import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readEnvModel, writeEnvUpdates } from './files'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test('env editor composes typed fields with isolated config and dotenv previews', () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-env-preview-'))
  roots.push(root)
  writeFileSync(
    join(root, 'env.ts'),
    `export interface Env {
  /** API credential. */
  API_TOKEN: string
  OPTIONAL_NOTE?: string
  WORKER_URL: string
}`,
  )
  writeFileSync(
    join(root, 'astrale.config.ts'),
    `// astrale({ dev: { secrets: '.env.fake' } })
export default cloudflare({ dev: { secrets: '.env.dev' } })`,
  )
  writeFileSync(join(root, '.env.dev'), `BASE=token\nAPI_TOKEN="${'${BASE}'}-value"\nORPHAN=kept\n`)

  expect(readEnvModel(root, 'dev')).toEqual({
    file: '.env.dev',
    configured: true,
    exists: true,
    adapter: 'cloudflare',
    requiredMissing: 0,
    rows: [
      {
        name: 'API_TOKEN',
        value: 'token-value',
        declared: true,
        optional: false,
        doc: 'API credential.',
      },
      { name: 'OPTIONAL_NOTE', value: '', declared: true, optional: true },
      { name: 'BASE', value: 'token', declared: false, optional: true },
      { name: 'ORPHAN', value: 'kept', declared: false, optional: true },
    ],
  })
})

test('a write to .env.<env> lands whole, private, and leaves nothing beside it', () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-env-write-'))
  roots.push(root)
  writeFileSync(join(root, '.env.dev'), 'API_KEY=old\nKEEP=1\n')
  writeEnvUpdates(root, 'dev', { API_KEY: 'new' })
  const file = join(root, '.env.dev')
  expect(readFileSync(file, 'utf8')).toContain('API_KEY=new')
  expect(readFileSync(file, 'utf8')).toContain('KEEP=1')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(readdirSync(root)).toEqual(['.env.dev'])
})
