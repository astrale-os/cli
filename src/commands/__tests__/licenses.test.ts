import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { licenseNotices } from '../licenses'

const root = join(import.meta.dir, '../../..')

test('the executable carries the notices of the CLI, Studio, Bun and its bundled packages', () => {
  const notices = licenseNotices()
  expect(notices).toStartWith(readFileSync(join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8').trimEnd())
  expect(notices).toContain('GNU LESSER GENERAL PUBLIC LICENSE')
  expect(notices).toContain('## Astrale CLI license')
  // The command program's own dependencies, and the pages': one from each bundle.
  for (const name of ['commander', 'react-dom']) {
    const { version } = JSON.parse(
      readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8'),
    ) as { version: string }
    const section = notices.split(`\n### ${name} ${version}\n`)[1]?.split('\n### ')[0]
    expect(section).toContain('Permission is hereby granted')
  }
})

test("the Bun notes are those of the CLI's Bun", () => {
  // When Bun moves: take LICENSE.md from the tag of the new version, then write it in VERSION.
  expect(readFileSync(join(root, 'notices/bun/VERSION'), 'utf8')).toBe(
    readFileSync(join(root, '.bun-version'), 'utf8'),
  )
})
