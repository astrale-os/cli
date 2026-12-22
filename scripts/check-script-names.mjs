#!/usr/bin/env node
// Bun runs a package script named like its own command instead of the command: `bun check`,
// `bun lint` and `bun fmt` would run a script called check, lint or fmt. No tracked package.json
// may declare one; name it lint:code, typecheck or format instead.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const reserved = ['check', 'lint', 'fmt']
const files = execFileSync('git', ['ls-files', '-z', '--', 'package.json', '**/package.json'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean)
const issues = []
for (const file of files) {
  const scripts = JSON.parse(readFileSync(file, 'utf8')).scripts ?? {}
  for (const name of reserved) if (Object.hasOwn(scripts, name)) issues.push(`${file}: "${name}"`)
}
if (issues.length > 0) {
  process.stderr.write(
    `Scripts named like a Bun command (${reserved.join(', ')}) make Bun run them instead of the command:\n  ${issues.join('\n  ')}\n`,
  )
  process.exit(1)
}
