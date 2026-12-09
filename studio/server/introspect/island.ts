/**
 * island.ts — build and evaluate one short-lived Bun island rooted at a Domain.
 *
 * A compiled Bun executable cannot resolve package imports from a dynamic, external
 * TypeScript entrypoint. Both extractors therefore bundle the authored module together
 * with that Domain's exact installed SDK facade, then evaluate the CJS result in-process.
 */
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Where an island failed: finding the SDK, building the module graph, evaluating it, admitting it. */
export type IslandStage = 'sdk' | 'build' | 'evaluate' | 'admit'

/** One message of a failed build, where Bun placed it. */
export interface BuildLog {
  message: string
  file?: string
  line?: number
  column?: number
}

/** A failure an island reports with where it happened, for the server to classify. */
class IslandError extends Error {
  constructor(
    message: string,
    readonly stage: IslandStage,
    readonly logs: readonly BuildLog[] = [],
    options?: { cause?: unknown },
  ) {
    super(message, options)
  }
}

/** The `@astrale-os/sdk` package a Domain reads: the nearest installed copy, from the Domain up. */
export function installedSdkRoot(root: string): string | null {
  for (let directory = root; ; directory = dirname(directory)) {
    const packageRoot = join(directory, 'node_modules', '@astrale-os', 'sdk')
    if (existsSync(join(packageRoot, 'package.json'))) return packageRoot
    if (dirname(directory) === directory) return null
  }
}

/** Resolve one `@astrale-os/sdk` export subpath from the Domain's own installed SDK. */
export async function installedSdkExport(root: string, subpath: string): Promise<string> {
  const packageRoot = installedSdkRoot(root)
  if (packageRoot === null) throw new IslandError(`Cannot find @astrale-os/sdk from ${root}`, 'sdk')
  const manifestPath = join(packageRoot, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    exports?: Record<string, string | { import?: string; default?: string; types?: string }>
  }
  const exported = manifest.exports?.[subpath]
  const target =
    typeof exported === 'string'
      ? exported
      : (exported?.import ?? exported?.default ?? exported?.types)
  if (target) return join(packageRoot, target)
  throw new IslandError(
    `${manifestPath} does not export @astrale-os/sdk/${subpath.slice(2)}`,
    'sdk',
  )
}

/** A build message as Bun reports it: its text, and where it is when Bun knows. */
function buildLog(entry: unknown): BuildLog {
  const message =
    entry instanceof Error || (typeof entry === 'object' && entry !== null && 'message' in entry)
      ? String((entry as { message: unknown }).message)
      : String(entry)
  const position = (entry as { position?: { file?: unknown; line?: unknown; column?: unknown } })
    ?.position
  return {
    message,
    ...(typeof position?.file === 'string' && position.file ? { file: position.file } : {}),
    ...(typeof position?.line === 'number' ? { line: position.line } : {}),
    ...(typeof position?.column === 'number' ? { column: position.column } : {}),
  }
}

function logLine(log: BuildLog): string {
  return `${log.file ? `${log.file}:${log.line ?? 0}:${log.column ?? 0}: ` : ''}${log.message}`
}

function buildFailure(cause: unknown, label: string): IslandError {
  const errors = (cause as { errors?: unknown[] } | null)?.errors
  const logs = Array.isArray(errors) && errors.length > 0 ? errors.map(buildLog) : [buildLog(cause)]
  return new IslandError(logs.map(logLine).join('\n') || `${label} bundle failed`, 'build', logs, {
    cause,
  })
}

/** The `require` a bundle evaluated for the Domain at `projectRoot` is given: Node's, from there. */
export function domainRequire(projectRoot: string): NodeRequire {
  return createRequire(pathToFileURL(join(projectRoot, 'package.json')))
}

/** Evaluate the CommonJS bundle Bun wrote at `path`, with `require`; what it exports. */
export function evaluateBundle(
  source: string,
  path: string,
  require: NodeRequire,
): Record<string, unknown> {
  const module = { exports: {} as Record<string, unknown> }
  const factory = new Function(`return (\n${source}\n);`)() as (
    exports: Record<string, unknown>,
    require: NodeRequire,
    module: { exports: Record<string, unknown> },
    filename: string,
    directory: string,
  ) => void
  factory(module.exports, require, module, path, dirname(path))
  return module.exports
}

/**
 * Bundle `{ authored, sdk }` from the Domain and evaluate the result. The process must
 * start OUTSIDE the Domain so a compiled Bun runtime can build authored package imports;
 * the author's expected cwd is restored only after that build, before evaluation.
 */
export async function evaluateIsland(input: {
  readonly projectRoot: string
  readonly authoredPath: string
  readonly sdkPath: string
  readonly label: string
}): Promise<{ authored: Record<string, unknown>; sdk: Record<string, unknown> }> {
  const temporary = await mkdtemp(join(tmpdir(), 'astrale-studio-extractor-'))
  try {
    const wrapper = join(temporary, 'entry.ts')
    await writeFile(
      wrapper,
      `import * as authored from ${JSON.stringify(input.authoredPath)};\n` +
        `import * as sdk from ${JSON.stringify(input.sdkPath)};\n` +
        `export { authored, sdk };\n`,
    )
    const built = await Bun.build({
      entrypoints: [wrapper],
      outdir: temporary,
      target: 'bun',
      format: 'cjs',
      packages: 'bundle',
    }).catch((cause: unknown) => {
      throw buildFailure(cause, input.label)
    })
    if (!built.success) throw buildFailure({ errors: built.logs }, input.label)
    const output = built.outputs.find((candidate) => candidate.kind === 'entry-point')
    if (!output) throw new IslandError(`${input.label} bundle produced no entrypoint`, 'build')
    const source = await output.text()

    process.chdir(input.projectRoot)
    let exported: Record<string, unknown>
    try {
      exported = evaluateBundle(source, output.path, domainRequire(input.projectRoot))
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause))
      throw Object.assign(new IslandError(error.message, 'evaluate', [], { cause }), {
        stack: error.stack,
      })
    }
    const island = exported as {
      authored?: Record<string, unknown>
      sdk?: Record<string, unknown>
    }
    if (!island?.authored || !island?.sdk) {
      throw new Error(
        `${input.label} bundle exports are invalid (${Object.keys(island ?? {}).join(', ')})`,
      )
    }
    return { authored: island.authored, sdk: island.sdk }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

/**
 * The answer a failed read gives, with where it failed. A failure that is not an `IslandError`
 * happened after the module was evaluated: reading what it exports.
 */
export function islandFailure(cause: unknown): Record<string, unknown> {
  const error = cause instanceof Error ? cause : new Error(String(cause))
  const stage: IslandStage = error instanceof IslandError ? error.stage : 'admit'
  const logs = error instanceof IslandError ? error.logs : []
  return { ok: false, error: { message: error.message, stack: error.stack ?? '', stage, logs } }
}

/** Every extractor answers on stdout, errors included, and never crashes the caller. */
export function reportFailure(cause: unknown): never {
  process.stdout.write(JSON.stringify(islandFailure(cause)))
  process.exit(0)
}
