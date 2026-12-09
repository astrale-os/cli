/**
 * schema-read.ts — read one Domain's authored Schema, or the Kernel its installed SDK ships, with
 * that Domain's exact SDK, into the answer an extractor gives: `{ ok: true, ir, root, closure,
 * schemaMode, revision }`. It evaluates the Domain's code in this process (`./island`), from the
 * Domain's directory. An island process (`./extractor`) and an engine worker (`../engine/worker`)
 * both read a Schema through it, so what they answer is the same. A worker passes the packages its
 * reads share (`./shared-packages`); a read they cannot answer is read again as an island reads it.
 */
import type { CanonicalDomainSchemaV1, SchemaSdk } from './canonical-schema'

import {
  extractCanonicalSchemaFromSdk,
  findCanonicalDomainSchemaExport,
  isCanonicalDomainSchemaV1,
} from './canonical-schema'
import { evaluateIsland, installedSdkExport } from './island'
import { type SharedPackages } from './shared-packages'

/** A Domain's Schema at `schemaPath`, or with `kernel`, the Kernel of the SDK it installed. */
export type SchemaReadRequest =
  | { readonly kernel: false; readonly schemaPath: string; readonly projectRoot: string }
  | { readonly kernel: true; readonly projectRoot: string }

/** The packages a worker's reads share, and what it does before reading again as an island. */
export interface SharedReads {
  readonly packages: SharedPackages
  /**
   * Called before a read the packages could not answer is read again as an island reads it. What
   * the Domain's code wrote while it was read the first time is no part of the island's answer.
   */
  readonly again: () => Promise<void>
}

/**
 * The answer of a successful read; a failed one throws, for `islandFailure` to report. What it
 * throws stops at this reader: the frames of whatever process asked are cut from its stack, so a
 * failure reads the same in an island and in an engine worker.
 */
export async function schemaAnswer(
  request: SchemaReadRequest,
  shared?: SharedReads,
): Promise<Record<string, unknown>> {
  try {
    return await readSchemaAnswer(request, shared)
  } catch (error) {
    throw withoutCallerFrames(error, new Error().stack)
  }
}

/**
 * `error`, its stack cut where the frames of `here` (a stack taken in the reader, whose first
 * frame is the reader's own) begin: the frames of its callers, the same lines in both stacks.
 */
function withoutCallerFrames(error: unknown, here: string | undefined): unknown {
  if (!(error instanceof Error) || typeof error.stack !== 'string' || here === undefined) {
    return error
  }
  const callers = here.split('\n').slice(2).join('\n')
  if (callers && error.stack.endsWith(`\n${callers}`)) {
    error.stack = error.stack.slice(0, -(callers.length + 1))
  }
  return error
}

async function readSchemaAnswer(
  request: SchemaReadRequest,
  shared: SharedReads | undefined,
): Promise<Record<string, unknown>> {
  const { projectRoot } = request
  const sdkPath = await installedSdkExport(projectRoot, './schema')
  if (shared && !request.kernel) {
    const home = process.cwd()
    try {
      return answerOf(
        request,
        await shared.packages.evaluate({ projectRoot, authoredPath: request.schemaPath, sdkPath }),
      )
    } catch {
      // read as an island reads it, which answers, or fails, as it always has
      process.chdir(home)
      await shared.again()
    }
  }
  const island = await evaluateIsland({
    projectRoot,
    // The Kernel has no authored module: the SDK itself is the only thing to read.
    authoredPath: request.kernel ? sdkPath : request.schemaPath,
    sdkPath,
    label: request.kernel ? 'kernel' : 'schema',
  })
  return answerOf(request, island)
}

/** The answer an evaluated Schema module and its SDK give, admitted; throws when they give none. */
function answerOf(
  request: SchemaReadRequest,
  island: { authored: Record<string, unknown>; sdk: Record<string, unknown> },
): Record<string, unknown> {
  const candidate = request.kernel
    ? kernelSchemaOf(island.sdk)
    : findCanonicalDomainSchemaExport(island.authored)
  if (candidate === null) {
    throw new Error(
      request.kernel
        ? 'The installed SDK exports no canonical Kernel Schema.'
        : 'Schema entry exports no canonical V1 DomainSchema.',
    )
  }
  const extraction = extractCanonicalSchemaFromSdk(island.sdk as unknown as SchemaSdk, candidate)
  return {
    ok: true,
    ir: extraction.ir,
    root: extraction.root,
    closure: extraction.closure,
    schemaMode: extraction.status === 'admitted' ? 'canonical-admitted' : 'canonical-preview',
    revision: extraction.revision,
  }
}

function kernelSchemaOf(sdk: Record<string, unknown>): CanonicalDomainSchemaV1 | null {
  return isCanonicalDomainSchemaV1(sdk.KernelSchema) ? sdk.KernelSchema : null
}
