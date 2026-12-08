/**
 * Static, non-authoritative preview of astrale.config.ts.
 *
 * Deployment configuration is owned by the SDK adapter and is executable
 * TypeScript. Studio deliberately does not execute it when the env editor reads it;
 * these few fields are only editor hints and may be unknown when the
 * configuration is computed dynamically.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { DomainAdapter } from '../../shared/contracts/schema'

interface ConfigPreview {
  adapter: DomainAdapter
  configuredSecretFiles: string[]
}

function withoutComments(source: string): string {
  let output = ''
  let quote: "'" | '"' | '`' | null = null
  let escaped = false
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!
    const next = source[index + 1]
    if (quote) {
      output += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char
      output += char
      continue
    }
    if (char === '/' && next === '/') {
      while (index + 1 < source.length && source[index + 1] !== '\n') index++
      continue
    }
    if (char === '/' && next === '*') {
      index += 2
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        if (source[index] === '\n') output += '\n'
        index++
      }
      index++
      continue
    }
    output += char
  }
  return output
}

export function parseConfigPreview(source: string): ConfigPreview {
  const active = withoutComments(source)
  const adapter: DomainAdapter = /\bastrale\s*\(/.test(active)
    ? 'astrale'
    : /\bcloudflare\s*\(/.test(active)
      ? 'cloudflare'
      : 'unknown'
  const configuredSecretFiles = [...active.matchAll(/\bsecrets\s*:\s*(['"])(.*?)\1/g)].map(
    (match) => match[2]!,
  )
  return { adapter, configuredSecretFiles: [...new Set(configuredSecretFiles)] }
}

export function readConfigPreview(root: string): ConfigPreview {
  try {
    return parseConfigPreview(readFileSync(join(root, 'astrale.config.ts'), 'utf8'))
  } catch {
    return { adapter: 'unknown', configuredSecretFiles: [] }
  }
}
