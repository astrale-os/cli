import { existsSync, readFileSync, readdirSync, statSync, type Stats } from 'node:fs'
import { join, relative } from 'node:path'
import { Node, type SourceFile } from 'ts-morph'

import { localValue } from '../syntax'

export function readTextSafe(file: string): string {
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : ''
  } catch {
    return ''
  }
}

/** Entry names of `dir` whose stat passes `keep`, in readdir order; [] when unreadable. */
function listEntries(dir: string, keep: (stat: Stats) => boolean): string[] {
  try {
    return readdirSync(dir).filter((entry) => {
      try {
        return keep(statSync(join(dir, entry)))
      } catch {
        return false
      }
    })
  } catch {
    return []
  }
}

export function listFiles(dir: string): string[] {
  return listEntries(dir, (stat) => stat.isFile()).sort()
}

/** `file` relative to `root`, with POSIX separators. */
export function relativePosix(root: string, file: string): string {
  return relative(root, file).replaceAll('\\', '/')
}

export const SOURCE_FILE = /\.[cm]?[jt]sx?$/
const SKIP_SOURCE_DIRS = new Set(['__tests__', 'node_modules', '.git', '.astrale', '.dist', 'dist'])

export function listSourceFiles(dir: string): string[] {
  const files: string[] = []
  const walk = (current: string) => {
    let entries: string[]
    try {
      entries = readdirSync(current).sort()
    } catch {
      return
    }
    for (const entry of entries) {
      if (SKIP_SOURCE_DIRS.has(entry)) continue
      const file = join(current, entry)
      let stat
      try {
        stat = statSync(file)
      } catch {
        continue
      }
      if (stat.isDirectory()) walk(file)
      else if (
        stat.isFile() &&
        SOURCE_FILE.test(entry) &&
        !entry.endsWith('.d.ts') &&
        !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry)
      ) {
        files.push(file)
      }
    }
  }
  walk(dir)
  return files
}

export function objectValue(node: Node | undefined, source: SourceFile): Node | null {
  const value = localValue(node, source)
  return value && Node.isObjectLiteralExpression(value) ? value : null
}

export function objectProperty(object: Node, name: string, source: SourceFile): Node | null {
  if (!Node.isObjectLiteralExpression(object)) return null
  for (const property of object.getProperties()) {
    if (
      (Node.isPropertyAssignment(property) || Node.isShorthandPropertyAssignment(property)) &&
      property.getName() === name
    ) {
      return propertyValue(property, source)
    }
  }
  return null
}

export function literalString(node: Node | undefined, source: SourceFile): string | undefined {
  const value = localValue(node, source)
  if (!value) return undefined
  if (Node.isStringLiteral(value) || Node.isNoSubstitutionTemplateLiteral(value)) {
    return value.getLiteralValue()
  }
  return undefined
}

export function propertySlug(property: Node): string | undefined {
  if (!Node.isPropertyAssignment(property) && !Node.isShorthandPropertyAssignment(property)) {
    return undefined
  }
  const name = property.getNameNode()
  if (Node.isStringLiteral(name) || Node.isNoSubstitutionTemplateLiteral(name)) {
    return name.getLiteralValue()
  }
  return property.getName()
}

export function propertyValue(property: Node, source: SourceFile): Node | null {
  if (Node.isPropertyAssignment(property)) return localValue(property.getInitializer(), source)
  if (Node.isShorthandPropertyAssignment(property)) {
    return localValue(property.getNameNode(), source)
  }
  return null
}
