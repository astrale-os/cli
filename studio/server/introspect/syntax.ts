/**
 * Tolerant ts-morph project construction and authored-source resolution.
 *
 * This module owns syntax/value lookup only. It does not interpret handlers or
 * schema members: what a Domain's code does is the SDK's reading (`./behavior`).
 */
import { existsSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve as resolvePath } from 'node:path'
import {
  Node,
  Project,
  SyntaxKind,
  type ArrowFunction,
  type CallExpression,
  type FunctionDeclaration,
  type FunctionExpression,
  type MethodDeclaration,
  type ObjectLiteralExpression,
  type SourceFile,
} from 'ts-morph'

import { isPackageImportSpecifier, resolvePackageImport } from '../domain/package-imports'

/**
 * A fresh ts-morph project: no tsconfig, tolerant of errors. Names are bound within the files it
 * holds (`declarationOf`), and imports are followed by this module's own resolution, so its
 * checker resolves no module: it neither reads installed packages nor resolves every import again
 * each time a file is added.
 */
export function newProject(): Project {
  return new Project({
    useInMemoryFileSystem: false,
    skipFileDependencyResolution: true,
    skipLoadingLibFiles: true,
    compilerOptions: {
      allowJs: true,
      // `allowImportingTsExtensions` keeps `.ts`-suffixed imports from blowing up.
      allowImportingTsExtensions: true,
      noResolve: true,
    },
  })
}

/** Add a file to the project if it exists; returns undefined otherwise. */
export function tryAddFile(project: Project, file: string): SourceFile | undefined {
  try {
    if (!existsSync(file)) return undefined
    return project.getSourceFile(file) ?? project.addSourceFileAtPath(file)
  } catch {
    return undefined
  }
}

/**
 * Path relative to `root`, POSIX-style ('schema/monitor.ts'), never absolute. Both sides are
 * compared through symlinks; a missing file through its nearest existing directory.
 */
export function relToRoot(root: string, file: string): string {
  const abs = isAbsolute(file) ? file : resolvePath(root, file)
  const canonical = (value: string): string => {
    try {
      return realpathSync(value)
    } catch {
      const parent = dirname(value)
      return parent === value ? value : join(canonical(parent), basename(value))
    }
  }
  return relative(canonical(root), canonical(abs)).split('\\').join('/')
}

/** The callee identifier name of a call, e.g. `method` / `classMethods` / `todo`; undefined for any other node. */
export function calleeName(call: Node | null | undefined): string | undefined {
  if (!call || !Node.isCallExpression(call)) return undefined
  const expr = call.getExpression()
  if (Node.isIdentifier(expr)) return expr.getText()
  if (Node.isPropertyAccessExpression(expr)) return expr.getName()
  return undefined
}

/** Remove syntax-only wrappers around a runtime value. */
export function unwrapExpression(node: Node): Node {
  let current = node
  while (
    Node.isParenthesizedExpression(current) ||
    Node.isAsExpression(current) ||
    Node.isSatisfiesExpression(current) ||
    Node.isTypeAssertion(current) ||
    Node.isNonNullExpression(current)
  ) {
    current = current.getExpression()
  }
  return current
}

/** The value a local name holds, through syntax-only wrappers and local aliases; the node itself otherwise. */
export function localValue(
  node: Node | undefined,
  source: SourceFile,
  seen = new Set<string>(),
): Node | null {
  if (!node) return null
  const value = unwrapExpression(node)
  if (!Node.isIdentifier(value)) return value
  const key = `${source.getFilePath()}:${value.getText()}`
  if (seen.has(key)) return value
  seen.add(key)
  const initializer = source.getVariableDeclaration(value.getText())?.getInitializer()
  return initializer ? localValue(initializer, source, seen) : value
}

/** Resolve a local or relatively imported identifier to its runtime value. */
export function valueOfIdentifier(id: Node): Node | undefined {
  if (!Node.isIdentifier(id)) return undefined
  const decl = firstValueDeclaration(id)
  if (decl && Node.isVariableDeclaration(decl)) return decl.getInitializer()
  if (decl && Node.isFunctionDeclaration(decl)) return decl
  return resolveImportedValue(id)
}

/** Follow a named relative import to the exported value that defines it. */
export function resolveImportedValue(id: Node): Node | undefined {
  if (!Node.isIdentifier(id)) return undefined
  const localName = id.getText()
  const sourceFile = id.getSourceFile()

  for (const imp of sourceFile.getImportDeclarations()) {
    for (const named of imp.getNamedImports()) {
      const local = named.getAliasNode()?.getText() ?? named.getName()
      if (local !== localName) continue
      const target = resolveModuleFile(sourceFile, imp.getModuleSpecifierValue())
      if (!target) return undefined
      return findExportedValue(id.getProject(), target, named.getName(), new Set<string>())
    }
  }
  return undefined
}

/** Find an exported variable/function value, following local and barrel exports. */
function findExportedValue(
  project: Project,
  file: string,
  exportName: string,
  seen: Set<string>,
): Node | undefined {
  const key = `${file}:${exportName}`
  if (seen.has(key)) return undefined
  seen.add(key)
  const sf = tryAddFile(project, file)
  if (!sf) return undefined

  const localValue = (name: string, exportedOnly: boolean): Node | undefined => {
    const variable = sf
      .getVariableDeclarations()
      .find(
        (candidate) => candidate.getName() === name && (!exportedOnly || candidate.isExported()),
      )
    if (variable) return variable.getInitializer()
    return sf
      .getFunctions()
      .find(
        (candidate) => candidate.getName() === name && (!exportedOnly || candidate.isExported()),
      )
  }

  const direct = localValue(exportName, true)
  if (direct) return direct

  for (const ex of sf.getExportDeclarations()) {
    const modSpec = ex.getModuleSpecifierValue()
    const target = modSpec ? resolveModuleFile(sf, modSpec) : undefined
    const named = ex.getNamedExports()
    if (named.length > 0) {
      for (const specifier of named) {
        const exposed = specifier.getAliasNode()?.getText() ?? specifier.getName()
        if (exposed !== exportName) continue
        const original = specifier.getName()
        if (target) return findExportedValue(project, target, original, seen)
        return localValue(original, false)
      }
    } else if (target) {
      const found = findExportedValue(project, target, exportName, seen)
      if (found) return found
    }
  }
  return undefined
}

/** First value/declaration node a name resolves to (definition, not reference). */
function firstValueDeclaration(node: Node): Node | undefined {
  const idNode = Node.isIdentifier(node)
    ? node
    : node.getFirstDescendantByKind(SyntaxKind.Identifier)
  return idNode && declarationOf(idNode)
}

/**
 * The declaration an identifier refers to. A shorthand property (`{ integrations }`)
 * names the property and the binding at once; the binding is the value.
 */
export function declarationOf(identifier: Node): Node | undefined {
  const parent = identifier.getParent()
  const symbol =
    parent && Node.isShorthandPropertyAssignment(parent)
      ? parent.getValueSymbol()
      : identifier.getSymbol()
  return symbol?.getDeclarations()[0]
}

/** Resolve a relative module specifier to a concrete .ts file path on disk. */
function resolveModuleFile(from: SourceFile, spec: string): string | undefined {
  const baseDir = dirname(from.getFilePath())
  if (!spec.startsWith('.')) {
    // Current SDK projects use package `imports` aliases such as `#functions/risk`.
    // Read the project's own manifest rather than asking the host resolver: a
    // compiled standalone cannot resolve an external package's aliases at all.
    if (!isPackageImportSpecifier(spec)) return undefined
    for (const target of resolvePackageImport(spec, baseDir)) {
      const found = firstExisting(target)
      if (found) return found
    }
    return undefined
  }
  return firstExisting(resolvePath(baseDir, spec))
}

/**
 * The authored file behind a module target, tolerating an emitted `.js` suffix: the target
 * itself, its TypeScript source, its JavaScript one, or a directory's index, and never a
 * directory.
 */
export function firstExisting(base: string): string | undefined {
  const sourceBase = base.replace(/\.(?:[cm]?js|jsx)$/, '')
  const candidates = [
    base,
    sourceBase.endsWith('.ts') ? sourceBase : `${sourceBase}.ts`,
    sourceBase.endsWith('.tsx') ? sourceBase : `${sourceBase}.tsx`,
    `${sourceBase}.js`,
    `${sourceBase}.jsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
    `${base}/index.jsx`,
  ]
  return candidates.find(isFile)
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** A function written as a declaration, an arrow or an expression: what a helper is. */
function isFunction(node: Node): node is FunctionDeclaration | ArrowFunction | FunctionExpression {
  return (
    Node.isFunctionDeclaration(node) ||
    Node.isArrowFunction(node) ||
    Node.isFunctionExpression(node)
  )
}

type Callable = FunctionDeclaration | ArrowFunction | FunctionExpression | MethodDeclaration

/** A function or a method: what a call can run. */
export function isCallable(node: Node): node is Callable {
  return isFunction(node) || Node.isMethodDeclaration(node)
}

/** The binding that holds a declaration: `export const deleteComment = …`. */
export function bindingName(call: CallExpression): string | undefined {
  const declaration = call.getFirstAncestorByKind(SyntaxKind.VariableDeclaration)
  return declaration && unwrapExpression(declaration.getInitializer() ?? declaration) === call
    ? declaration.getName()
    : undefined
}

/** Stable identity of a syntax node across aliases: `<file>:<start offset>`. */
export function nodeKey(node: Node): string {
  return `${node.getSourceFile().getFilePath()}:${node.getStart()}`
}

/** Resolve a value to an object literal, following local/imported identifiers. */
export function resolveObjectLiteral(
  node: Node,
  seen = new Set<string>(),
): ObjectLiteralExpression | undefined {
  const value = unwrapExpression(node)
  const key = nodeKey(value)
  if (seen.has(key)) return undefined
  seen.add(key)
  if (Node.isObjectLiteralExpression(value)) return value
  if (Node.isIdentifier(value)) {
    const resolved = valueOfIdentifier(value)
    if (resolved) return resolveObjectLiteral(resolved, seen)
  }
  return undefined
}

/** Value carried by an object-literal property, including shorthand/method syntax. */
export function objectPropertyValue(prop: Node): Node | undefined {
  if (Node.isPropertyAssignment(prop)) return prop.getInitializer()
  if (Node.isShorthandPropertyAssignment(prop)) return prop.getNameNode()
  if (Node.isMethodDeclaration(prop)) return prop
  return undefined
}

/** A string-literal property value, e.g. `as: 'page'` → 'page'. */
export function stringLiteralOfProp(obj: Node, name: string): string | undefined {
  if (!Node.isObjectLiteralExpression(obj)) return undefined
  const prop = obj.getProperty(name)
  if (!prop || !Node.isPropertyAssignment(prop)) return undefined
  const v = prop.getInitializer()
  if (v && (Node.isStringLiteral(v) || Node.isNoSubstitutionTemplateLiteral(v)))
    return v.getLiteralText()
  return undefined
}

/** The key name of an object-literal property (assignment / shorthand / method). */
export function propertyKey(prop: Node): string | undefined {
  if (
    Node.isPropertyAssignment(prop) ||
    Node.isShorthandPropertyAssignment(prop) ||
    Node.isMethodDeclaration(prop)
  ) {
    const nameNode = prop.getNameNode()
    if (Node.isStringLiteral(nameNode)) return nameNode.getLiteralText()
    if (Node.isComputedPropertyName(nameNode)) return undefined // skip `[expr]: …`
    return nameNode.getText()
  }
  // Spread (`...knobs`) — no single key.
  return undefined
}

/** The factory of an SDK curried declaration: `defineAction<S>()(…)` → 'defineAction'. */
function curriedFactory(call: CallExpression): string | undefined {
  const expression = unwrapExpression(call.getExpression())
  if (!Node.isCallExpression(expression)) return undefined
  const factory = unwrapExpression(expression.getExpression())
  return Node.isIdentifier(factory) ? factory.getText() : undefined
}

/** What a `defineQuery()(…)` or `defineMutation()(…)` call declares; undefined for any other call. */
export function definitionKind(call: CallExpression): 'query' | 'mutation' | undefined {
  const factory = curriedFactory(call)
  if (factory === 'defineQuery') return 'query'
  if (factory === 'defineMutation') return 'mutation'
  return undefined
}

/**
 * A node's source as a code span in gap prose: on one line, shortened, and fenced with more
 * backticks than any run it holds, so a template literal still reads as one span.
 */
export function quotedSource(node: Node): string {
  const text = node.getText().replace(/\s+/g, ' ')
  const short = text.length > 48 ? `${text.slice(0, 47)}…` : text
  const fence = '`'.repeat(Math.max(0, ...(short.match(/`+/g) ?? []).map((run) => run.length)) + 1)
  const pad = short.startsWith('`') || short.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${short}${pad}${fence}`
}

/** A string-literal call argument, e.g. the declared key of `defineAction()('Issue.rename', …)`. */
export function stringArgument(call: CallExpression, index: number): string | undefined {
  const argument = call.getArguments()[index]
  return argument &&
    (Node.isStringLiteral(argument) || Node.isNoSubstitutionTemplateLiteral(argument))
    ? argument.getLiteralText()
    : undefined
}

/**
 * Harvest the leading JSDoc / line-comment block immediately above `node`,
 * stripped of comment markers, collapsed to a single trimmed string.
 */
export function leadingDoc(node: Node): string | undefined {
  // Prefer real JSDoc nodes when present (ts-morph exposes them on many decls).
  const anyNode = node as unknown as { getJsDocs?: () => Array<{ getText: () => string }> }
  if (typeof anyNode.getJsDocs === 'function') {
    const docs = anyNode.getJsDocs()
    if (docs.length > 0) {
      const text = docs.map((d) => d.getText()).join('\n')
      const cleaned = cleanComment(text)
      if (cleaned) return cleaned
    }
  }
  // Fall back to raw leading comment ranges (covers `//` line comments too).
  const ranges = node.getLeadingCommentRanges()
  if (ranges.length === 0) return undefined
  const raw = ranges.map((r) => r.getText()).join('\n')
  const cleaned = cleanComment(raw)
  return cleaned || undefined
}

/** Strip `/** *​/`, `//`, leading `*` gutters; collapse to a tidy single line. */
function cleanComment(raw: string): string {
  const lines = raw
    .replace(/\/\*\*?/g, '')
    .replace(/\*\//g, '')
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*\*\s?/, '')
        .replace(/^\s*\/\/\s?/, '')
        .trim(),
    )
    .filter((l) => l.length > 0)
  return lines.join(' ').replace(/\s+/g, ' ').trim()
}
