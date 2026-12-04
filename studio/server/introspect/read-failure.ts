/**
 * Why a Domain could not be read, decided once, where the reader's answer comes back: its
 * dependencies, its own sources, or Studio. Nothing downstream parses an error's text again.
 *
 * A read not attempted because the dependencies are not installed as pinned is a dependency
 * failure by construction (`dependencyFailure`). A read that failed is classified from the
 * island's structured report (`classifyIslandFailure`). As a safety net, a module an installed
 * `@astrale-os/*` package does not provide, or a failure inside an installed package, is a
 * dependency problem too, whatever the state said.
 */
import { realpathSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'

import type { DependencyState } from '../../shared/contracts/dependencies'
import type { ReadFailure } from '../../shared/contracts/schema'
import type { BuildLog, IslandStage } from './island'

import { asJsonArray, asJsonRecord, asString } from '../json'

/** An island's failure report, as it wrote it on stdout. */
export interface IslandFailure {
  message: string
  stack?: string
  /** Absent from an island that predates stages. */
  stage?: IslandStage
  logs: readonly BuildLog[]
}

const STAGES: readonly IslandStage[] = ['sdk', 'build', 'evaluate', 'admit']

export function decodeIslandFailure(value: unknown): IslandFailure {
  const record = asJsonRecord(value)
  const stage = STAGES.find((candidate) => candidate === record?.stage)
  const logs = (asJsonArray(record?.logs) ?? []).flatMap((entry): BuildLog[] => {
    const log = asJsonRecord(entry)
    const message = asString(log?.message)
    if (message === undefined) return []
    const file = asString(log?.file)
    return [
      {
        message,
        ...(file ? { file } : {}),
        ...(typeof log?.line === 'number' ? { line: log.line } : {}),
        ...(typeof log?.column === 'number' ? { column: log.column } : {}),
      },
    ]
  })
  const stack = asString(record?.stack)
  return {
    message: asString(record?.message) ?? 'The reader failed without saying why.',
    ...(stack ? { stack } : {}),
    ...(stage ? { stage } : {}),
    logs,
  }
}

/** The one sentence a dependency state says of a read it prevents. */
export function dependencySentence(state: DependencyState): string {
  switch (state.status) {
    case 'missing':
      return "The Domain's dependencies are not installed."
    case 'stale':
      return "The Domain's installed dependencies are not the ones its lockfile pins."
    case 'install-failed':
      return "Installing the Domain's dependencies failed."
    case 'no-lockfile':
      return state.installed
        ? "The Domain's installed packages do not provide what it imports, and no lockfile pins them."
        : "The Domain's dependencies are not installed, and no lockfile pins them."
    case 'ok':
      return "The Domain's installed packages do not provide what it imports."
  }
}

/** The read was not attempted: the Domain's dependencies are not installed as pinned. */
export function dependencyFailure(state: DependencyState): ReadFailure {
  return { kind: 'dependencies', message: dependencySentence(state), dependencies: state }
}

/** Studio itself could not read the Domain. */
export function studioFailure(message: string, details?: string): ReadFailure {
  return {
    kind: 'studio',
    message: `Studio could not read the Domain: ${message}`,
    ...(details ? { details } : {}),
  }
}

const ASTRALE_PACKAGE =
  /node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(@astrale-os[\\/][^\\/]+)/u
const MISSING_EXPORT = /No matching export in "([^"]+)" for import "([^"]+)"/u
const UNRESOLVED = /Could not resolve:? "([^"]+)"/u
const ASTRALE_SPECIFIER = /^@astrale-os\/[^/]+/u

/** The installed `@astrale-os/*` package a path is in, as `@astrale-os/name`. */
function astralePackageOf(path: string): string | undefined {
  const matches = [...path.matchAll(new RegExp(ASTRALE_PACKAGE, 'gu'))]
  return matches.at(-1)?.[1]?.split('\\').join('/')
}

/** `file` as the Domain names it, from its root; nothing when it lies outside the Domain. */
function domainPath(file: string, domainRoot: string): string | undefined {
  let real = domainRoot
  try {
    real = realpathSync(domainRoot)
  } catch {
    /* the Domain's folder is gone: its own path is all there is */
  }
  for (const root of new Set([domainRoot, real])) {
    const path = relative(root, file)
    if (path && !path.startsWith('..') && !isAbsolute(path)) return path.split(sep).join('/')
  }
  return undefined
}

const insideInstalledPackage = (file: string | undefined): boolean =>
  file !== undefined && /[\\/]node_modules[\\/]/u.test(file)

/**
 * What an installed package fails to provide, as a sentence; nothing when the failure is not a
 * dependency's. Reads the build's messages, then the error's own text.
 */
function dependencyCause(failure: IslandFailure): string | undefined {
  if (failure.stage === 'sdk') return failure.message
  const texts = [
    ...failure.logs.map((log) => ({ text: log.message, file: log.file })),
    {
      text: failure.message,
      file: undefined,
    },
  ]
  for (const { text, file } of texts) {
    const missing = MISSING_EXPORT.exec(text)
    const provider = missing ? astralePackageOf(missing[1]!) : undefined
    if (missing && provider) {
      return `The installed ${provider} does not export "${missing[2]}", which ${
        insideInstalledPackage(file) ? 'another installed package' : 'the Domain'
      } imports.`
    }
    const unresolved = UNRESOLVED.exec(text)
    const specifier = unresolved?.[1]
    if (specifier && ASTRALE_SPECIFIER.test(specifier)) {
      return `${specifier} is imported but not installed.`
    }
    if (unresolved && insideInstalledPackage(file)) {
      return `An installed package imports ${unresolved[1]}, which is not installed.`
    }
  }
  return undefined
}

/** The raw text a reader produced, for Details: every build message, then the stack. */
function detailsOf(failure: IslandFailure): string {
  const logs = failure.logs.map(
    (log) => `${log.file ? `${log.file}:${log.line ?? 0}:${log.column ?? 0}: ` : ''}${log.message}`,
  )
  const head = logs.length > 0 ? logs.join('\n') : failure.message
  return failure.stack && !head.includes(failure.stack) ? `${head}\n\n${failure.stack}` : head
}

/**
 * Classify a failed read of the Domain at `domainRoot`, whose dependencies were `dependencies`
 * when it ran. A dependency failure keeps the state, so a reader can offer the install.
 */
export function classifyIslandFailure(
  failure: IslandFailure,
  domainRoot: string,
  dependencies?: DependencyState,
): ReadFailure {
  const details = detailsOf(failure)
  const cause = dependencyCause(failure)
  if (cause !== undefined) {
    return {
      kind: 'dependencies',
      message: cause,
      details,
      ...(dependencies ? { dependencies } : {}),
    }
  }
  // the first message placed in the Domain's own files says where its sources break
  const own = failure.logs.find(
    (log) => log.file !== undefined && !insideInstalledPackage(log.file),
  )
  const file = own?.file ? domainPath(own.file, domainRoot) : undefined
  const first = own ?? failure.logs[0]
  const where = file ?? first?.file
  const message = first
    ? `${where ? `${where}${first.line ? `:${first.line}` : ''}: ` : ''}${first.message}`
    : failure.message
  return { kind: 'source', message, details, ...(file ? { file } : {}) }
}

/** The kinds a stored bundle holds: an instance's failure is Live's, and never stored. */
const KINDS: readonly Exclude<ReadFailure['kind'], 'instance'>[] = [
  'dependencies',
  'source',
  'studio',
]

/** A failure as a bundle stored it; undefined when it is not one. */
export function decodeReadFailure(value: unknown): ReadFailure | undefined {
  const record = asJsonRecord(value)
  const kind = KINDS.find((candidate) => candidate === record?.kind)
  const message = asString(record?.message)
  if (!record || !kind || message === undefined) return undefined
  const details = asString(record.details)
  const base = { message, ...(details === undefined ? {} : { details }) }
  if (kind === 'source') {
    const file = asString(record.file)
    return { kind, ...base, ...(file === undefined ? {} : { file }) }
  }
  if (kind === 'studio') return { kind, ...base }
  const dependencies = asJsonRecord(record.dependencies)
  return {
    kind,
    ...base,
    ...(typeof dependencies?.status === 'string' && typeof dependencies.installRoot === 'string'
      ? { dependencies: dependencies as unknown as DependencyState }
      : {}),
  }
}
