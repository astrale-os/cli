/**
 * What a Domain's release requires of the instance (`defineDomain({ requirements })`): the Roles
 * it binds, by the Core Node each names, with who extends each (`members`) and who may grant it
 * (`granters`); and the scopes the installed Domain holds, on a Class or a callable.
 *
 * In Build they are read from the code, statically, as the rest of the overlay: Build compiles them
 * into the release, and Studio never executes a Domain's code. A Role or a holder is
 * `requirements.domain`, or a Core Node named through a resolved Schema: `K.core.nodes.reader`,
 * `language.resolve(Shell).core.nodes['profile.admin']`, `S.dependencies.shell.core.nodes.admin`.
 * A scope is on a Class (`K.classes.Domain`) or a callable (`S.classes.User.static.methods.provision`,
 * `S.functions.sync`) named alike; the shape before Roles (`functions`, `classes`) reads as scopes.
 * Each is read directly or through a `const`; anything else leaves the requirements `unknown`,
 * never guessed. Elsewhere they are what the release says (`../source/release`).
 */
import { Node, SyntaxKind, type CallExpression, type Project, type SourceFile } from 'ts-morph'

import type {
  CoreNodeRef,
  DomainRequirements,
  ReleaseScope,
  RoleBinding,
  RoleHolder,
} from '../../shared/contracts/release'

import { KERNEL_ORIGIN } from '../../shared/contracts/project'
import { callableKeyOf } from '../source/release'
import {
  propertyKey,
  resolveObjectLiteral,
  tryAddFile,
  unwrapExpression,
  valueOfIdentifier,
} from './syntax'

/** What one Schema declares that a requirement can name, and the Schemas it depends on. */
export interface RequirementSchema {
  /** its dependencies' origins, by the alias it names each under */
  dependencies: Record<string, string>
  nodes: ReadonlySet<string>
  classes: ReadonlySet<string>
  functions: ReadonlySet<string>
}

/** The Schemas a requirement can name: the Domain's own (`origin`) and each one in its closure. */
export interface RequirementSchemas {
  origin: string
  schemas: ReadonlyMap<string, RequirementSchema>
}

const HOPS = 4

const CLASS_OPERATIONS = ['create', 'read', 'traverse', 'update', 'delete']

/**
 * What the Domain at `domainFile` requires; `unknown` when the module cannot be named or read, or
 * a requirement is not written so that Studio can tell what it names.
 */
export function declaredRequirements(
  project: Project,
  domainFile: string | null,
  schemas: RequirementSchemas,
): DomainRequirements {
  if (domainFile === null)
    return unknown('Studio can’t tell which module is the Domain: the Project names it in code.')
  const source = tryAddFile(project, domainFile)
  if (!source) return unknown('Studio can’t read the Domain’s module.')
  const options = domainOptions(source)
  if (!options) return unknown('Studio can’t find the Domain’s defineDomain() in its code.')
  const written = options.getProperty('requirements')
  if (!written) return { status: 'declared', roles: [], scopes: [] }
  const value = valueOf(written)
  const declared = value && requirementsObject(value)
  if (!declared) return unknown('Its requirements are not written as requirements({ … }).')
  const fields = new Map<string, Node>()
  for (const property of declared.getProperties()) {
    const key = propertyKey(property)
    const field = Node.isSpreadAssignment(property) ? undefined : valueOf(property)
    if (key === undefined || field === undefined)
      return unknown(`Studio can’t read ${excerpt(property)} in its requirements.`)
    fields.set(key, field)
  }
  const list = (key: string, what: string): Node[] | string => {
    const field = fields.get(key)
    if (field === undefined) return []
    return arrayOf(field) ?? `Its ${what} are not written as a list Studio can read.`
  }
  const read = <T>(entries: Node[] | string, each: (entry: Node) => T | string): T[] | string => {
    if (typeof entries === 'string') return entries
    const out: T[] = []
    for (const entry of entries) {
      const one = each(entry)
      if (typeof one === 'string') return one
      out.push(one)
    }
    return out
  }
  const roles = read(list('roles', 'Roles'), (entry) => bindingOf(entry, schemas))
  if (typeof roles === 'string') return unknown(roles)
  const scopes = read(list('scopes', 'scopes'), (entry) => scopeOf(entry, schemas))
  if (typeof scopes === 'string') return unknown(scopes)
  // the shape before Roles: the functions it calls and its operations on Classes
  const functions = read(list('functions', 'functions'), (entry) => callScopeOf(entry, schemas))
  if (typeof functions === 'string') return unknown(functions)
  const classes = read(list('classes', 'Classes'), (entry) => scopeOf(entry, schemas, 'class'))
  if (typeof classes === 'string') return unknown(classes)
  return { status: 'declared', roles, scopes: [...scopes, ...functions, ...classes] }
}

const unknown = (reason: string): DomainRequirements => ({ status: 'unknown', reason })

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
  const list = follow(value)
  if (!list || !Node.isArrayLiteralExpression(list)) return undefined
  const elements = list.getElements()
  return elements.some((element) => Node.isSpreadElement(element)) ? undefined : elements
}

/** An entry's fields by key, each followed to its value; or why Studio can't read it. */
function fieldsOf(entry: Node, among: string): Map<string, Node> | string {
  const object = resolveObjectLiteral(entry)
  if (!object) return `Studio can’t read ${excerpt(entry)} among its ${among}.`
  const fields = new Map<string, Node>()
  for (const property of object.getProperties()) {
    const key = propertyKey(property)
    const value = Node.isSpreadAssignment(property) ? undefined : valueOf(property)
    if (key === undefined || value === undefined)
      return `Studio can’t read ${excerpt(property)} among its ${among}.`
    fields.set(key, value)
  }
  return fields
}

function bindingOf(entry: Node, schemas: RequirementSchemas): RoleBinding | string {
  const fields = fieldsOf(entry, 'Roles')
  if (typeof fields === 'string') return fields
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
function holderOf(expression: Node, schemas: RequirementSchemas): RoleHolder | string {
  const value = definition(expression)
  if (
    value &&
    Node.isPropertyAccessExpression(value) &&
    value.getName() === 'domain' &&
    unwrapExpression(value.getExpression()).getText() === 'requirements'
  )
    return { kind: 'domain' }
  const named = value && memberOf(value, ['core', 'nodes'])
  const node = named && located(named, schemas, 'nodes')
  return node
    ? { kind: 'node', ...node }
    : `Studio can’t tell which Core Node ${excerpt(expression)} is.`
}

/** A scope, `{ on, operations }`, or the shape before Roles names a Class's (`{ class, operations }`). */
function scopeOf(
  entry: Node,
  schemas: RequirementSchemas,
  on: 'on' | 'class' = 'on',
): ReleaseScope | string {
  const fields = fieldsOf(entry, 'scopes')
  if (typeof fields === 'string') return fields
  const target = fields.get(on)
  const listed = fields.get('operations')
  const operations = listed && arrayOf(listed)?.map((each) => literalOf(each))
  if (!target || !operations || operations.some((each) => each === undefined))
    return `Studio can’t read ${excerpt(entry)} among its scopes.`
  const named = operations as string[]
  if (on === 'on' && named.length === 1 && named[0] === 'call') {
    const call = callScopeOf(target, schemas)
    if (typeof call !== 'string') return call
  }
  const ref = classOf(target, schemas)
  if (!ref) return `Studio can’t tell what ${excerpt(target)} is.`
  return {
    kind: 'class',
    class: ref,
    operations: CLASS_OPERATIONS.filter((operation) => named.includes(operation)),
  }
}

/** A scope to call a Method or a function, by its resolved definition or its Key. */
function callScopeOf(expression: Node, schemas: RequirementSchemas): ReleaseScope | string {
  const cannot = `Studio can’t tell which callable ${excerpt(expression)} is.`
  const value = definition(expression)
  if (!value) return cannot
  const key = literalOf(value)
  if (key !== undefined && key.includes(':'))
    return { kind: 'call', callable: callableKeyOf(schemas.origin, key) }
  const fn = memberOf(value, ['functions'])
  if (fn) {
    const found = located(fn, schemas, 'functions')
    return found
      ? {
          kind: 'call',
          callable: callableKeyOf(schemas.origin, `${found.origin}:function.${found.name}`),
        }
      : cannot
  }
  // `<Class>.methods.<m>` or `<Class>.static.methods.<m>`
  const method = memberOf(value, ['methods'])
  if (!method?.base) return cannot
  let owner = unwrapExpression(method.base)
  if (Node.isPropertyAccessExpression(owner) && owner.getName() === 'static')
    owner = unwrapExpression(owner.getExpression())
  const ref = classOf(owner, schemas)
  return ref
    ? {
        kind: 'call',
        callable: callableKeyOf(
          schemas.origin,
          `${ref.origin}:class.${ref.name}.method.${method.name}`,
        ),
      }
    : cannot
}

/** The Class an expression names: `<schema>.classes.<Name>`, or a Class ref written out. */
function classOf(expression: Node, schemas: RequirementSchemas): CoreNodeRef | undefined {
  const value = definition(expression)
  if (!value) return undefined
  if (Node.isObjectLiteralExpression(value)) {
    const fields = fieldsOf(value, 'scopes')
    if (typeof fields === 'string') return undefined
    const origin = fields.get('origin')
    const name = fields.get('name')
    const read = { origin: origin && literalOf(origin), name: name && literalOf(name) }
    return read.origin !== undefined && read.name !== undefined
      ? { origin: read.origin, name: read.name }
      : undefined
  }
  const named = memberOf(value, ['classes'])
  return named && located(named, schemas, 'classes')
}

/** What an expression is, followed through `const`s: a definition's `.ref` names the definition. */
function definition(expression: Node): Node | undefined {
  const value = follow(expression)
  if (value && Node.isPropertyAccessExpression(value) && value.getName() === 'ref')
    return follow(value.getExpression())
  return value
}

/**
 * `<base>.<path…>.<name>` or `<base>.<path…>['<name>']`: its base and the name, where the path
 * is the one given (`core.nodes`, `classes`, `functions`, `methods`).
 */
function memberOf(value: Node, path: readonly string[]): { base?: Node; name: string } | undefined {
  let name: string | undefined
  let parent: Node | undefined
  if (Node.isPropertyAccessExpression(value)) {
    name = value.getName()
    parent = value.getExpression()
  } else if (Node.isElementAccessExpression(value)) {
    const argument = value.getArgumentExpression()
    name = argument && literalOf(argument)
    parent = value.getExpression()
  }
  if (name === undefined || parent === undefined) return undefined
  for (const step of [...path].reverse()) {
    const at = unwrapExpression(parent)
    if (!Node.isPropertyAccessExpression(at) || at.getName() !== step) return undefined
    parent = at.getExpression()
  }
  return { base: parent, name }
}

/** The Schema a named member is declared in, by its base; else the only one declaring that name. */
function located(
  named: { base?: Node; name: string },
  schemas: RequirementSchemas,
  kind: 'nodes' | 'classes' | 'functions',
): CoreNodeRef | undefined {
  const origin = named.base === undefined ? undefined : originOf(named.base, schemas, 0)
  if (origin !== undefined) return { origin, name: named.name }
  if (schemas.schemas.get(schemas.origin)?.[kind].has(named.name))
    return { origin: schemas.origin, name: named.name }
  const holding = [...schemas.schemas].filter(([, schema]) => schema[kind].has(named.name))
  return holding.length === 1 ? { origin: holding[0]![0], name: named.name } : undefined
}

/**
 * The origin of a resolved Schema: `K` (the Kernel's), `<resolve>(X)` for the Schema `X` declares,
 * `<schema>.dependencies.<alias>` for the one that alias names; undefined when Studio can't tell.
 */
function originOf(base: Node, schemas: RequirementSchemas, depth: number): string | undefined {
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
    const first = value.getArguments()[0]
    if (callee === 'defineSchema') return first && literalOf(first)
    if (callee === 'resolve') return first && originOf(first, schemas, depth + 1)
  }
  return undefined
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

/** A string written literally, directly or through a `const`. */
function literalOf(node: Node): string | undefined {
  const value = follow(node)
  return value && (Node.isStringLiteral(value) || Node.isNoSubstitutionTemplateLiteral(value))
    ? value.getLiteralValue()
    : undefined
}

function excerpt(node: Node): string {
  const text = node.getText().replace(/\s+/g, ' ')
  return text.length > 48 ? `${text.slice(0, 47)}…` : text
}

/** The Schemas a requirement can name, read from the canonical root and closure. */
export function requirementSchemasOf(
  origin: string,
  root: unknown,
  closure: readonly unknown[],
): RequirementSchemas {
  const schemas = new Map<string, RequirementSchema>()
  for (const schema of [root, ...closure]) {
    if (!isRecord(schema) || typeof schema.origin !== 'string') continue
    const dependencies: Record<string, string> = {}
    if (isRecord(schema.dependencies))
      for (const [alias, dependency] of Object.entries(schema.dependencies))
        if (isRecord(dependency) && typeof dependency.origin === 'string')
          dependencies[alias] = dependency.origin
    const core = isRecord(schema.core) ? schema.core : undefined
    const keys = (value: unknown) => new Set(isRecord(value) ? Object.keys(value) : [])
    schemas.set(schema.origin, {
      dependencies,
      nodes: keys(core?.nodes),
      classes: keys(schema.classes),
      functions: keys(schema.functions),
    })
  }
  return { origin, schemas }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
