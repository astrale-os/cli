/**
 * shared-packages.ts — the installed packages an engine worker's Schema reads share.
 *
 * An island bundles a Domain's Schema with every package it imports and evaluates the whole, so
 * each read loads the SDK again: some 1.4 MB of code, which defines the Kernel Schema as it loads,
 * about 0.15 s a read. An engine worker reads Domain after Domain, mostly against one install. It
 * bundles a Domain's own files alone, leaving out the installed packages they import, and takes
 * those from one bundle of them, evaluated once for every Domain that imports the same files: one
 * SDK and one zod, held as a single island holds them.
 *
 * A read is shared only where it answers as an island does:
 * - A shared package is installed (below a `node_modules` folder) and is an ES module. A workspace
 *   package linked from its sources is the Domain's own code, bundled with it. pnpm installs each
 *   version of a package at a path of its own, so the files' paths, sizes and times name the code.
 * - The Domain's files import it with `import` statements, each name from one install.
 * - Each name they import from it is one it exports. The bundler checks that for the packages it
 *   bundles, not for those it leaves out, so it is checked here instead.
 * Otherwise, and on any failure, `evaluate` throws and the caller reads the Domain as an island,
 * which answers, or fails, as it always has.
 *
 * Which file a name resolves to is the bundler's answer, never the runtime resolver's: in the
 * shipped CLI, a compiled Bun, `Bun.resolveSync` (and `import.meta.resolve`) finds no package
 * from a folder no build has yet resolved packages from, and every build after it fails to
 * resolve them there too, so the island read that follows a refused shared read would fail as
 * well (`studio/server/standalone.test.ts`).
 */
import type { BunPlugin } from 'bun'

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

import { domainRequire, evaluateBundle } from './island'

type Exports = Record<string, unknown>

/** Packages of one install, evaluated once: the SDK's Schema facade, and what Domains import. */
interface Packages {
  readonly sdk: Exports
  /** Each name Domains import, and the installed file it resolves to. */
  readonly files: ReadonlyMap<string, string>
  /** The sizes and times of the files, the SDK's first, as they were when evaluated. */
  readonly stamp: string | null
  readonly modules: ReadonlyMap<string, Exports>
}

const INSTALLED = `${sep}node_modules${sep}`
/** A name the bundler resolves through packages, as opposed to a relative or absolute path. */
const BARE = /^[^./]/
const LITERAL = String.raw`("(?:[^"\\]|\\.)*")`
/** How Bun's CommonJS output takes a package it left out: bound to a name, or re-exported. */
const BOUND = new RegExp(
  String.raw`\bvar ([\w$]+) = (?:__toESM\(require\(${LITERAL}\)(?:, 1)?\)|require\(${LITERAL}\));`,
  'g',
)
const REEXPORTED = new RegExp(String.raw`\b__reExport\([\w$]+, require\(${LITERAL}\)`, 'g')
const REQUIRED = new RegExp(String.raw`\brequire\(${LITERAL}\)`, 'g')
/** Bun's interop around a package it left out, which a shared ES module does not need. */
const INTEROP = new RegExp(String.raw`\b__toESM\(require\(${LITERAL}\)(?:, 1)?\)`, 'g')

/** The Domain's files take a package in a way a shared read does not answer as an island does. */
class NotShared extends Error {}

export class SharedPackages {
  /** By the SDK's Schema facade: one install. */
  readonly #held = new Map<string, Packages>()

  /** The packages of at most `most` installs are held, the least recently read let go first. */
  constructor(readonly most = 2) {}

  /** How many installs' packages are held. */
  get size(): number {
    return this.#held.size
  }

  /**
   * The Domain's Schema module and the SDK it is read with, as an island evaluates them. Like an
   * island, it builds from where the process started and evaluates from the Domain's folder, so
   * it reads one Domain at a time, as an engine worker does.
   */
  async evaluate(input: {
    readonly projectRoot: string
    readonly authoredPath: string
    readonly sdkPath: string
  }): Promise<{ authored: Exports; sdk: Exports }> {
    const temporary = await mkdtemp(join(tmpdir(), 'astrale-studio-shared-'))
    try {
      const imports = new Map<string, string>()
      const refusals: string[] = []
      const wrapper = join(temporary, 'entry.ts')
      await writeFile(
        wrapper,
        `import * as authored from ${JSON.stringify(input.authoredPath)};\nexport { authored };\n`,
      )
      const resolved = await resolvedAlone(wrapper, input.projectRoot)
      const built = await Bun.build({
        entrypoints: [wrapper],
        outdir: temporary,
        target: 'bun',
        format: 'cjs',
        packages: 'bundle',
        plugins: [leftOut(resolved, imports, refusals)],
      })
      if (refusals.length > 0) throw new NotShared(refusals.join('\n'))
      const output = built.success
        ? built.outputs.find((candidate) => candidate.kind === 'entry-point')
        : undefined
      if (!output) throw new NotShared('the Domain’s files did not build alone')
      const packages = await this.#packages(imports, realpathSync(input.sdkPath), input.projectRoot)
      const source = linked(await output.text(), packages.modules)
      process.chdir(input.projectRoot)
      const base = domainRequire(input.projectRoot)
      const require = Object.assign(
        (id: string) => packages.modules.get(id) ?? base(id),
        base,
      ) as NodeRequire
      const authored = evaluateBundle(source, output.path, require).authored
      if (typeof authored !== 'object' || authored === null) {
        throw new NotShared('the Domain’s bundle exports nothing')
      }
      return { authored: authored as Exports, sdk: packages.sdk }
    } finally {
      await rm(temporary, { recursive: true, force: true })
    }
  }

  /**
   * The install's packages, with these. They are evaluated again only when a Domain imports one
   * they lack, together with all they hold, so that the install's Domains come to share one set,
   * or when one of their files changed.
   */
  async #packages(
    imports: ReadonlyMap<string, string>,
    sdk: string,
    projectRoot: string,
  ): Promise<Packages> {
    const held = this.#held.get(sdk)
    this.#held.delete(sdk)
    const current = held && held.stamp !== null && held.stamp === stampOf(sdk, held.files)
    let packages = current ? held : undefined
    if (!packages || [...imports].some(([name, file]) => packages!.files.get(name) !== file)) {
      packages = await loadPackages(
        new Map([...(packages?.files ?? []), ...imports]),
        sdk,
        projectRoot,
      )
    }
    this.#held.set(sdk, packages)
    for (const oldest of this.#held.keys()) {
      if (this.#held.size <= this.most) break
      this.#held.delete(oldest)
    }
    return packages
  }
}

/** The sizes and times of the SDK's file and these: null when one cannot be read. */
function stampOf(sdk: string, files: ReadonlyMap<string, string>): string | null {
  try {
    return JSON.stringify(
      [sdk, ...files.values()].map((file) => {
        const { size, mtimeMs } = statSync(file)
        return [size, mtimeMs]
      }),
    )
  } catch {
    return null
  }
}

/** A file that imports a name, by its real path, and the name. */
const importOf = (importer: string, name: string) => `${importer}\0${name}`

/**
 * The file each name the Domain's own files import resolves to, by `importOf`, as the bundler
 * resolves it: the Domain's files built with each installed file read as an empty module, whose
 * metafile names what each import resolved to. A file below the Domain's folder is its own unless
 * it sits in a `node_modules` folder there.
 */
async function resolvedAlone(wrapper: string, projectRoot: string): Promise<Map<string, string>> {
  const own = realpathSync(projectRoot)
  const installed = (file: string) =>
    (file.startsWith(own + sep) ? file.slice(own.length) : file).includes(INSTALLED)
  const built = await Bun.build({
    entrypoints: [wrapper],
    target: 'bun',
    format: 'cjs',
    packages: 'bundle',
    metafile: true,
    plugins: [
      {
        name: 'astrale-shared-packages-unread',
        setup(build) {
          build.onLoad({ filter: /[\\/]node_modules[\\/]/ }, (args) =>
            installed(args.path) ? { contents: 'module.exports = {}', loader: 'js' } : undefined,
          )
        },
      },
    ],
  })
  const metafile = built.success ? built.metafile : undefined
  if (!metafile) throw new NotShared('the Domain’s files did not build alone')
  // the metafile names each file by its real path, relative to the folder the build ran from
  const base = process.cwd()
  const entry = Object.values(metafile.outputs).find((output) => output.entryPoint)?.entryPoint
  if (entry === undefined || resolve(base, entry) !== realpathSync(wrapper)) {
    throw new NotShared('the bundler named the Domain’s files from another folder')
  }
  const resolved = new Map<string, string>()
  for (const [importer, { imports }] of Object.entries(metafile.inputs)) {
    for (const { original, path } of imports) {
      if (original === undefined || !BARE.test(original)) continue
      resolved.set(importOf(resolve(base, importer), original), resolve(base, path))
    }
  }
  return resolved
}

/**
 * Leave out each installed ES module the Domain's files import, recording the file each name
 * resolves to, and what keeps the read from being shared.
 */
function leftOut(
  resolved: ReadonlyMap<string, string>,
  imports: Map<string, string>,
  refusals: string[],
): BunPlugin {
  return {
    name: 'astrale-shared-packages',
    setup(build) {
      build.onResolve({ filter: BARE }, (args) => {
        if (isBuiltin(args.path) || args.path.startsWith('bun:')) return undefined
        const file = resolved.get(importOf(realpathSync(args.importer), args.path))
        if (file === undefined) {
          refusals.push(`${args.path} is imported from ${args.importer}, not resolved alone`)
          return undefined
        }
        if (!file.includes(INSTALLED)) return undefined
        const held = imports.get(args.path)
        if (args.kind !== 'import-statement') {
          refusals.push(`${args.path} is taken by ${args.kind}`)
        } else if (held !== undefined && held !== file) {
          refusals.push(`${args.path} resolves to two installs`)
        } else if (!isEsModule(file)) {
          refusals.push(`${args.path} is not an ES module`)
        } else {
          imports.set(args.path, file)
          return { path: args.path, external: true }
        }
        return undefined
      })
    },
  }
}

/** Whether Node reads `file` as an ES module: by its extension, else its package's `type`. */
function isEsModule(file: string): boolean {
  if (/\.m[jt]s$/u.test(file)) return true
  if (/\.c[jt]s$/u.test(file)) return false
  for (let directory = dirname(file); ; directory = dirname(directory)) {
    const manifest = join(directory, 'package.json')
    if (existsSync(manifest)) {
      return (JSON.parse(readFileSync(manifest, 'utf8')) as { type?: unknown }).type === 'module'
    }
    if (dirname(directory) === directory) return false
  }
}

/** Build the SDK's Schema facade and these files as one bundle, and evaluate it. */
async function loadPackages(
  files: ReadonlyMap<string, string>,
  sdk: string,
  projectRoot: string,
): Promise<Packages> {
  const stamp = stampOf(sdk, files)
  const names = [...files.keys()]
  const temporary = await mkdtemp(join(tmpdir(), 'astrale-studio-packages-'))
  try {
    const entry = join(temporary, 'packages.ts')
    await writeFile(
      entry,
      [
        `export * as sdk from ${JSON.stringify(sdk)};`,
        ...names.map((name, at) => `export * as m${at} from ${JSON.stringify(files.get(name))};`),
      ].join('\n'),
    )
    const built = await Bun.build({
      entrypoints: [entry],
      outdir: temporary,
      target: 'bun',
      format: 'cjs',
      packages: 'bundle',
    })
    const output = built.success
      ? built.outputs.find((candidate) => candidate.kind === 'entry-point')
      : undefined
    if (!output) throw new NotShared('the shared packages did not build')
    const source = await output.text()
    const home = process.cwd()
    let exported: Exports
    try {
      process.chdir(projectRoot)
      exported = evaluateBundle(source, output.path, domainRequire(projectRoot))
    } finally {
      process.chdir(home)
    }
    return {
      sdk: exported.sdk as Exports,
      files,
      stamp,
      modules: new Map(names.map((name, at) => [name, exported[`m${at}`] as Exports])),
    }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

/**
 * The Domain's bundle, linked to the shared packages: each one it takes is taken as Bun's output
 * takes a package it left out, and each name it imports from one is an export of it. Bun's interop
 * around a package is dropped, since a shared package is already an ES module's exports.
 */
function linked(source: string, modules: ReadonlyMap<string, Exports>): string {
  const shared = (literal: string) => modules.get(JSON.parse(literal) as string)
  let understood = 0
  for (const [, binding, wrapped, plain] of source.matchAll(BOUND)) {
    const literal = (wrapped ?? plain)!
    const exports = shared(literal)
    if (!exports) continue
    understood += 1
    const reads = new RegExp(
      String.raw`(?<![\w$.])${binding!.replaceAll('$', '\\$')}\.([\w$]+)`,
      'g',
    )
    for (const [, name] of source.matchAll(reads)) {
      // a named import must be an export, as the bundler requires; so must a default import
      if ((plain !== undefined || name === 'default') && !(name! in exports)) {
        throw new NotShared(`${literal} does not export ${name}`)
      }
    }
  }
  for (const [, literal] of source.matchAll(REEXPORTED)) if (shared(literal!)) understood += 1
  const required = [...source.matchAll(REQUIRED)].filter(([, literal]) => shared(literal!))
  if (required.length !== understood) throw new NotShared('a shared package is taken another way')
  return source.replace(INTEROP, (whole, literal: string) =>
    shared(literal) ? `require(${literal})` : whole,
  )
}
