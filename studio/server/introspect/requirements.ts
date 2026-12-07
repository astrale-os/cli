/**
 * The Roles a Domain's release binds (`defineDomain({ requirements: requirements({ roles }) })`), by
 * the Core Node each names: who extends a Role (`members`) and who may grant it (`granters`).
 *
 * In Build they are read from the code, statically, as the rest of the overlay: Build compiles them
 * into the release, and Studio never executes a Domain's code. A Role or a holder is
 * `requirements.domain`, or a Core Node named through a resolved Schema: `K.core.nodes.reader`,
 * `language.resolve(Shell).core.nodes['profile.admin']`, `S.dependencies.shell.core.nodes.admin`,
 * directly or through a `const`. Anything else leaves the Roles `unknown`, never guessed. Elsewhere
 * they are what the release says (`../source/release`).
 */
import { Node, SyntaxKind, type CallExpression, type Project, type SourceFile } from 'ts-morph'

import type {
  CoreNodeRef,
  DomainRoles,
  RoleBinding,
  RoleHolder,
} from '../../shared/contracts/release'

import { KERNEL_ORIGIN } from '../../shared/contracts/project'
import {
  propertyKey,
  resolveObjectLiteral,
  tryAddFile,
  unwrapExpression,
  valueOfIdentifier,
} from './syntax'

/** The Schemas a Role can be named through: the Domain's own and each one in its closure. */
export interface RoleSchemas {
  origin: string
  /** each Schema's dependency aliases and the Core Node names it declares, by origin */
  schemas: ReadonlyMap<string, { dependencies: Record<string, string>; nodes: ReadonlySet<string> }>
}

const HOPS = 4

/**
 * The Roles the Domain at `domainFile` binds; `unknown` when the module cannot be named or read,
 * or a binding is not written so that Studio can tell which Core Node it names.
 */
export function declaredRoles(
  project: Project,
  domainFile: string | null,
  schemas: RoleSchemas,
): DomainRoles {
  if (domainFile === null)
    return unknown('Studio can’t tell which module is the Domain: the Project names it in code.')
  const source = tryAddFile(project, domainFile)
  if (!source) return unknown('Studio can’t read the Domain’s module.')
  const options = domainOptions(source)
  if (!options) return unknown('Studio can’t find the Domain’s defineDomain() in its code.')
  const written = options.getProperty('requirements')
  if (!written) return { status: 'declared', bindings: [] }
  const value = valueOf(written)
  const declared = value && requirementsObject(value)
  if (!declared) return unknown('Its requirements are not written as requirements({ … }).')
  for (const property of declared.getProperties())
    if (Node.isSpreadAssignment(property))
      return unknown(`Studio can’t read ${excerpt(property)} in its requirements.`)
  const roles = declared.getProperty('roles')
  if (!roles) return { status: 'declared', bindings: [] }
  const list = valueOf(roles)
  const entries = list && arrayOf(list)
  if (!entries) return unknown('Its Roles are not written as a list Studio can read.')
  const bindings: RoleBinding[] = []
  for (const entry of entries) {
    const binding = bindingOf(entry, schemas)
    if (typeof binding === 'string') return unknown(binding)
    bindings.push(binding)
  }
  return { status: 'declared', bindings }
}

const unknown = (reason: string): DomainRoles => ({ status: 'unknown', reason })

/** The options object of the module's `defineDomain(…)`: the default export's, else the only one. */
function domainOptions(source: SourceFile) {
  const calls = source
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((call) => calleeText(call) === 'defineDomain')
  const exported = source.getExportAssignments().find((entry) => !entry.isExportEquals())
  const target = exported && follow(exported.getExpression())
  const chosen =
    (target && calls.find((call) => sameNode(call, target))) ??
    (calls.length === 1 ? calls[0] : undefined)
  const argument = chosen?.getArguments()[0]
  return argument ? resolveObjectLiteral(argument) : undefined
}

function sameNode(left: Node, right: Node): boolean {
  return (
    left.getSourceFile().getFilePath() === right.getSourceFile().getFilePath() &&
    left.getStart() === right.getStart()
  )
}

/** The value a property holds, followed through local and imported `const`s. */
function valueOf(property: Node): Node | undefined {
  const value = Node.isPropertyAssignment(property)
    ? property.getInitializer()
    : Node.isShorthandPropertyAssignment(property)
      ? property.getNameNode()
      : undefined
  return value === undefined ? undefined : follow(value)
}

function follow(node: Node): Node | undefined {
  let value: Node | undefined = unwrapExpression(node)
  for (let hop = 0; value && Node.isIdentifier(value) && hop < HOPS; hop += 1) {
    const next = valueOfIdentifier(value)
    value = next === undefined ? undefined : unwrapExpression(next)
  }
  return value
}

/** `requirements({ … })`'s object, or the object written in its place. */
function requirementsObject(value: Node) {
  if (Node.isObjectLiteralExpression(value)) return value
  if (!Node.isCallExpression(value) || calleeText(value) !== 'requirements') return undefined
  const argument = value.getArguments()[0]
  return argument ? resolveObjectLiteral(argument) : undefined
}

function arrayOf(value: Node): Node[] | undefined {
  if (!Node.isArrayLiteralExpression(value)) return undefined
  const elements = value.getElements()
  return elements.some((element) => Node.isSpreadElement(element)) ? undefined : elements
}

function bindingOf(entry: Node, schemas: RoleSchemas): RoleBinding | string {
  const object = resolveObjectLiteral(entry)
  if (!object) return `Studio can’t read ${excerpt(entry)} among its Roles.`
  const fields = new Map<string, Node>()
  for (const property of object.getProperties()) {
    const key = propertyKey(property)
    const value = Node.isSpreadAssignment(property) ? undefined : valueOf(property)
    if (key === undefined || value === undefined)
      return `Studio can’t read ${excerpt(property)} among its Roles.`
    fields.set(key, value)
  }
  const roleNode = fields.get('role')
  if (!roleNode) return `Studio can’t read ${excerpt(entry)} among its Roles.`
  const role = holderOf(roleNode, schemas)
  if (typeof role === 'string') return role
  if (role.kind === 'domain') return `Studio can’t read ${excerpt(roleNode)} as a Role.`
  const holders = (name: 'members' | 'granters'): RoleHolder[] | string => {
    const list = fields.get(name)
    if (list === undefined) return []
    const elements = arrayOf(list)
    if (!elements) return `Studio can’t read the ${name} of ${role.name}.`
    const out: RoleHolder[] = []
    for (const element of elements) {
      const holder = holderOf(element, schemas)
      if (typeof holder === 'string') return holder
      out.push(holder)
    }
    return out
  }
  const members = holders('members')
  if (typeof members === 'string') return members
  const granters = holders('granters')
  if (typeof granters === 'string') return granters
  return { role: { origin: role.origin, name: role.name }, members, granters }
}

/** `requirements.domain`, or the Core Node an expression names; or why Studio can't tell. */
function holderOf(expression: Node, schemas: RoleSchemas): RoleHolder | string {
  const cannot = `Studio can’t tell which Core Node ${excerpt(expression)} is.`
  let value = follow(expression)
  // `.ref` names the same Core Node as the definition it is read from
  if (value && Node.isPropertyAccessExpression(value) && value.getName() === 'ref')
    value = follow(value.getExpression())
  if (!value) return cannot
  if (
    Node.isPropertyAccessExpression(value) &&
    value.getName() === 'domain' &&
    unwrapExpression(value.getExpression()).getText() === 'requirements'
  )
    return { kind: 'domain' }
  const named = coreNodeOf(value)
  if (!named) return cannot
  const origin = named.base === undefined ? undefined : originOf(named.base, schemas, 0)
  const node =
    origin === undefined ? onlyHolding(named.name, schemas) : { origin, name: named.name }
  return node ? { kind: 'node', ...node } : cannot
}

/** `<base>.core.nodes.<name>` or `<base>.core.nodes['<name>']`: its base and the name. */
function coreNodeOf(value: Node): { base?: Node; name: string } | undefined {
  let name: string | undefined
  let nodes: Node | undefined
  if (Node.isPropertyAccessExpression(value)) {
    name = value.getName()
    nodes = value.getExpression()
  } else if (Node.isElementAccessExpression(value)) {
    const argument = value.getArgumentExpression()
    const literal = argument && unwrapExpression(argument)
    if (literal && (Node.isStringLiteral(literal) || Node.isNoSubstitutionTemplateLiteral(literal)))
      name = literal.getLiteralValue()
    nodes = value.getExpression()
  }
  if (name === undefined || nodes === undefined) return undefined
  nodes = unwrapExpression(nodes)
  if (!Node.isPropertyAccessExpression(nodes) || nodes.getName() !== 'nodes') return undefined
  const core = unwrapExpression(nodes.getExpression())
  if (!Node.isPropertyAccessExpression(core) || core.getName() !== 'core') return undefined
  return { base: core.getExpression(), name }
}

/**
 * The origin of a resolved Schema: `K` (the Kernel's), `<resolve>(X)` for the Schema `X` declares,
 * `<schema>.dependencies.<alias>` for the one that alias names; undefined when Studio can't tell.
 */
function originOf(base: Node, schemas: RoleSchemas, depth: number): string | undefined {
  if (depth > HOPS) return undefined
  const value = unwrapExpression(base)
  if (Node.isIdentifier(value)) {
    const imported = packageImport(value)
    if (imported === 'K' || imported === 'KernelSchema') return KERNEL_ORIGIN
    if (imported !== undefined) return undefined
    const next = valueOfIdentifier(value)
    return next === undefined ? undefined : originOf(next, schemas, depth + 1)
  }
  if (Node.isPropertyAccessExpression(value)) {
    const parent = unwrapExpression(value.getExpression())
    if (Node.isPropertyAccessExpression(parent) && parent.getName() === 'dependencies') {
      const of = originOf(parent.getExpression(), schemas, depth + 1)
      return of === undefined ? undefined : schemas.schemas.get(of)?.dependencies[value.getName()]
    }
    return undefined
  }
  if (Node.isCallExpression(value)) {
    const callee = calleeText(value)
    if (callee === 'defineSchema') {
      const first = value.getArguments()[0]
      const literal = first && follow(first)
      return literal &&
        (Node.isStringLiteral(literal) || Node.isNoSubstitutionTemplateLiteral(literal))
        ? literal.getLiteralValue()
        : undefined
    }
    if (callee === 'resolve') {
      const schema = value.getArguments()[0]
      return schema === undefined ? undefined : originOf(schema, schemas, depth + 1)
    }
  }
  return undefined
}

/** Where Studio can't tell the Schema: the Domain's own Core Node of that name, else the only one. */
function onlyHolding(name: string, schemas: RoleSchemas): CoreNodeRef | undefined {
  if (schemas.schemas.get(schemas.origin)?.nodes.has(name)) return { origin: schemas.origin, name }
  const holding = [...schemas.schemas].filter(([, schema]) => schema.nodes.has(name))
  return holding.length === 1 ? { origin: holding[0]![0], name } : undefined
}

/** The name an identifier is imported under from a package, not a module of the Domain's own. */
function packageImport(identifier: Node): string | undefined {
  const local = identifier.getText()
  for (const declaration of identifier.getSourceFile().getImportDeclarations()) {
    const specifier = declaration.getModuleSpecifierValue()
    if (specifier.startsWith('.') || specifier.startsWith('#')) continue
    for (const named of declaration.getNamedImports())
      if ((named.getAliasNode()?.getText() ?? named.getName()) === local) return named.getName()
  }
  return undefined
}

/** `defineDomain`, `requirements`, `resolve`: the name a call's callee ends with. */
function calleeText(call: CallExpression): string | undefined {
  const callee = unwrapExpression(call.getExpression())
  if (Node.isIdentifier(callee)) return callee.getText()
  if (Node.isPropertyAccessExpression(callee)) return callee.getName()
  return undefined
}

function excerpt(node: Node): string {
  const text = node.getText().replace(/\s+/g, ' ')
  return text.length > 48 ? `${text.slice(0, 47)}…` : text
}

/** The Schemas a Role is named through, read from the canonical root and closure. */
export function roleSchemasOf(
  origin: string,
  root: unknown,
  closure: readonly unknown[],
): RoleSchemas {
  const schemas = new Map<
    string,
    { dependencies: Record<string, string>; nodes: ReadonlySet<string> }
  >()
  for (const schema of [root, ...closure]) {
    if (!isRecord(schema) || typeof schema.origin !== 'string') continue
    const dependencies: Record<string, string> = {}
    if (isRecord(schema.dependencies))
      for (const [alias, dependency] of Object.entries(schema.dependencies))
        if (isRecord(dependency) && typeof dependency.origin === 'string')
          dependencies[alias] = dependency.origin
    const core = isRecord(schema.core) ? schema.core : undefined
    const nodes = new Set(isRecord(core?.nodes) ? Object.keys(core.nodes) : [])
    schemas.set(schema.origin, { dependencies, nodes })
  }
  return { origin, schemas }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
