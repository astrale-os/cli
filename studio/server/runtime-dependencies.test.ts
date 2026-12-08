import { expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Project } from 'ts-morph'

/**
 * Every package Studio's shipped sources import is one Studio's manifest declares. The CLI compiles
 * those sources into its executable from where the package lies, so an import Studio does not
 * declare resolves only while another package installs it, and stops resolving once Studio is
 * installed on its own.
 */

const STUDIO = join(import.meta.dir, '..')

const manifest = JSON.parse(readFileSync(join(STUDIO, 'package.json'), 'utf8')) as {
  files: string[]
  dependencies?: Record<string, string>
}

/** The source folders the package ships: every `files` entry but the built client. */
const shipped = manifest.files.filter((folder) => folder !== 'client/dist')

/** Base package of a bare specifier: `@scope/pkg/sub` → `@scope/pkg`, `pkg/sub` → `pkg`. */
function basePackage(specifier: string): string {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!
}

const isBuiltin = (specifier: string) =>
  specifier.startsWith('node:') || specifier === 'bun' || specifier.startsWith('bun:')

function runtimeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return runtimeFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

test('the shipped sources import only builtins and packages Studio declares', () => {
  const declared = new Set(Object.keys(manifest.dependencies ?? {}))
  const project = new Project({ skipAddingFilesFromTsConfig: true })
  const undeclared: Record<string, string[]> = {}
  for (const file of shipped.flatMap((folder) => runtimeFiles(join(STUDIO, folder)))) {
    // static imports, re-exports and dynamic import()
    for (const literal of project.addSourceFileAtPath(file).getImportStringLiterals()) {
      const specifier = literal.getLiteralValue()
      if (specifier.startsWith('.') || specifier.startsWith('/') || isBuiltin(specifier)) continue
      const name = basePackage(specifier)
      if (!declared.has(name)) (undeclared[name] ??= []).push(relative(STUDIO, file))
    }
  }
  expect(undeclared).toEqual({})
})
