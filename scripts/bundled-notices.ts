/**
 * The notices the executable carries, which `astrale licenses` prints: the repository's
 * `THIRD-PARTY-NOTICES.md`, the Bun runtime's, and the license of every npm package compiled in.
 * The packages are read from the bundles themselves, so a dependency added or updated is always
 * listed. The release archive holds the executable alone, which installed CLIs check before they
 * update: the notices can only travel inside it.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { demoteHeadings, fenced } from './studio-notices.mjs'

/** The files of a package that state its license, or that its license asks to pass on. */
const LICENSE_FILE = /^(?:licen[cs]e|copying|notice|third-party-notices)(?:[.-].*)?$/iu

/** Their notices are in the repository's file, Studio's under its own section. */
const COVERED = new Set(['@astrale-os/cli', '@astrale-os/studio'])

export type BundledPackage = {
  readonly name: string
  readonly version: string
  readonly license: string
  readonly texts: readonly string[]
}

type Manifest = { name?: string; version?: string; license?: string }

/** The package a bundled module belongs to: the closest manifest with a name and a version. */
function packageOf(module: string): { directory: string; manifest: Manifest } | undefined {
  for (let directory = dirname(module); ; directory = dirname(directory)) {
    const path = join(directory, 'package.json')
    if (existsSync(path)) {
      const manifest = JSON.parse(readFileSync(path, 'utf8')) as Manifest
      if (manifest.name && manifest.version) return { directory, manifest }
    }
    if (dirname(directory) === directory) return undefined
  }
}

/** The packages `modules` belong to, by name, with the license texts each one ships. */
export function packagesOf(modules: Iterable<string>): BundledPackage[] {
  const packages = new Map<string, BundledPackage>()
  for (const module of modules) {
    const found = packageOf(module)
    if (!found || COVERED.has(found.manifest.name!)) continue
    const { directory, manifest } = found
    const id = `${manifest.name}@${manifest.version}`
    if (packages.has(id)) continue
    const texts = readdirSync(directory)
      .filter((file) => LICENSE_FILE.test(file))
      .sort()
      .map((file) => readFileSync(join(directory, file), 'utf8').replaceAll('\r\n', '\n').trim())
    if (texts.length === 0) {
      throw new Error(
        `${id} is compiled into the CLI and ships no license file: add its license to THIRD-PARTY-NOTICES.md and its name to COVERED in scripts/bundled-notices.ts`,
      )
    }
    packages.set(id, {
      name: manifest.name!,
      version: manifest.version!,
      license: manifest.license ?? 'see below',
      texts,
    })
  }
  return [...packages.values()].sort((left, right) => {
    const [a, b] = [`${left.name}@${left.version}`, `${right.name}@${right.version}`]
    return a < b ? -1 : a > b ? 1 : 0
  })
}

/** Every module compiled into the executable and into the pages it serves. */
async function bundledModules(root: string): Promise<string[]> {
  const bundles = await Promise.all(
    (
      [
        ['bin/astrale.ts', 'bun'],
        ['viewer/main.ts', 'browser'],
      ] as const
    ).map(([entry, target]) =>
      Bun.build({
        entrypoints: [join(root, entry)],
        target,
        format: 'esm',
        metafile: true,
        define: { __ASTRALE_BUNDLED__: 'true', 'process.env.NODE_ENV': '"production"' },
        // Generated after this list, and from it.
        external: ['*/generated/embedded-assets'],
      }),
    ),
  )
  return bundles.flatMap((bundle) => {
    if (!bundle.success || !bundle.metafile) {
      throw new Error(`could not list the bundled packages:\n${bundle.logs.map(String).join('\n')}`)
    }
    // Paths are relative to the working directory.
    return Object.keys(bundle.metafile.inputs).map((path) => resolve(path))
  })
}

export function bunSection(root: string): string {
  const read = (file: string) => readFileSync(join(root, 'notices', 'bun', file), 'utf8')
  return [
    '## Bun',
    '',
    `The executable embeds the Bun runtime, version ${read('VERSION').trim()}, unmodified. Its license notes`,
    'and the licenses of the LGPL libraries it links (JavaScriptCore and WebKit, TinyCC) follow.',
    'Bun and its patched WebKit are open source; the notes say how to rebuild them.',
    '',
    demoteHeadings(read('LICENSE.md'), 2).trim(),
    '',
    '### GNU Library General Public License, version 2',
    '',
    fenced(read('LGPL-2.0.txt')),
    '',
    '### GNU Lesser General Public License, version 2.1',
    '',
    fenced(read('LGPL-2.1.txt')),
  ].join('\n')
}

export function packagesSection(packages: readonly BundledPackage[]): string {
  return [
    '## Bundled npm packages',
    '',
    'The executable and the pages it serves include code of these packages, under these licenses.',
    ...packages.flatMap(({ name, version, license, texts }) => [
      '',
      `### ${name} ${version}`,
      '',
      `License: ${license}`,
      ...texts.flatMap((text) => ['', fenced(text)]),
    ]),
  ].join('\n')
}

/** The complete notices of the executable built from `root`. */
export async function executableNotices(root: string): Promise<string> {
  const repository = readFileSync(join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8').trimEnd()
  const packages = packagesOf(await bundledModules(root))
  const license = fenced(readFileSync(join(root, 'LICENSE'), 'utf8'))
  return `${repository}\n\n${bunSection(root)}\n\n${packagesSection(packages)}\n\n## Astrale CLI license\n\n${license}\n`
}
