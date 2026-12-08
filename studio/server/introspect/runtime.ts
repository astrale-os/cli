/**
 * runtime.ts — the introspection driver. Runs the Bun extractor island in a
 * short-lived subprocess from a neutral directory, through the Studio's runner (process.ts). A Bun
 * standalone executable captures its startup cwd for nested Bun.build package
 * resolution, so starting it inside the Domain breaks authored `#` imports.
 * Returns the raw render IR plus the raw canonical root (when present), or an
 * error render-state — never throws.
 */
import { realpathSync, statSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

import type {
  ReadFailure,
  SchemaIR,
  SchemaRevision,
  StudioSchemaBundle,
} from '../../shared/contracts/schema'
import type { ReadableDependencies } from '../domain/dependencies'

import { isSchemaRevision } from '../../shared/contracts/schema'
import { errorMessage } from '../../shared/error-message'
import { asJsonRecord, parseJson } from '../../shared/json'
import { studioCliCommand, studioCliExtraction } from '../cli'
import { captureProcess } from '../process'
import { isCanonicalDomainSchemaV1 } from './canonical-schema'
import { extractionDigest } from './extraction-digest'
import { classifyIslandFailure, decodeIslandFailure, studioFailure } from './read-failure'

const EXTRACTOR = new URL('./extractor.ts', import.meta.url).pathname

export type RuntimeExtractResult =
  | {
      ok: true
      ir: SchemaIR
      /** Portable canonical V1 document. */
      root: unknown
      /**
       * The admitted root's dependency Schemas (canonical V1 documents). Null for a preview, or an
       * extractor that predates it.
       */
      closure: unknown[] | null
      schemaMode: Exclude<StudioSchemaBundle['schemaMode'], 'unavailable'>
      /** Present only when the Domain's installed SDK admitted `root`. */
      revision: SchemaRevision | null
    }
  | { ok: false; failure: ReadFailure }

/** One extractor island run: its stdout, plus its stderr when stdout was blank. */
export interface IslandOutput {
  stdout: string
  stderr: string
}

/**
 * The command one extractor island runs: the exact Astrale CLI mode, or, in direct Studio
 * development, `extractorPath` with this Bun. It need not be this server's Bun:
 * `astrale studio --dev` serves from the PATH `bun` and extracts with the launching CLI.
 */
function extractorCommand(
  cliMode: string,
  extractorPath: string,
  args: readonly string[],
): string[] {
  try {
    return studioCliCommand([cliMode, ...args])
  } catch {
    // Direct Studio development remains supported outside `astrale studio`.
    return [process.execPath, extractorPath, ...args]
  }
}

/** The program that reads a Domain's Schema, before its per-Domain arguments. */
function schemaExtractorCommand(): string[] {
  return extractorCommand('__studio-extractor', EXTRACTOR, [])
}

/**
 * The program that reads a Domain's Schema, as a key that moves only when what it extracts does.
 * The launching CLI names its extraction on its descriptor; with no CLI, this server runs
 * `extractor.ts` itself. A CLI that names none is keyed by its program as it is on disk.
 */
export function schemaExtractorKey(): string {
  const cli = studioCliExtraction()
  if (cli === null) return `self:${extractionDigest()}`
  if (cli !== undefined) return `cli:${cli}`
  return `program:${schemaExtractorCommand().map(programFileStamp).join('\0')}`
}

/** A program file as it is on disk: where it resolves, its size and its modification time. */
function programFileStamp(part: string): string {
  if (!isAbsolute(part)) return part
  try {
    const stat = statSync(part)
    return `${realpathSync(part)}:${stat.size}:${stat.mtimeMs}`
  } catch {
    return `${part}:missing`
  }
}

/**
 * Run one extractor island from a neutral launch directory and collect its output, through the
 * Studio's runner: past `timeoutMs` its whole process group is killed. Throws when it could not
 * start, or when it ran out of time — an island cut short answers nothing to read.
 */
export async function runExtractorIsland(
  cliMode: string,
  extractorPath: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<IslandOutput> {
  let launchDirectory: string | undefined
  try {
    launchDirectory = await mkdtemp(join(tmpdir(), 'astrale-studio-launch-'))
    const command = extractorCommand(cliMode, extractorPath, args)
    const run = await captureProcess(command, { cwd: launchDirectory, timeoutMs })
    if (run.spawnError) throw new Error(`the extractor could not run: ${run.spawnError}`)
    if (run.timedOut) throw new Error(`the extractor did not answer within ${timeoutMs}ms`)
    return { stdout: run.stdout, stderr: run.stdout.trim() ? '' : run.stderr }
  } finally {
    if (launchDirectory !== undefined) {
      await rm(launchDirectory, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/** What a read answers: the parsed success, or its failure classified. */
export type IslandAnswer =
  | { ok: true; answer: Record<string, unknown> }
  | { ok: false; failure: ReadFailure }

/**
 * Run one island whose dependencies were checked, and take its JSON answer: the parsed success,
 * or its failure classified. Never throws.
 */
export async function readIsland(
  cliMode: string,
  extractorPath: string,
  args: readonly string[],
  dependencies: ReadableDependencies,
  timeoutMs: number,
): Promise<IslandAnswer> {
  let output: IslandOutput
  try {
    output = await runExtractorIsland(cliMode, extractorPath, args, timeoutMs)
  } catch (error) {
    return unanswered(error)
  }
  return islandAnswer(output, dependencies)
}

/** A read that answered nothing: it could not start, ran out of time, or died first. */
export function unanswered(error: unknown): { ok: false; failure: ReadFailure } {
  return { ok: false, failure: studioFailure(errorMessage(error)) }
}

/** What a read wrote, as its answer: the parsed success, or its failure classified. */
export function islandAnswer(
  output: IslandOutput,
  dependencies: ReadableDependencies,
): IslandAnswer {
  if (!output.stdout.trim()) {
    return {
      ok: false,
      failure: studioFailure('its reader produced no output.', output.stderr.trim() || undefined),
    }
  }
  const answer = asJsonRecord(parseJson(output.stdout))
  if (!answer) {
    return {
      ok: false,
      failure: studioFailure('its reader answered something other than JSON.', output.stdout),
    }
  }
  if (answer.ok !== true) {
    return {
      ok: false,
      failure: classifyIslandFailure(
        decodeIslandFailure(answer.error),
        dependencies.domainRoot,
        dependencies.state,
      ),
    }
  }
  return { ok: true, answer }
}

/**
 * Read a Domain's Schema (or, with `--kernel`, the Kernel its SDK ships) with dependencies a
 * state check found readable. Never throws: a failure comes back classified.
 */
export async function runtimeExtract(
  schemaIndexPath: string,
  dependencies: ReadableDependencies,
  timeoutMs = 60_000,
): Promise<RuntimeExtractResult> {
  return schemaRead(
    await readIsland(
      '__studio-extractor',
      EXTRACTOR,
      [schemaIndexPath, dependencies.domainRoot],
      dependencies,
      timeoutMs,
    ),
  )
}

/** A Schema read's answer, checked: what it admitted, or why it is not a Schema. */
export function schemaRead(read: IslandAnswer): RuntimeExtractResult {
  if (!read.ok) return read
  const parsed = read.answer
  const schemaMode = parsed.schemaMode
  const revision = parsed.revision
  const validMode = schemaMode === 'canonical-admitted' || schemaMode === 'canonical-preview'
  const validRevision =
    schemaMode === 'canonical-admitted' ? isSchemaRevision(revision) : revision == null
  const validRoot = parsed.root !== null && parsed.root !== undefined
  const closure = parsed.closure ?? null
  const validClosure =
    closure === null ||
    (schemaMode === 'canonical-admitted' &&
      Array.isArray(closure) &&
      closure.every(isCanonicalDomainSchemaV1))
  if (!validMode || !validRevision || !validRoot || !validClosure || !asJsonRecord(parsed.ir)) {
    return { ok: false, failure: studioFailure('its reader answered an invalid Schema admission.') }
  }
  return {
    ok: true,
    ir: parsed.ir as SchemaIR,
    root: parsed.root,
    closure: closure as unknown[] | null,
    schemaMode,
    revision: (revision as SchemaRevision | undefined) ?? null,
  }
}
