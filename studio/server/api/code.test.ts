/**
 * The code view reads a Domain's code file by its Domain-relative path, and nothing outside the
 * Domain's folder: not by `..`, an absolute path, a dot-folder, `node_modules` or a link.
 */
import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { disposeTestDomains, testDomain } from '../test-domain'
import { CODE_LIMIT, codeFile, codePathProblem } from './code'
import { handleDomainRoute } from './domain'

afterEach(disposeTestDomains)

const HANDLER = 'export const settle = () => {\n  return 1\n}\n'

function domainWithCode() {
  const handle = testDomain()
  mkdirSync(join(handle.root, 'actions'))
  writeFileSync(join(handle.root, 'actions/invoice.ts'), HANDLER)
  return handle
}

async function route(handle: ReturnType<typeof testDomain>, query: string) {
  const url = new URL(`http://127.0.0.1/api/domain/${handle.id}/code${query}`)
  return handleDomainRoute({
    req: new Request(url),
    url,
    rest: '/code',
    handle,
    notify: () => {},
  })
}

test('a code file inside the Domain is served by its Domain-relative path', async () => {
  const handle = domainWithCode()
  expect(await codeFile(handle.root, 'actions/invoice.ts')).toEqual({ text: HANDLER })
  const response = await route(handle, '?path=actions%2Finvoice.ts')
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ path: 'actions/invoice.ts', text: HANDLER })
})

test('a path that leaves the Domain, or names no code file of it, is refused', () => {
  for (const path of [
    '',
    '../outside.ts',
    'actions/../../outside.ts',
    './actions/invoice.ts',
    '/etc/passwd.ts',
    'actions//invoice.ts',
    'actions\\invoice.ts',
    '.git/hooks/pre-push.js',
    'node_modules/pkg/index.js',
    'astrale.config.json',
    'secrets.env',
    'actions/invoice.ts\0.ts',
  ])
    expect(codePathProblem(path)).toBeString()
  expect(codePathProblem('actions/invoice.ts')).toBeUndefined()
  expect(codePathProblem('views/board/index.tsx')).toBeUndefined()
})

test('a link out of the Domain is refused, even with a code name', async () => {
  const handle = domainWithCode()
  const outside = mkdtempSync(join(tmpdir(), 'studio-outside-'))
  writeFileSync(join(outside, 'secret.ts'), 'export const key = 1\n')
  symlinkSync(join(outside, 'secret.ts'), join(handle.root, 'actions/linked.ts'))
  symlinkSync(outside, join(handle.root, 'elsewhere'))
  expect(await codeFile(handle.root, 'actions/linked.ts')).toMatchObject({ refused: 'bad' })
  expect(await codeFile(handle.root, 'elsewhere/secret.ts')).toMatchObject({ refused: 'bad' })
  expect((await route(handle, '?path=actions%2Flinked.ts')).status).toBe(400)
  rmSync(outside, { recursive: true, force: true })
})

test('a missing file, a folder or a file too long to show is not served', async () => {
  const handle = domainWithCode()
  mkdirSync(join(handle.root, 'folder.ts'))
  writeFileSync(join(handle.root, 'actions/huge.ts'), 'x'.repeat(CODE_LIMIT + 1))
  expect(await codeFile(handle.root, 'actions/none.ts')).toMatchObject({ refused: 'missing' })
  expect(await codeFile(handle.root, 'folder.ts')).toMatchObject({ refused: 'missing' })
  expect(await codeFile(handle.root, 'actions/huge.ts')).toMatchObject({ refused: 'bad' })
  expect((await route(handle, '?path=actions%2Fnone.ts')).status).toBe(404)
  expect((await route(handle, '?path=..%2Foutside.ts')).status).toBe(400)
})

test('Live serves no code: an installed Schema carries none', async () => {
  const handle = domainWithCode()
  const response = await route(handle, '?path=actions%2Finvoice.ts&live=local')
  expect(response.status).toBe(404)
})
