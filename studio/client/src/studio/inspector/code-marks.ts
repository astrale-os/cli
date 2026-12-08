/**
 * What the code modal marks on a file: each call the behavior data places there (a read, a write,
 * an Integration or a Kernel call, a declared error, a Provider's or a View's call of a function)
 * by the one word that says it, coloured, with
 * its plain words and whose rights it acts with on hover, and what a click opens. Only what the
 * behavior data places is marked, never a name: a local function called `query` or `error` stays
 * plain. Pure.
 */
import type {
  CallAuthority,
  CallSite,
  CodeSpan,
  HandlerLink,
  StudioSchemaBundle,
} from '@shared/contracts/schema'

import type { Token } from '@/lib/highlight'

import { domainName } from '../project/words'
import { definitionTarget, foreignCallableOf } from '../schema/definitions'
import { integrationCall } from '../schema/integrations'
import { AUTHORITY_WORDS } from './authority'
import { definitionName, kernelWords } from './calls'
import { callableTargetOf } from './target'
import { opening } from './words'

export type CodeMarkKind = CallSite['kind']

/** Where a call's keyword is written: on one line, 1-based, its end excluded. */
export interface CodeKeyword {
  readonly line: number
  readonly column: number
  readonly endColumn: number
}

/** One call, as the modal marks it. */
export interface CodeMark extends CodeSpan {
  readonly kind: CodeMarkKind
  /** what it is, in plain words: read on hover */
  readonly words: string
  /** what a click opens; none for a Kernel operation or an error, which have no page */
  readonly target?: string
  /** a read's, a write's or a Kernel operation's authority */
  readonly as?: CallAuthority
  /** the word the call is written with, once found in the file's text */
  readonly keyword?: CodeKeyword
}

/**
 * The calls the Domain's handlers, its Providers and its Views make, by the file each is written
 * in, in source order. A helper two of them share is marked once; if they reach it under
 * different authorities, it is unknown.
 */
export function codeMarksOf(
  bundle: Pick<StudioSchemaBundle, 'overlay'> & Partial<Pick<StudioSchemaBundle, 'ir'>>,
  domain?: string,
): ReadonlyMap<string, readonly CodeMark[]> {
  const { handlerLinks, definitions, integrations, views } = bundle.overlay
  const declared = new Set(definitions.map((each) => definitionTarget(each)))
  const marks = new Map<string, CodeMark>()
  const wordsOf = (
    site: CallSite,
    errors: HandlerLink['errors'],
  ): Pick<CodeMark, 'words' | 'target'> => {
    switch (site.kind) {
      case 'query':
      case 'mutation': {
        const target = definitionTarget({ kind: site.kind, id: site.name })
        return {
          words: `${definitionName(site.name, domain)} · ${site.kind}`,
          ...(declared.has(target) ? { target } : {}),
        }
      }
      case 'integration': {
        // its Provider, then its contract; its contract, then `provider unknown`, where none is
        const call = integrationCall(integrations, site.name)
        return { words: `${call.title} · ${call.subtitle}`, target: call.target }
      }
      case 'kernel':
        return { words: `${opening(kernelWords(site.name))} · Kernel` }
      case 'error':
        return { words: errors?.[site.name]?.message ?? `${site.name} · error` }
      case 'call':
        return callWords(bundle, site.name)
    }
  }
  const mark = (site: CallSite, errors?: HandlerLink['errors']) => {
    const key = [
      site.file,
      site.line,
      site.column,
      site.endLine,
      site.endColumn,
      site.kind,
      site.name,
    ].join('|')
    const known = marks.get(key)
    if (known !== undefined) {
      if (known.as !== site.as) marks.set(key, { ...known, as: 'unknown' })
      return
    }
    const { file, line, column, endLine, endColumn, kind, as } = site
    marks.set(key, {
      file,
      line,
      column,
      endLine,
      endColumn,
      kind,
      ...wordsOf(site, errors),
      ...(as === undefined ? {} : { as }),
    })
  }
  for (const link of handlerLinks) for (const site of link.sites ?? []) mark(site, link.errors)
  for (const integration of integrations)
    for (const provider of integration.providers ?? [])
      for (const site of provider.sites ?? []) mark(site)
  for (const view of views ?? []) for (const site of view.sites) mark(site)
  const byFile = new Map<string, CodeMark[]>()
  for (const mark of marks.values()) byFile.set(mark.file, [...(byFile.get(mark.file) ?? []), mark])
  for (const each of byFile.values())
    each.sort((left, right) => left.line - right.line || left.column - right.column)
  return byFile
}

/**
 * A call of a function, as a mark says it: its name, and the Domain declaring it when another one
 * does; what opens it, where a Schema read declares it.
 */
function callWords(
  bundle: Partial<Pick<StudioSchemaBundle, 'ir'>>,
  key: string,
): Pick<CodeMark, 'words' | 'target'> {
  const foreign = foreignCallableOf(key)
  if (foreign !== undefined)
    return {
      words: `${foreign.ref.name}.${foreign.method} · ${domainName(foreign.ref.origin)} Domain`,
      target: callableTargetOf(key),
    }
  const dot = key.lastIndexOf('.')
  const own =
    dot < 0
      ? bundle.ir?.functions[key]
      : bundle.ir?.classes[key.slice(0, dot)]?.methods[key.slice(dot + 1)]
  return { words: key, ...(own === undefined ? {} : { target: callableTargetOf(key) }) }
}

/** What a mark says on hover: its words, and on a line of their own whose rights it acts with. */
export function hoverOf(mark: CodeMark): string {
  return mark.as === undefined ? mark.words : `${mark.words}\n${AUTHORITY_WORDS[mark.as]}`
}

/** The context's own word for each kind of call. */
const KEYWORDS: Readonly<Record<CodeMarkKind, string>> = {
  query: 'query',
  mutation: 'mutate',
  error: 'error',
  integration: 'integrations',
  kernel: 'kernel',
  call: 'invoke',
}

/**
 * Each mark with the word its call is written with, found in the file's `lines`: in the name the
 * call is made by (`query(…)`, `context.mutate(…)`, `integrations.ledger.record(…)`,
 * `kernel.self.get(…)`, a Provider's `execution.invoke(…)`), the context's own word for its kind; where the code does not write it
 * there (a destructured operation, a renamed helper), the name called. A call made by no plain
 * name (`(pick ? a : b)(…)`) has no keyword, and keeps its margin icon alone.
 */
export function withKeywords(lines: readonly string[], marks: readonly CodeMark[]): CodeMark[] {
  return marks.map((mark) => {
    const names = calleeOf(lines, mark.line, mark.column)
    const name = names?.find((each) => each.text === KEYWORDS[mark.kind]) ?? names?.at(-1)
    if (name === undefined) return mark
    const keyword = {
      line: name.line,
      column: name.column,
      endColumn: name.column + name.text.length,
    }
    return { ...mark, keyword }
  })
}

const NAME = /[A-Za-z_$][\w$]*/y

/**
 * The names a call at `line`:`column` is made by, read up to its arguments: `context`, `mutate`
 * for `context.mutate(…)`. Undefined where the callee is not a chain of names.
 */
function calleeOf(
  lines: readonly string[],
  line: number,
  column: number,
): { text: string; line: number; column: number }[] | undefined {
  const names: { text: string; line: number; column: number }[] = []
  let row = line - 1
  let at = column - 1
  const char = (ahead = 0) => lines[row]?.[at + ahead]
  // a place inside a name is not where a call starts: the file changed since it was read
  if (/[\w$]/.test(char(-1) ?? '')) return undefined
  /** past spaces and line breaks; false at the file's end */
  const skip = () => {
    while (row < lines.length) {
      const text = lines[row]!
      while (at < text.length && /\s/.test(text[at]!)) at++
      if (at < text.length) return true
      row++
      at = 0
    }
    return false
  }
  for (;;) {
    NAME.lastIndex = at
    const name = NAME.exec(lines[row] ?? '')
    if (name === null) return undefined
    names.push({ text: name[0], line: row + 1, column: at + 1 })
    at += name[0].length
    if (!skip()) return undefined
    // a non-null assertion: `context.integrations!.ledger`
    if (char() === '!' && char(1) !== '=') {
      at++
      if (!skip()) return undefined
    }
    if (char() === '?' && char(1) === '.') {
      at += 2
      if (!skip()) return undefined
      if (char() === '(') return names
      continue
    }
    if (char() === '.') {
      at++
      if (!skip()) return undefined
      continue
    }
    // its arguments, or its type arguments
    return char() === '(' || char() === '<' ? names : undefined
  }
}

/** A part of a line as the modal draws it: code, a call's keyword or not. */
interface LinePiece {
  readonly tokens: readonly Token[]
  readonly mark?: CodeMark
}

/**
 * Line `number`'s tokens, cut around the keywords written on it. Two calls one word makes (a
 * helper placed twice) wear the first one's.
 */
export function linePieces(
  tokens: readonly Token[],
  number: number,
  marks: readonly CodeMark[],
): LinePiece[] {
  const length = tokens.reduce((sum, token) => sum + token.text.length, 0)
  const words = marks
    .filter(({ keyword }) => keyword?.line === number && keyword.endColumn <= length + 1)
    .sort((left, right) => left.keyword!.column - right.keyword!.column)
  const pieces: LinePiece[] = []
  let at = 1
  for (const mark of words) {
    const { column, endColumn } = mark.keyword!
    if (column < at) continue
    if (column > at) pieces.push({ tokens: sliceTokens(tokens, at - 1, column - 1) })
    pieces.push({ tokens: sliceTokens(tokens, column - 1, endColumn - 1), mark })
    at = endColumn
  }
  if (at <= length) pieces.push({ tokens: sliceTokens(tokens, at - 1, length) })
  return pieces
}

/** The tokens between two offsets of their line, cut where needed. */
function sliceTokens(tokens: readonly Token[], from: number, to: number): Token[] {
  const cut: Token[] = []
  let at = 0
  for (const token of tokens) {
    const start = at
    at += token.text.length
    if (at <= from || start >= to) continue
    const text = token.text.slice(
      Math.max(0, from - start),
      Math.min(token.text.length, to - start),
    )
    if (text.length > 0) cut.push({ kind: token.kind, text })
  }
  return cut
}

/**
 * The mark whose call is said on line `number`, for its margin icon: the first whose keyword is
 * written there, or whose call starts there when it has none.
 */
export function lineMark(number: number, marks: readonly CodeMark[]): CodeMark | undefined {
  return marks.find((mark) => (mark.keyword?.line ?? mark.line) === number)
}
