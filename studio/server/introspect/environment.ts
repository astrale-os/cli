/**
 * The environment a Domain's Runtime declares (`defineRuntime({ environment })`): the secrets and
 * variables a deployment binds for it, by name, never a value.
 *
 * In Build it is read from the code, statically, as the rest of the overlay: the SDK derives its
 * environment data from the executed Runtime, and Studio never executes a Domain's code. Each name
 * is a `secret()` or `variable()` with constant options, in an object literal the Runtime's options
 * name, or spread into it; anything else leaves it `unknown`, never guessed. Elsewhere it is the
 * environment data the Domain's deployment serves (`servedEnvironment`), read by the SDK.
 */

import type { ExtensionSet } from '@astrale-os/sdk/extension'

import { readEnvironment } from '@astrale-os/sdk/environment'
import { join } from 'node:path'
import {
  Node,
  type CallExpression,
  type ObjectLiteralExpression,
  type Project,
  type SourceFile,
  VariableDeclarationKind,
} from 'ts-morph'

import type { DomainEnvironment, EnvironmentNameLink } from '../../shared/contracts/schema'

import {
  declarationOf,
  propertyKey,
  resolveObjectLiteral,
  tryAddFile,
  unwrapExpression,
  valueOfIdentifier,
} from './syntax'

const NOT_FOUND = 'Studio can’t find the Runtime’s defineRuntime() in its code.'

/**
 * The environment the Runtime at `runtime` (from `domainRoot`, as the Project names it) declares;
 * `unknown` when the module cannot be named or read, or the declaration is not written literally.
 */
export function declaredEnvironment(
  project: Project,
  domainRoot: string,
  runtime: string | null,
): DomainEnvironment {
  if (runtime === null)
    return unknown('Studio can’t tell which module is the Runtime: the Project names it in code.')
  const source = tryAddFile(project, join(domainRoot, runtime))
  if (!source) return unknown(`Studio can’t read ${runtime}.`)
  const options = runtimeOptions(source)
  if (!options) return unknown(NOT_FOUND)
  const declared = propertiesOf(options)
  if ('unknown' in declared) return unknown(declared.unknown)
  const environment = declared.properties.get('environment')
  if (environment === undefined) return { status: 'undeclared' }
  const entries = resolveObjectLiteral(environment)
  if (!entries) return unknown('Its environment is not written as an object Studio can read.')
  const listed = propertiesOf(entries)
  if ('unknown' in listed) return unknown(listed.unknown)
  const names: EnvironmentNameLink[] = []
  for (const [name, value] of listed.properties) {
    const entry = nameOf(name, value)
    if (typeof entry === 'string') return unknown(entry)
    names.push(entry)
  }
  return { status: 'declared', names: names.sort((a, b) => compare(a.name, b.name)) }
}

/**
 * The environment data a deployment serves in its extension set; `unknown` when it serves no set,
 * or one this Studio's SDK does not read.
 */
export function servedEnvironment(set: ExtensionSet | undefined): DomainEnvironment {
  if (set === undefined) return unknown('No deployment of it serves a record of it.')
  const reading = readEnvironment(set)
  switch (reading.status) {
    case 'undeclared':
      return { status: 'undeclared' }
    case 'incompatible':
      return unknown(`Its deployment records it in a newer format (${reading.version}).`)
    case 'invalid':
      return unknown('What its deployment records of it is not well formed.')
    case 'declared': {
      const names = Object.entries(reading.environment.names).map(
        ([name, declared]): EnvironmentNameLink => ({
          name,
          kind: declared.kind,
          required: declared.required,
          ...(declared.default === undefined ? {} : { default: declared.default }),
          ...(declared.user.kind === 'provider'
            ? { integration: declared.user.integration.key }
            : {}),
        }),
      )
      return { status: 'declared', names: names.sort((a, b) => compare(a.name, b.name)) }
    }
  }
}

/**
 * The Provider a deployed runtime binds to each Integration, by key: the one its environment data
 * names as the user of a name, which the build read from the runtime it ran. None for an
 * Integration whose Provider declares no name, and none at all in Build, where nothing runs.
 */
export function activeProviders(set: ExtensionSet | undefined): Record<string, string> {
  const reading = set === undefined ? undefined : readEnvironment(set)
  if (reading?.status !== 'declared') return {}
  const active: Record<string, string> = {}
  for (const { user } of Object.values(reading.environment.names))
    if (user.kind === 'provider' && user.provider !== undefined)
      active[user.integration.key] = user.provider.id
  return active
}

/** Why nothing can be known of it, said once. */
export const unknown = (reason: string): DomainEnvironment => ({ status: 'unknown', reason })

/** The options object of the module's default `defineRuntime()(…)`, or `defineRuntime(…)`. */
function runtimeOptions(source: SourceFile): ObjectLiteralExpression | undefined {
  const exported = source.getExportAssignments().find((entry) => !entry.isExportEquals())
  if (!exported) return undefined
  let value: Node | undefined = unwrapExpression(exported.getExpression())
  for (let hop = 0; value && Node.isIdentifier(value) && hop < 4; hop += 1) {
    const next = valueOfIdentifier(value)
    value = next === undefined ? undefined : unwrapExpression(next)
  }
  if (!value || !Node.isCallExpression(value) || !isDefineRuntime(value)) return undefined
  const argument = value.getArguments()[0]
  return argument ? resolveObjectLiteral(argument) : undefined
}

function isDefineRuntime(call: CallExpression): boolean {
  const callee = unwrapExpression(call.getExpression())
  const factory = Node.isCallExpression(callee) ? unwrapExpression(callee.getExpression()) : callee
  return Node.isIdentifier(factory) && factory.getText() === 'defineRuntime'
}

/**
 * An object literal's properties by key, a spread object literal's in its place, the last one
 * written winning as it does when the code runs; what Studio can't tell a key of is `unknown`.
 */
function propertiesOf(
  object: ObjectLiteralExpression,
  seen = new Set<ObjectLiteralExpression>(),
): { properties: Map<string, Node> } | { unknown: string } {
  const properties = new Map<string, Node>()
  if (seen.has(object)) return { unknown: 'Its environment spreads itself.' }
  seen.add(object)
  for (const property of object.getProperties()) {
    if (Node.isSpreadAssignment(property)) {
      const spread = resolveObjectLiteral(property.getExpression())
      if (!spread) return { unknown: `Studio can’t read ${property.getText()}.` }
      const inner = propertiesOf(spread, seen)
      if ('unknown' in inner) return inner
      for (const [key, value] of inner.properties) properties.set(key, value)
      continue
    }
    const key = propertyKey(property)
    if (key === undefined) return { unknown: `Studio can’t read ${property.getText()}.` }
    // a method (`initialize() {…}`) is its own value: no name it declares, no doubt on the others
    const value = Node.isPropertyAssignment(property)
      ? property.getInitializer()
      : Node.isShorthandPropertyAssignment(property)
        ? property.getNameNode()
        : property
    if (value === undefined) return { unknown: `Studio can’t read the value of ${key}.` }
    properties.set(key, value)
  }
  return { properties }
}

/** One declared name: a `secret()` or `variable()` call with constant options; else why not. */
function nameOf(name: string, written: Node): EnvironmentNameLink | string {
  let value: Node | undefined = unwrapExpression(written)
  for (let hop = 0; value && Node.isIdentifier(value) && hop < 4; hop += 1) {
    const next = valueOfIdentifier(value)
    value = next === undefined ? undefined : unwrapExpression(next)
  }
  const cannot = `Studio can’t read how ${name} is declared.`
  if (!value || !Node.isCallExpression(value)) return cannot
  const callee = unwrapExpression(value.getExpression())
  const kind = Node.isIdentifier(callee) ? callee.getText() : undefined
  if (kind !== 'secret' && kind !== 'variable') return cannot
  const argument = value.getArguments()[0]
  const options = argument === undefined ? undefined : resolveObjectLiteral(argument)
  if (argument !== undefined && !options) return cannot
  const read = options ? propertiesOf(options) : { properties: new Map<string, Node>() }
  if ('unknown' in read) return cannot
  const provider = read.properties.get('provider')
  const optional = read.properties.get('optional')
  const fallback = read.properties.get('default')
  const integration = provider === undefined ? undefined : textOf(provider)
  const isOptional = optional === undefined ? false : booleanOf(optional)
  const defaultValue = fallback === undefined ? undefined : textOf(fallback)
  if (integration === null || isOptional === null || defaultValue === null) return cannot
  return {
    name,
    kind,
    required: !isOptional && defaultValue === undefined,
    ...(kind === 'variable' && defaultValue !== undefined ? { default: defaultValue } : {}),
    ...(integration === undefined ? {} : { integration }),
  }
}

/** A constant text, `undefined` for `undefined`, null for anything Studio can't read. */
function textOf(node: Node): string | undefined | null {
  const value = unwrapExpression(node)
  if (Node.isIdentifier(value) && value.getText() === 'undefined') return undefined
  const constant = constantOf(value)
  return typeof constant === 'string' ? constant : null
}

/**
 * The text or number an expression is on every run, read without running it: a literal, a `const`
 * that names one, `String()` of one, a template of them (`String(DEFAULT_TIMEOUT_MS)`); null for
 * anything else.
 */
function constantOf(node: Node, depth = 0): string | number | null {
  if (depth > 8) return null
  const value = unwrapExpression(node)
  if (Node.isStringLiteral(value) || Node.isNoSubstitutionTemplateLiteral(value))
    return value.getLiteralText()
  if (Node.isNumericLiteral(value)) return value.getLiteralValue()
  if (Node.isTemplateExpression(value)) {
    let text = value.getHead().getLiteralText()
    for (const span of value.getTemplateSpans()) {
      const part = constantOf(span.getExpression(), depth + 1)
      if (part === null) return null
      text += String(part) + span.getLiteral().getLiteralText()
    }
    return text
  }
  if (Node.isIdentifier(value)) {
    const initializer = constInitializer(value)
    return initializer === undefined ? null : constantOf(initializer, depth + 1)
  }
  if (Node.isCallExpression(value)) {
    const callee = unwrapExpression(value.getExpression())
    const [argument, ...rest] = value.getArguments()
    if (!isGlobal(callee, 'String') || argument === undefined || rest.length > 0) return null
    const part = constantOf(argument, depth + 1)
    return part === null ? null : String(part)
  }
  return null
}

/** What a `const` binding is initialized with, here or imported; none for any other binding. */
function constInitializer(identifier: Node): Node | undefined {
  const initializer = valueOfIdentifier(identifier)
  const declaration = initializer?.getParent()
  if (!declaration || !Node.isVariableDeclaration(declaration)) return undefined
  if (declaration.getInitializer() !== initializer) return undefined
  const list = declaration.getParent()
  return Node.isVariableDeclarationList(list) &&
    list.getDeclarationKind() === VariableDeclarationKind.Const
    ? initializer
    : undefined
}

/** The global `name`, not a binding of the Domain's own that shadows it. */
function isGlobal(node: Node, name: string): boolean {
  if (!Node.isIdentifier(node) || node.getText() !== name) return false
  const declared = declarationOf(node)
  return declared === undefined || declared.getSourceFile().isDeclarationFile()
}

/** A literal boolean, null for anything Studio can't read. */
function booleanOf(node: Node): boolean | null {
  const value = unwrapExpression(node)
  if (Node.isTrueLiteral(value)) return true
  if (Node.isFalseLiteral(value)) return false
  return null
}

/** Code-point order, as the SDK sorts names. */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
