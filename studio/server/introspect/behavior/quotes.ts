/**
 * The source text at the places the behavior facts name. The facts carry codes, names and
 * locations, never source text; a Domain read from its Project has its sources at hand, so Build
 * mode shows what is written there: the binding that exports a declaration and its doc, a field's
 * declared type and doc, a precondition's parts and the conditions it is stated under.
 *
 * Each quote looks up one place, by its file and line and what the facts say stands there. It
 * follows no value and decides nothing: what the code does is the facts'. A place it cannot find
 * quotes nothing, and the facts read without that text.
 */
import { join } from 'node:path'
import {
  Node,
  SyntaxKind,
  VariableDeclarationKind,
  type CallExpression,
  type Project,
  type PropertySignature,
  type SourceFile,
  type TypeNode,
} from 'ts-morph'

import type { Condition, Location, PreconditionKind } from '../../../../src/lib/behavior'
import type { FlowPlace as Span } from '../../../shared/contracts/schema'

import {
  bindingName,
  declarationOf,
  isCallable,
  leadingDoc,
  newProject,
  nodeKey,
  objectPropertyValue,
  propertyKey,
  quotedSource,
  resolveObjectLiteral,
  tryAddFile,
  unwrapExpression,
} from '../syntax'

export interface Quotes {
  /** the binding that exports the declaration called at `at`, and the doc above it */
  declaration(at: Location): { name?: string; doc?: string }
  /** the type a field of a definition's input declares, on one line, and its doc */
  field(at: Location, name: string): { type?: string; doc?: string }
  /**
   * the parts of the precondition stated at `at` (by the SDK's names, `terms`) and the conditions
   * it is stated under (`under`), each as the source writes it, in the order given, and the value
   * it names its failure with (`failure`), quoted
   */
  precondition(
    at: Location,
    kind: PreconditionKind,
    terms: readonly string[],
    under: readonly Condition[],
  ): { terms: Array<string | undefined>; under: Array<string | undefined>; failure?: string }
  /**
   * what is written over `at`: `code`, its lines as written, dedented, the first ones when long;
   * `text`, the stretch itself on one line, shortened
   */
  span(at: Span): { code?: string; text?: string }
}

/** Quotes of the sources under `domainRoot`, each file parsed once, when first quoted. */
export function sourceQuotes(domainRoot: string, project: Project = newProject()): Quotes {
  const files = new Map<string, SourceFile | null>()
  const lines = new Map<string, Map<number, Node[]>>()
  const sourceOf = (file: string) => {
    if (!files.has(file)) files.set(file, tryAddFile(project, join(domainRoot, file)) ?? null)
    return files.get(file) ?? undefined
  }
  /** The nodes of `kind` starting on `at`'s line, outermost first. */
  const startingAt = <K extends SyntaxKind>(at: Location, kind: K) => {
    const source = sourceOf(at.file)
    if (!source) return []
    const key = `${at.file}\0${kind}`
    let byLine = lines.get(key)
    if (!byLine) {
      byLine = new Map()
      for (const node of source.getDescendantsOfKind(kind)) {
        const line = node.getStartLineNumber()
        byLine.set(line, [...(byLine.get(line) ?? []), node])
      }
      lines.set(key, byLine)
    }
    return (byLine.get(at.line) ?? []) as ReturnType<Node['getDescendantsOfKind']> as Array<
      ReturnType<typeof source.getDescendantsOfKind<K>>[number]
    >
  }

  return {
    declaration(at) {
      const calls = startingAt(at, SyntaxKind.CallExpression)
      const call = calls.find((candidate) => bindingName(candidate) !== undefined) ?? calls[0]
      if (!call) return {}
      const name = bindingName(call)
      const statement = call.getFirstAncestorByKind(SyntaxKind.VariableStatement)
      const doc = statement ? leadingDoc(statement) : undefined
      return { ...(name ? { name } : {}), ...(doc ? { doc } : {}) }
    },

    field(at, name) {
      const property = startingAt(at, SyntaxKind.PropertySignature).find(
        (candidate) => candidate.getName() === name,
      )
      const parameter = startingAt(at, SyntaxKind.Parameter).find(
        (candidate) => candidate.getName() === name,
      )
      const mapped = startingAt(at, SyntaxKind.MappedType)[0]
      const declared = property ?? parameter ?? mapped
      if (!declared) return {}
      const types = property ? declaredAgain(property) : [declared.getTypeNode()]
      const type = [...new Set(types.flatMap((each) => (each ? [typeText(each)] : [])))]
      const doc = leadingDoc(declared)
      return { ...(type.length > 0 ? { type: type.join(' | ') } : {}), ...(doc ? { doc } : {}) }
    },

    precondition(at, kind, terms, under) {
      const calls = startingAt(at, SyntaxKind.CallExpression)
      const call = calls.find((candidate) => expectsKind(candidate) === kind) ?? calls[0]
      if (!call) return { terms: terms.map(() => undefined), under: under.map(() => undefined) }
      const written = writtenParts(kind, call)
      const around = conditionsAround(call)
      const used = new Set<number>()
      const options = PRECONDITION_PARTS[kind]?.options
      const given = options === undefined ? undefined : call.getArguments()[options]
      const failure = given && (writtenObject(given)?.get('name') ?? given)
      return {
        ...(failure ? { failure: quotedSource(failure) } : {}),
        terms: terms.map((term) => {
          const node = written.get(term)
          return node && termText(node)
        }),
        under: under.map((condition) => {
          const index = around.findIndex(
            (candidate, at) =>
              !used.has(at) &&
              candidate.kind === condition.kind &&
              candidate.line === condition.line,
          )
          if (index < 0) return undefined
          used.add(index)
          return around[index]!.source
        }),
      }
    },

    span(at) {
      const source = sourceOf(at.file)
      if (!source) return {}
      const text = source.getFullText()
      const starts = source.compilerNode.getLineStarts()
      const position = (line: number, column: number) => {
        const start = starts[line - 1]
        if (start === undefined || column < 1) return undefined
        return Math.min(start + column - 1, starts[line] ?? text.length)
      }
      const start = position(at.line, at.column)
      const end = position(at.endLine, at.endColumn)
      if (start === undefined || end === undefined || end < start) return {}
      const lines = text.slice(starts[at.line - 1], starts[at.endLine] ?? text.length)
      return { code: codeText(lines), text: oneLine(text.slice(start, end)) }
    },
  }
}

/** Whether a type node only joins object types: a union, an intersection, parentheses. */
const joins = (node: Node | undefined) =>
  Node.isUnionTypeNode(node) ||
  Node.isIntersectionTypeNode(node) ||
  Node.isParenthesizedTypeNode(node)

/**
 * The types a field is declared with in the object type that declares it: one, unless a union or
 * an intersection of object types written with it declares it again (`{ event: 'a' } | { event:
 * 'b' }`). The facts locate its first declaration.
 */
function declaredAgain(property: PropertySignature): Array<TypeNode | undefined> {
  let whole: Node | undefined = property.getParent()
  while (joins(whole?.getParent())) whole = whole!.getParent()
  if (!whole || whole === property.getParent()) return [property.getTypeNode()]
  const objects = whole.getDescendantsOfKind(SyntaxKind.TypeLiteral).filter((object) => {
    for (let at = object.getParent(); at !== whole; at = at?.getParent())
      if (!joins(at)) return false
    return true
  })
  return objects.flatMap((object) =>
    object
      .getProperties()
      .filter((other) => other.getName() === property.getName())
      .map((other) => other.getTypeNode()),
  )
}

/** The kind a `….expect.<kind>(…)` call states, as the SDK names it. */
function expectsKind(call: CallExpression): string | undefined {
  const callee = unwrapExpression(call.getExpression())
  if (!Node.isPropertyAccessExpression(callee)) return undefined
  const owner = unwrapExpression(callee.getExpression())
  const expect = Node.isPropertyAccessExpression(owner)
    ? owner.getName()
    : Node.isIdentifier(owner)
      ? owner.getText()
      : undefined
  return expect === 'expect' ? callee.getName() : undefined
}

/** Where each part of a precondition stands in its `expect` call, as the SDK takes them. */
const PRECONDITION_PARTS: Readonly<
  Record<
    PreconditionKind,
    {
      readonly input?: readonly string[]
      readonly props?: true
      readonly args?: readonly string[]
      /** the argument that holds `name` */
      readonly options?: number
    }
  >
> = {
  node: { input: ['node'], props: true, options: 1 },
  edge: { input: ['source', 'target', 'slug'], props: true, options: 1 },
  none: { args: ['range'], options: 1 },
  exists: { args: ['range'], options: 1 },
  count: { args: ['range', 'bounds'], options: 2 },
  unchanged: { args: ['range', 'ids'], options: 2 },
  query: { input: ['query', 'equals'] },
}

/** Each part an `expect` call writes, by the SDK's name for it. */
function writtenParts(kind: PreconditionKind, call: CallExpression): Map<string, Node> {
  const parts = PRECONDITION_PARTS[kind] ?? {}
  const args = call.getArguments()
  const found = new Map<string, Node>()
  parts.args?.forEach((term, index) => {
    if (args[index]) found.set(term, args[index]!)
  })
  const input = parts.input && args[0] && writtenObject(args[0])
  if (!input) return found
  for (const term of parts.input!) {
    const value = input.get(term)
    if (value) found.set(term, value)
  }
  const props = parts.props && input.get('props')
  if (!props) return found
  found.set('props', props)
  const conditions = writtenObject(props)
  for (const term of ['equals', 'absent']) {
    const value = conditions?.get(term)
    if (value) found.set(term, value)
  }
  return found
}

/** The properties an object literal holds, through the spreads it writes out. */
function writtenObject(node: Node, seen = new Set<string>()): Map<string, Node> | undefined {
  const object = resolveObjectLiteral(node)
  if (!object || seen.has(nodeKey(object))) return undefined
  seen.add(nodeKey(object))
  const properties = new Map<string, Node>()
  for (const property of object.getProperties()) {
    if (Node.isSpreadAssignment(property)) {
      for (const [key, value] of writtenObject(property.getExpression(), seen) ?? [])
        properties.set(key, value)
      continue
    }
    const key = propertyKey(property)
    const value = objectPropertyValue(property)
    if (key !== undefined && value) properties.set(key, value)
  }
  return properties
}

/**
 * A node's source on one line: its comments left out, and a formatter's line breaks, trailing
 * commas and indentation folded.
 */
function folded(node: Node): string {
  const start = node.getStart()
  const text = node.getText()
  const comments = new Map<number, number>()
  for (const child of node.getDescendants()) {
    for (const range of [...child.getLeadingCommentRanges(), ...child.getTrailingCommentRanges()])
      if (range.getPos() >= start && range.getEnd() <= node.getEnd())
        comments.set(range.getPos(), range.getEnd())
  }
  let code = ''
  let at = start
  for (const [pos, end] of [...comments].sort(([left], [right]) => left - right)) {
    if (pos < at) continue
    code += text.slice(at - start, pos - start)
    at = end
  }
  code += text.slice(at - start)
  return code
    .replace(/,\s*\n\s*([)\]])/g, '$1')
    .replace(/,\s*\n\s*\}/g, ' }')
    .replace(/([([])\s*\n\s*/g, '$1')
    .replace(/\s*\n\s*([)\]]|\.(?!\.))/g, '$1')
    .replace(/\s*\n\s*/g, ' ')
    .trim()
}

/** What a part stands for: the initialiser of a `const` this file names by it, or the part. */
function standsFor(node: Node, seen = new Set<string>()): Node {
  const value = unwrapExpression(node)
  const declaration = Node.isIdentifier(value) ? declarationOf(value) : undefined
  const list = declaration?.getParent()
  const initializer =
    declaration &&
    Node.isVariableDeclaration(declaration) &&
    Node.isIdentifier(declaration.getNameNode()) &&
    declaration.getSourceFile() === node.getSourceFile() &&
    list &&
    Node.isVariableDeclarationList(list) &&
    list.getDeclarationKind() === VariableDeclarationKind.Const
      ? declaration.getInitializer()
      : undefined
  if (!initializer || isCallable(unwrapExpression(initializer)) || seen.has(nodeKey(initializer)))
    return node
  seen.add(nodeKey(initializer))
  return standsFor(initializer, seen)
}

/** A part as the source writes it, on one line. */
function termText(node: Node): string {
  return folded(standsFor(node))
}

/** The array methods that call their callback once per item. */
const ITERATES = new Set([
  'forEach',
  'map',
  'flatMap',
  'filter',
  'some',
  'every',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'reduce',
  'reduceRight',
])

/** Whether a statement leaves its block on every path without throwing. */
function leaves(statement: Node | undefined): boolean {
  if (!statement) return false
  if (
    Node.isReturnStatement(statement) ||
    Node.isContinueStatement(statement) ||
    Node.isBreakStatement(statement)
  )
    return true
  return Node.isBlock(statement) && leaves(statement.getStatements().at(-1))
}

/** A condition or loop as the source writes it, where it is written. */
interface Written {
  kind: Condition['kind']
  source: string
  line: number
}

/**
 * The conditions and loops written around `node` in the function it is written in, outermost
 * first, each with its source: the branches it is in, the guards before it, the loops, and the
 * array callbacks that run once per item. The facts say which of them it is stated under; this
 * gives each its words.
 */
function conditionsAround(node: Node): Written[] {
  const under: Written[] = []
  const condition = (kind: Written['kind'], source: Node, text = folded(source)): Written => ({
    kind,
    source: text,
    line: source.getStartLineNumber(),
  })
  let child: Node = node
  let parent = node.getParent()
  while (parent) {
    if (isCallable(parent)) {
      const call = parent.getParent()
      const callee = call && Node.isCallExpression(call) && unwrapExpression(call.getExpression())
      if (
        !call ||
        !callee ||
        !Node.isPropertyAccessExpression(callee) ||
        !ITERATES.has(callee.getName()) ||
        !call.getArguments().some((argument) => unwrapExpression(argument) === parent)
      )
        break
      under.unshift(condition('each', callee.getExpression()))
      child = call
      parent = call.getParent()
      continue
    }
    const here: Written[] = []
    if (Node.isIfStatement(parent)) {
      if (child === parent.getThenStatement()) here.push(condition('when', parent.getExpression()))
      else if (child === parent.getElseStatement())
        here.push(condition('unless', parent.getExpression()))
    } else if (Node.isConditionalExpression(parent)) {
      if (child === parent.getWhenTrue()) here.push(condition('when', parent.getCondition()))
      else if (child === parent.getWhenFalse())
        here.push(condition('unless', parent.getCondition()))
    } else if (Node.isBinaryExpression(parent) && child === parent.getRight()) {
      const operator = parent.getOperatorToken().getKind()
      const left = parent.getLeft()
      if (operator === SyntaxKind.AmpersandAmpersandToken) here.push(condition('when', left))
      else if (operator === SyntaxKind.BarBarToken) here.push(condition('unless', left))
      else if (operator === SyntaxKind.QuestionQuestionToken)
        here.push(condition('when', left, `${folded(left)} == null`))
    } else if (Node.isCaseClause(parent) || Node.isDefaultClause(parent)) {
      const choice = parent.getParent()?.getParent()
      if (Node.isSwitchStatement(choice)) {
        const subject = folded(choice.getExpression())
        const cases = (clauses: readonly Node[]) =>
          clauses
            .flatMap((clause) =>
              Node.isCaseClause(clause) ? [`${subject} === ${folded(clause.getExpression())}`] : [],
            )
            .join(' || ')
        if (Node.isCaseClause(parent))
          here.push(condition('when', parent.getExpression(), cases([parent])))
        else {
          const others = cases(choice.getClauses())
          if (others) here.push(condition('unless', choice.getExpression(), others))
        }
      }
    } else if (Node.isCatchClause(parent) && child === parent.getBlock()) {
      const attempt = parent.getParent()
      if (Node.isTryStatement(attempt)) {
        const first = attempt.getTryBlock().getStatements()[0]
        here.push(condition('caught', first ?? attempt, first ? folded(first) : 'try {}'))
      }
    } else if (
      (Node.isForOfStatement(parent) || Node.isForInStatement(parent)) &&
      child === parent.getStatement()
    ) {
      here.push(condition('each', parent.getExpression()))
    } else if (Node.isForStatement(parent) && child === parent.getStatement()) {
      const test = parent.getCondition()
      here.push(test ? condition('each', test) : condition('each', parent, 'for (;;)'))
    } else if (
      (Node.isWhileStatement(parent) || Node.isDoStatement(parent)) &&
      child === parent.getStatement()
    ) {
      here.push(condition('each', parent.getExpression()))
    }
    // a guard before it that leaves the block on one side leaves it stated on the other only
    if (Node.isBlock(parent) || Node.isCaseClause(parent) || Node.isDefaultClause(parent))
      for (const sibling of parent.getStatements()) {
        if (sibling === child) break
        if (!Node.isIfStatement(sibling)) continue
        const otherwise = sibling.getElseStatement()
        if (!otherwise && leaves(sibling.getThenStatement()))
          here.push(condition('unless', sibling.getExpression()))
        else if (otherwise && leaves(otherwise) && !leaves(sibling.getThenStatement()))
          here.push(condition('when', sibling.getExpression()))
      }
    under.unshift(...here)
    child = parent
    parent = parent.getParent()
  }
  return under
}

/** The most lines a quoted stretch of code shows. */
const CODE_LINES = 12

/** Lines of code as written, their shared indent removed, the first `CODE_LINES` when longer. */
function codeText(written: string): string {
  const lines = written
    .replace(/\s+$/, '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
  const indent = Math.min(
    ...lines.filter((line) => line.trim() !== '').map((line) => /^\s*/.exec(line)![0].length),
  )
  const shown = lines.map((line) => line.slice(Number.isFinite(indent) ? indent : 0))
  return shown.length > CODE_LINES
    ? [...shown.slice(0, CODE_LINES - 1), '…'].join('\n')
    : shown.join('\n')
}

/** A stretch of code on one line, shortened past 96 characters. */
function oneLine(written: string): string {
  const text = written.replace(/\s+/g, ' ').trim()
  return text.length > 96 ? `${text.slice(0, 95)}…` : text
}

/**
 * A type on one line, as written: comments left out, an object type's members joined by `;`,
 * and the formatter's line breaks folded.
 */
function typeText(type: Node): string {
  if (Node.isTypeLiteral(type)) {
    const members = type.getMembers().map(typeText)
    return members.length === 0 ? '{}' : `{ ${members.join('; ')} }`
  }
  if (Node.isPropertySignature(type)) {
    const written = type.getTypeNode()
    return `${type.isReadonly() ? 'readonly ' : ''}${type.getName()}${type.hasQuestionToken() ? '?' : ''}${written ? `: ${typeText(written)}` : ''}`
  }
  const start = type.getStart()
  const text = type.getText()
  const spans: Array<{ pos: number; end: number; text: string }> = []
  type.forEachDescendant((child, traversal) => {
    if (Node.isTypeLiteral(child)) {
      spans.push({ pos: child.getStart(), end: child.getEnd(), text: typeText(child) })
      return traversal.skip()
    }
    for (const range of [...child.getLeadingCommentRanges(), ...child.getTrailingCommentRanges()])
      if (range.getPos() >= start && range.getEnd() <= type.getEnd())
        spans.push({ pos: range.getPos(), end: range.getEnd(), text: ' ' })
    return undefined
  })
  let written = ''
  let at = start
  for (const span of spans.sort((left, right) => left.pos - right.pos)) {
    if (span.pos < at) continue
    written += text.slice(at - start, span.pos - start) + span.text
    at = span.end
  }
  written += text.slice(at - start)
  return written
    .replace(/\s+/g, ' ')
    .replace(/([<([]) /g, '$1')
    .replace(/ ([>)\]])/g, '$1')
    .replace(/^\| /, '')
    .trim()
}
