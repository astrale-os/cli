/** SDK V1 project discovery and the in-process Studio registry. */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  Node,
  Project,
  SyntaxKind,
  type CallExpression,
  type ObjectLiteralExpression,
  type SourceFile,
} from 'ts-morph'

import type { DeclaredEnvironment, DeclaredEnvironments } from '../../shared/contracts/versions'

import { workspaceKey } from '../state/home'
import { isPackageImportSpecifier, resolvePackageImport } from './package-imports'

export interface DomainHandle {
  readonly id: string
  readonly root: string
  readonly configFile: string
  readonly domainFile: string
  readonly schemaDirName: string
  readonly schemaDir: string
  readonly schemaIndex: string
  origin?: string
}

const registry = new Map<string, DomainHandle>()

const DOMAIN_MODULES = new Set(['@astrale-os/sdk/domain', '@astrale-os/sdk'])
const PROJECT_MODULES = new Set(['@astrale-os/sdk/project', '@astrale-os/sdk'])
const TESTING_MODULES = new Set(['@astrale-os/sdk/testing'])
const SCHEMA_MODULES = new Set(['@astrale-os/sdk/schema', '@astrale-os/sdk'])

/** What `astrale.config.ts` declares through `defineProject`, read statically. */
interface ProjectConfigAnalysis {
  /** Domain definition module of `defineProject({ domain })`, resolved to a source file. */
  readonly domainFile: string | null
  /** Dataset module coordinates of `tests: tests({ datasets: [dataset('…')] })`, in order. */
  readonly datasets: readonly string[]
  /** The Environments of `environments: { … }`, by name, with their deployment adapter. */
  readonly environments: Readonly<DeclaredEnvironments>
  /**
   * What each Environment's deployment sets, by Environment name: null when its adapter's
   * parameters are not written literally.
   */
  readonly sets: Readonly<Record<string, EnvironmentSets | null>>
  /**
   * The runtime module of `entrypoints: { runtime }`, from the Project's folder; the SDK's
   * `./runtime.ts` when none is declared, null when one is declared but cannot be read statically.
   */
  readonly runtime: string | null
}

/**
 * What one Environment's deployment sets for the Runtime's environment, by name only, as its
 * adapter's parameters write them: the secrets file `secrets` names, the plain variables `vars`
 * freezes and the names `wrangler` binds as services or namespaces. Never a value.
 */
export interface EnvironmentSets {
  /** as the Project writes it, from the Project's folder */
  readonly secretsFile?: string
  readonly vars: readonly string[]
  readonly bindings: readonly string[]
}

/** The runtime module the SDK builds when a Project's `entrypoints` names none. */
const DEFAULT_RUNTIME = './runtime.ts'

const NO_ENVIRONMENTS: Readonly<DeclaredEnvironments> = Object.freeze({
  declared: false,
  environments: [],
  complete: true,
})

const NO_PROJECT: ProjectConfigAnalysis = Object.freeze({
  domainFile: null,
  datasets: [],
  environments: NO_ENVIRONMENTS,
  sets: {},
  runtime: DEFAULT_RUNTIME,
})

/**
 * Read the Project declared by `astrale.config.ts` without executing it: the configuration is
 * the single entry point of a domain, but importing it would load the adapter, the Runtime
 * and every authored effect. Local `const` bindings are followed; dynamic constructions are
 * simply not seen.
 */
export function analyzeProjectConfig(root: string): ProjectConfigAnalysis {
  const project = resolve(root)
  const config = join(project, 'astrale.config.ts')
  if (!existsSync(config)) return NO_PROJECT
  const source = addSourceFile(config)
  if (source === null) return NO_PROJECT
  const exported = source.getExportAssignments().find((entry) => !entry.isExportEquals())
  const call = resolveLocalValue(exported?.getExpression(), source)
  if (!call || !Node.isCallExpression(call)) return NO_PROJECT
  if (!isSdkCall(call, source, 'defineProject', PROJECT_MODULES)) return NO_PROJECT
  const input = resolveLocalValue(call.getArguments()[0], source)
  if (!input || !Node.isObjectLiteralExpression(input)) return NO_PROJECT
  const { sets, ...environments } = environmentsOf(
    objectPropertyValue(input, 'environments'),
    source,
  )
  return Object.freeze({
    domainFile: domainOf(objectPropertyValue(input, 'domain'), source, project),
    datasets: Object.freeze(datasetsOf(objectPropertyValue(input, 'tests'), source)),
    environments: Object.freeze(environments),
    sets: Object.freeze(sets),
    runtime: runtimeOf(objectPropertyValue(input, 'entrypoints'), source),
  })
}

function runtimeOf(node: Node | undefined, source: SourceFile): string | null {
  if (node === undefined) return DEFAULT_RUNTIME
  const entrypoints = resolveLocalValue(node, source)
  if (!entrypoints || !Node.isObjectLiteralExpression(entrypoints)) return null
  const declared = objectPropertyValue(entrypoints, 'runtime')
  if (declared === undefined)
    return entrypoints.getProperties().some((property) => !Node.isPropertyAssignment(property))
      ? null
      : DEFAULT_RUNTIME
  const runtime = resolveLocalValue(declared, source)
  return runtime && (Node.isStringLiteral(runtime) || Node.isNoSubstitutionTemplateLiteral(runtime))
    ? runtime.getLiteralValue()
    : null
}

/**
 * The Environment names of `environments: { … }` and the adapter factory each `deployment`
 * calls, when visible. A spread, a computed name or a non-literal `environments` is not read and
 * leaves `complete` false: the names are then not all known.
 */
function environmentsOf(
  node: Node | undefined,
  source: SourceFile,
): DeclaredEnvironments & { sets: Record<string, EnvironmentSets | null> } {
  const sets: Record<string, EnvironmentSets | null> = {}
  if (node === undefined) return { declared: false, environments: [], complete: true, sets }
  const value = resolveLocalValue(node, source)
  if (!value || !Node.isObjectLiteralExpression(value)) {
    return { declared: true, environments: [], complete: false, sets }
  }
  const environments: DeclaredEnvironment[] = []
  let complete = true
  for (const property of value.getProperties()) {
    if (!Node.isPropertyAssignment(property) && !Node.isShorthandPropertyAssignment(property)) {
      complete = false
      continue
    }
    const name = Node.isPropertyAssignment(property)
      ? literalPropertyName(property.getNameNode())
      : property.getName()
    if (name === null) {
      complete = false
      continue
    }
    const environment = resolveLocalValue(
      Node.isPropertyAssignment(property) ? property.getInitializer() : property.getNameNode(),
      source,
    )
    const deployment =
      environment && Node.isObjectLiteralExpression(environment)
        ? resolveLocalValue(objectPropertyValue(environment, 'deployment'), source)
        : null
    const adapter =
      deployment && Node.isCallExpression(deployment)
        ? importedBindingOf(deployment.getExpression(), source)
        : null
    environments.push({ name, ...(adapter ? { adapter } : {}) })
    sets[name] = deployment && Node.isCallExpression(deployment) ? setsOf(deployment, source) : null
  }
  return { declared: true, environments, complete, sets }
}

/**
 * What a deployment call's parameters set, by name: `secrets`, the keys of `vars`, and the
 * `binding` of each of `wrangler`'s `services` and `dispatch_namespaces`. Null when `secrets` or
 * `vars` is not written literally; bindings Studio cannot read are left out.
 */
function setsOf(deployment: CallExpression, source: SourceFile): EnvironmentSets | null {
  const argument = deployment.getArguments()[0]
  if (argument === undefined) return { vars: [], bindings: [] }
  const parameters = literalEntries(resolveLocalValue(argument, source), source)
  if (parameters === null) return null
  const secrets = resolveLocalValue(parameters.get('secrets'), source)
  if (secrets && !(Node.isStringLiteral(secrets) || Node.isNoSubstitutionTemplateLiteral(secrets)))
    return null
  const written = parameters.get('vars')
  const vars =
    written === undefined ? new Map() : literalEntries(resolveLocalValue(written, source), source)
  if (vars === null) return null
  const wrangler = literalEntries(resolveLocalValue(parameters.get('wrangler'), source), source)
  const bindings = ['services', 'dispatch_namespaces'].flatMap((key) => {
    const list = resolveLocalValue(wrangler?.get(key), source)
    if (!list || !Node.isArrayLiteralExpression(list)) return []
    return list.getElements().flatMap((element) => {
      const binding = resolveLocalValue(
        literalEntries(resolveLocalValue(element, source), source)?.get('binding'),
        source,
      )
      return binding && Node.isStringLiteral(binding) ? [binding.getLiteralValue()] : []
    })
  })
  return {
    ...(secrets ? { secretsFile: secrets.getLiteralValue() } : {}),
    vars: [...vars.keys()].sort(),
    bindings: bindings.sort(),
  }
}

/**
 * An object literal's values by key, with the entries of a local object literal it spreads, the
 * last one written winning; null when it is no object literal or Studio cannot name a key.
 */
function literalEntries(
  node: Node | null,
  source: SourceFile,
  depth = 0,
): Map<string, Node> | null {
  if (!node || !Node.isObjectLiteralExpression(node) || depth > 3) return null
  const entries = new Map<string, Node>()
  for (const property of node.getProperties()) {
    if (Node.isSpreadAssignment(property)) {
      const spread = literalEntries(
        resolveLocalValue(property.getExpression(), source),
        source,
        depth + 1,
      )
      if (spread === null) return null
      for (const [key, value] of spread) entries.set(key, value)
      continue
    }
    if (Node.isPropertyAssignment(property)) {
      const key = literalPropertyName(property.getNameNode())
      if (key === null) return null
      entries.set(key, property.getInitializer() ?? property)
    } else if (Node.isShorthandPropertyAssignment(property)) {
      entries.set(property.getName(), property.getNameNode())
    } else return null
  }
  return entries
}

function literalPropertyName(node: Node): string | null {
  if (Node.isIdentifier(node)) return node.getText()
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return node.getLiteralValue()
  }
  return null
}

/** The module and export an identifier (or `namespace.member`) is imported as, verbatim. */
function importedBindingOf(
  node: Node,
  source: SourceFile,
): { module: string; export: string } | null {
  const value = unwrap(node)
  for (const declaration of source.getImportDeclarations()) {
    const module = declaration.getModuleSpecifierValue()
    if (Node.isIdentifier(value)) {
      const local = value.getText()
      if (declaration.getDefaultImport()?.getText() === local) return { module, export: 'default' }
      const named = declaration
        .getNamedImports()
        .find((entry) => (entry.getAliasNode()?.getText() ?? entry.getName()) === local)
      if (named) return { module, export: named.getName() }
    } else if (
      Node.isPropertyAccessExpression(value) &&
      declaration.getNamespaceImport()?.getText() === value.getExpression().getText()
    ) {
      return { module, export: value.getName() }
    }
  }
  return null
}

function domainOf(node: Node | undefined, source: SourceFile, root: string): string | null {
  const domain = resolveLocalValue(node, source)
  return domain ? importedModuleOf(domain, source, root) : null
}

function datasetsOf(node: Node | undefined, source: SourceFile): string[] {
  const tests = resolveLocalValue(node, source)
  if (!tests || !Node.isCallExpression(tests)) return []
  if (!isSdkCall(tests, source, 'tests', TESTING_MODULES)) return []
  const input = resolveLocalValue(tests.getArguments()[0], source)
  if (!input || !Node.isObjectLiteralExpression(input)) return []
  const list = resolveLocalValue(objectPropertyValue(input, 'datasets'), source)
  if (!list || !Node.isArrayLiteralExpression(list)) return []
  const paths: string[] = []
  for (const element of list.getElements()) {
    const reference = resolveLocalValue(element, source)
    if (!reference || !Node.isCallExpression(reference)) continue
    if (!isSdkCall(reference, source, 'dataset', TESTING_MODULES)) continue
    const argument = reference.getArguments()[0]
    const literal = argument ? unwrap(argument) : undefined
    if (!literal) continue
    if (!Node.isStringLiteral(literal) && !Node.isNoSubstitutionTemplateLiteral(literal)) continue
    const path = literal.getLiteralValue()
    if (!paths.includes(path)) paths.push(path)
  }
  return paths
}

/** The module an identifier is imported from (named, aliased or default), resolved inside the root. */
function importedModuleOf(node: Node, source: SourceFile, root: string): string | null {
  const value = unwrap(node)
  return Node.isIdentifier(value) ? moduleImportingName(value.getText(), source, root) : null
}

/** The module that binds local `name` (named, aliased or default import), resolved inside the root. */
function moduleImportingName(name: string, source: SourceFile, root: string): string | null {
  for (const declaration of source.getImportDeclarations()) {
    const named = declaration
      .getNamedImports()
      .some((entry) => (entry.getAliasNode()?.getText() ?? entry.getName()) === name)
    if (named || declaration.getDefaultImport()?.getText() === name) {
      return resolveAuthoredModule(root, source, declaration.getModuleSpecifierValue())
    }
  }
  return null
}

/** Resolve only the Domain definition declared by the exported Project. */
export function resolveDomainEntry(root: string): string | null {
  return analyzeProjectConfig(root).domainFile
}

/**
 * Resolve the authored Schema module selected by the composition's `schema` binding.
 *
 * The Domain definition is the composition source of truth, but importing it would also
 * load Runtime, Frontend, integrations, and any authored top-level effects. Studio follows
 * the Schema binding statically instead, then imports only that module in its isolated
 * extractor subprocess.
 */
export function resolveSchemaEntry(root: string, domainFile: string): string | null {
  const project = resolve(root)
  const source = addSourceFile(domainFile)
  if (source === null) return null

  for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!isSdkCall(call, source, 'defineDomain', DOMAIN_MODULES)) {
      continue
    }
    const input = resolveLocalValue(call.getArguments()[0], source)
    if (!input || !Node.isObjectLiteralExpression(input)) continue
    const schema = objectPropertyValue(input, 'schema')
    if (!schema) continue
    const selected = schemaModuleOf(schema, source, project)
    if (selected !== null) return selected
  }
  return null
}

/**
 * The origin a Domain's Schema declares (`defineSchema('<origin>', …)`), read without importing
 * it, so without the SDK its dependencies hold: in the Schema module, else in the modules it
 * re-exports, one level down. Only a literal, directly, through a local `const`, or through a
 * `const` the Domain's own module exports (`import { ORIGIN } from './origin.js'`), and only one:
 * anything else is no answer. It names a Domain its dependencies keep from being read, which has
 * no other name than its id.
 */
export function declaredOrigin(handle: Pick<DomainHandle, 'root' | 'schemaIndex'>): string | null {
  const root = resolve(handle.root)
  const entry = addSourceFile(handle.schemaIndex)
  if (entry === null) return null
  const origins = new Set(originsIn(root, entry))
  if (origins.size === 0)
    for (const declaration of entry.getExportDeclarations()) {
      const specifier = declaration.getModuleSpecifierValue()
      const file = specifier ? resolveAuthoredModule(root, entry, specifier) : null
      const source = file ? addSourceFile(file) : null
      if (source) for (const origin of originsIn(root, source)) origins.add(origin)
    }
  const [only, ...rest] = origins
  return only !== undefined && rest.length === 0 ? only : null
}

function originsIn(root: string, source: SourceFile): string[] {
  return source.getDescendantsOfKind(SyntaxKind.CallExpression).flatMap((call) => {
    if (!isSdkCall(call, source, 'defineSchema', SCHEMA_MODULES)) return []
    const origin = resolveAuthoredValue(root, call.getArguments()[0], source)
    return origin && (Node.isStringLiteral(origin) || Node.isNoSubstitutionTemplateLiteral(origin))
      ? [origin.getLiteralValue()]
      : []
  })
}

/** How many imports a value is followed through, across the Domain's own modules. */
const AUTHORED_HOPS = 3

/**
 * A value as `resolveLocalValue` reads it, followed through a named import of the Domain's own
 * modules (relative, or its `#` imports) to the `const` exported there: never into a package.
 */
function resolveAuthoredValue(
  root: string,
  node: Node | undefined,
  source: SourceFile,
  hops = AUTHORED_HOPS,
): Node | null {
  const value = resolveLocalValue(node, source)
  if (value === null || !Node.isIdentifier(value) || hops === 0) return value
  const local = value.getText()
  for (const declaration of source.getImportDeclarations()) {
    const named = declaration
      .getNamedImports()
      .find((each) => (each.getAliasNode()?.getText() ?? each.getName()) === local)
    if (named === undefined) continue
    const file = resolveAuthoredModule(root, source, declaration.getModuleSpecifierValue())
    const module = file ? addSourceFile(file) : null
    const exported = module?.getVariableDeclaration(named.getName())
    if (!module || !exported?.isExported()) return value
    return resolveAuthoredValue(root, exported.getNameNode(), module, hops - 1)
  }
  return value
}

export function isDomainDir(root: string): boolean {
  const project = resolve(root)
  if (!existsSync(join(project, 'astrale.config.ts'))) return false
  const domain = resolveDomainEntry(project)
  return domain !== null && resolveSchemaEntry(project, domain) !== null
}

export function registerDomain(root: string): DomainHandle | null {
  const project = resolve(root)
  const configFile = join(project, 'astrale.config.ts')
  const domainFile = resolveDomainEntry(project)
  if (domainFile === null || !existsSync(configFile)) return null
  const schemaIndex = resolveSchemaEntry(project, domainFile)
  if (schemaIndex === null) return null
  const schemaDir = dirname(schemaIndex)
  const handle: DomainHandle = {
    id: workspaceKey(project),
    root: project,
    configFile,
    domainFile,
    schemaDirName: relative(project, schemaDir).replaceAll('\\', '/') || '.',
    schemaDir,
    schemaIndex,
  }
  const current = registry.get(handle.id)
  if (
    current?.root === handle.root &&
    current.configFile === handle.configFile &&
    current.domainFile === handle.domainFile &&
    current.schemaIndex === handle.schemaIndex
  ) {
    return current
  }
  registry.set(handle.id, handle)
  return handle
}

export function unregisterDomain(id: string): void {
  registry.delete(id)
}

/**
 * List the Domains in `order` from now on, any other after them. The first Domain listed is the
 * one a page opens on when nothing says otherwise, so the order is a folder's own, as its scan
 * finds it, never the history of what was registered when.
 */
export function arrangeDomains(order: readonly string[]): void {
  const listed = new Set(order)
  const arranged = [
    ...order.flatMap((id) => (registry.has(id) ? [[id, registry.get(id)!] as const] : [])),
    ...[...registry].filter(([id]) => !listed.has(id)),
  ]
  registry.clear()
  for (const [id, handle] of arranged) registry.set(id, handle)
}

export function getDomain(id: string): DomainHandle | undefined {
  return registry.get(id)
}

export function allDomains(): DomainHandle[] {
  return [...registry.values()]
}

/**
 * Parsed config/Domain definition sources, keyed by path and reused while the file's text is
 * byte-identical. The workspace rescan analyzes every domain twice (`isDomainDir`, then
 * `registerDomain`) every tick; re-reading the text is cheap, re-parsing it is not. The
 * key is the content itself (not mtime), so any edit is seen on the very next call.
 * Only the parse is cached: module resolution (`isFile`, `imports` maps) stays live.
 */
const parsedSources = new Map<string, { readonly text: string; readonly source: SourceFile }>()

function addSourceFile(file: string): SourceFile | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    parsedSources.delete(file)
    return null
  }
  const cached = parsedSources.get(file)
  if (cached?.text === text) return cached.source
  const source = parseSourceFile(file)
  // Cache only when the parse provably saw `text` (a write between the read and the
  // parse, or any normalization, simply leaves the entry out).
  if (source !== null && source.getFullText() === text) parsedSources.set(file, { text, source })
  else parsedSources.delete(file)
  return source
}

function parseSourceFile(file: string): SourceFile | null {
  try {
    const project = new Project({
      useInMemoryFileSystem: false,
      skipAddingFilesFromTsConfig: true,
      skipFileDependencyResolution: true,
      skipLoadingLibFiles: true,
      compilerOptions: { allowJs: true, allowImportingTsExtensions: true },
    })
    return project.addSourceFileAtPath(file)
  } catch {
    return null
  }
}

function unwrap(node: Node): Node {
  let current = node
  while (
    Node.isAsExpression(current) ||
    Node.isSatisfiesExpression(current) ||
    Node.isParenthesizedExpression(current) ||
    Node.isTypeAssertion(current) ||
    Node.isNonNullExpression(current)
  ) {
    current = current.getExpression()
  }
  return current
}

function resolveLocalValue(
  node: Node | undefined,
  source: SourceFile,
  seen = new Set<string>(),
): Node | null {
  if (!node) return null
  const value = unwrap(node)
  if (!Node.isIdentifier(value)) return value
  const key = `${source.getFilePath()}:${value.getText()}`
  if (seen.has(key)) return value
  seen.add(key)
  const initializer = source.getVariableDeclaration(value.getText())?.getInitializer()
  return initializer ? resolveLocalValue(initializer, source, seen) : value
}

/** True when `call` invokes `name` imported (named, aliased or namespaced) from one of `modules`. */
function isSdkCall(
  call: CallExpression,
  source: SourceFile,
  name: string,
  modules: ReadonlySet<string>,
): boolean {
  const expression = call.getExpression()
  if (Node.isIdentifier(expression)) {
    const localName = expression.getText()
    return source
      .getImportDeclarations()
      .some(
        (declaration) =>
          modules.has(declaration.getModuleSpecifierValue()) &&
          declaration
            .getNamedImports()
            .some(
              (named) =>
                named.getName() === name &&
                (named.getAliasNode()?.getText() ?? named.getName()) === localName,
            ),
      )
  }
  if (!Node.isPropertyAccessExpression(expression) || expression.getName() !== name) return false
  const namespace = expression.getExpression()
  if (!Node.isIdentifier(namespace)) return false
  return source
    .getImportDeclarations()
    .some(
      (declaration) =>
        modules.has(declaration.getModuleSpecifierValue()) &&
        declaration.getNamespaceImport()?.getText() === namespace.getText(),
    )
}

function objectPropertyValue(object: ObjectLiteralExpression, name: string) {
  const property = object.getProperty(name)
  if (property && Node.isPropertyAssignment(property)) return property.getInitializer()
  if (property && Node.isShorthandPropertyAssignment(property)) return property.getNameNode()
  return undefined
}

function schemaModuleOf(node: Node, source: SourceFile, root: string): string | null {
  const value = unwrap(node)
  if (Node.isIdentifier(value)) {
    const initializer = source.getVariableDeclaration(value.getText())?.getInitializer()
    if (initializer) return schemaModuleOf(initializer, source, root)
    return moduleImportingName(value.getText(), source, root)
  }
  if (Node.isPropertyAccessExpression(value) && Node.isIdentifier(value.getExpression())) {
    const namespace = value.getExpression().getText()
    for (const declaration of source.getImportDeclarations()) {
      if (declaration.getNamespaceImport()?.getText() === namespace) {
        return resolveAuthoredModule(root, source, declaration.getModuleSpecifierValue())
      }
    }
  }
  return null
}

function resolveAuthoredModule(root: string, from: SourceFile, specifier: string): string | null {
  const fromDir = dirname(from.getFilePath())
  let candidates: string[] = []
  if (specifier.startsWith('.')) {
    candidates = sourceCandidates(resolve(fromDir, specifier))
  } else if (isPackageImportSpecifier(specifier)) {
    // Read the Domain's own `imports` map rather than asking the host resolver:
    // a compiled standalone cannot resolve an external package's aliases, and
    // rejected every Domain whose definition imports `#schema`.
    candidates = resolvePackageImport(specifier, fromDir).flatMap(sourceCandidates)
  } else {
    return null
  }
  for (const candidate of candidates) {
    if (!isFile(candidate)) continue
    const rel = relative(root, candidate)
    if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) {
      continue
    }
    return candidate
  }
  return null
}

function sourceCandidates(file: string): string[] {
  const extension = extname(file)
  const sourceBase = /\.[cm]?jsx?$/u.test(extension) ? file.slice(0, -extension.length) : file
  return [
    file,
    `${sourceBase}.ts`,
    `${sourceBase}.tsx`,
    `${sourceBase}.mts`,
    `${sourceBase}.cts`,
    join(file, 'index.ts'),
    join(file, 'index.tsx'),
  ]
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}
