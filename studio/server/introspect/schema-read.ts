/**
 * schema-read.ts — read one Domain's authored Schema, or the Kernel its installed SDK ships, with
 * that Domain's exact SDK, into the answer an extractor gives: `{ ok: true, ir, root, closure,
 * schemaMode, revision }`. It evaluates the Domain's code in this process (`./island`), from the
 * Domain's directory. An island process (`./extractor`) and an engine worker (`../engine/worker`)
 * both read a Schema through it, so what they answer is the same.
 */
import type { CanonicalDomainSchemaV1, SchemaSdk } from './canonical-schema'

import {
  extractCanonicalSchemaFromSdk,
  findCanonicalDomainSchemaExport,
  isCanonicalDomainSchemaV1,
} from './canonical-schema'
import { evaluateIsland, installedSdkExport } from './island'

/** A Domain's Schema at `schemaPath`, or with `kernel`, the Kernel of the SDK it installed. */
export type SchemaReadRequest =
  | { readonly kernel: false; readonly schemaPath: string; readonly projectRoot: string }
  | { readonly kernel: true; readonly projectRoot: string }

/**
 * The answer of a successful read; a failed one throws, for `islandFailure` to report. What it
 * throws stops at this reader: the frames of whatever process asked are cut from its stack, so a
 * failure reads the same in an island and in an engine worker.
 */
export async function schemaAnswer(request: SchemaReadRequest): Promise<Record<string, unknown>> {
  try {
    return await readSchemaAnswer(request)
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

async function readSchemaAnswer(request: SchemaReadRequest): Promise<Record<string, unknown>> {
  const { projectRoot } = request
  const sdkPath = await installedSdkExport(projectRoot, './schema')
  const island = await evaluateIsland({
    projectRoot,
    // The Kernel has no authored module: the SDK itself is the only thing to read.
    authoredPath: request.kernel ? sdkPath : request.schemaPath,
    sdkPath,
    label: request.kernel ? 'kernel' : 'schema',
  })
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
