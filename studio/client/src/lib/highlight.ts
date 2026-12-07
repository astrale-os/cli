/**
 * TypeScript and JavaScript, cut into coloured tokens for reading: comments, strings, numbers,
 * keywords and type names. It reads, it does not parse: a wrong colour costs nothing, so it keeps
 * to what a glance needs. A template string's `${…}` reads as code again.
 */

export type TokenKind = 'comment' | 'string' | 'number' | 'keyword' | 'type' | 'plain'

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

/** One line of code, as tokens; a token spanning lines is cut at each line's end. */
export type CodeLine = readonly Token[]

const KEYWORDS = new Set([
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'declare',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'keyof',
  'let',
  'new',
  'null',
  'of',
  'readonly',
  'return',
  'satisfies',
  'static',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
  'yield',
])

const IDENTIFIER = /[A-Za-z_$][\w$]*/y
const NUMBER = /(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)n?/y

/** `text`, cut into lines of tokens. */
export function highlight(text: string): CodeLine[] {
  const tokens: Token[] = []
  const push = (kind: TokenKind, from: number, to: number) => {
    if (to <= from) return
    const last = tokens.at(-1)
    if (last !== undefined && last.kind === kind)
      tokens[tokens.length - 1] = { kind, text: last.text + text.slice(from, to) }
    else tokens.push({ kind, text: text.slice(from, to) })
  }
  /** for each template string open around the code read, how many braces are open inside it */
  const templates: number[] = []
  let at = 0

  /** a template string's literal part, from its opening `` ` `` or `}` to its end or its next `${` */
  const template = (from: number) => {
    let end = from + 1
    while (end < text.length) {
      const char = text[end]
      if (char === '\\') end += 2
      else if (char === '`') {
        push('string', from, end + 1)
        return end + 1
      } else if (char === '$' && text[end + 1] === '{') {
        push('string', from, end + 2)
        templates.push(0)
        return end + 2
      } else end += 1
    }
    push('string', from, text.length)
    return text.length
  }

  while (at < text.length) {
    const char = text[at]!
    const next = text[at + 1]
    if (char === '/' && next === '/') {
      const end = text.indexOf('\n', at)
      const to = end === -1 ? text.length : end
      push('comment', at, to)
      at = to
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', at + 2)
      const to = end === -1 ? text.length : end + 2
      push('comment', at, to)
      at = to
    } else if (char === "'" || char === '"') {
      let end = at + 1
      while (end < text.length && text[end] !== char && text[end] !== '\n')
        end += text[end] === '\\' ? 2 : 1
      const to = Math.min(text.length, text[end] === char ? end + 1 : end)
      push('string', at, to)
      at = to
    } else if (char === '`') {
      at = template(at)
    } else if (char === '{' && templates.length > 0) {
      templates[templates.length - 1]! += 1
      push('plain', at, at + 1)
      at += 1
    } else if (char === '}' && templates.length > 0) {
      if (templates.at(-1) === 0) {
        templates.pop()
        at = template(at)
      } else {
        templates[templates.length - 1]! -= 1
        push('plain', at, at + 1)
        at += 1
      }
    } else if (/[A-Za-z_$]/.test(char)) {
      IDENTIFIER.lastIndex = at
      const word = IDENTIFIER.exec(text)![0]
      const kind = KEYWORDS.has(word) ? 'keyword' : /^[A-Z]/.test(word) ? 'type' : 'plain'
      push(kind, at, at + word.length)
      at += word.length
    } else if (/\d/.test(char) && !/[\w$]/.test(text[at - 1] ?? '')) {
      NUMBER.lastIndex = at
      const number = NUMBER.exec(text)![0]
      push('number', at, at + number.length)
      at += number.length
    } else {
      push('plain', at, at + 1)
      at += 1
    }
  }
  return linesOf(tokens)
}

function linesOf(tokens: readonly Token[]): CodeLine[] {
  const lines: Token[][] = [[]]
  for (const token of tokens) {
    const parts = token.text.split('\n')
    parts.forEach((part, index) => {
      if (index > 0) lines.push([])
      if (part !== '') lines.at(-1)!.push({ kind: token.kind, text: part })
    })
  }
  return lines
}
