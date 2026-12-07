/**
 * What the code modal marks on a file: each call the behavior data places there (a read, a write,
 * an Integration or a Kernel call, a declared error) in plain words, with what a click opens and
 * whose rights it acts with. Only what the behavior data places is marked, never a name: a local
 * function called `query` or `error` stays plain. Pure.
 */
import type {
  CallAuthority,
  CallSite,
  CodeSpan,
  HandlerLink,
  StudioSchemaBundle,
} from '@shared/contracts/schema'

import type { Token } from '@/lib/highlight'

import { definitionTarget } from '../schema/definitions'
import { integrationCall } from '../schema/integrations'
import { definitionName, kernelWords } from './calls'
import { opening } from './words'

export type CodeMarkKind = CallSite['kind']

/** One call, as the modal marks it. */
export interface CodeMark extends CodeSpan {
  readonly kind: CodeMarkKind
  /** what it is, in plain words: read on hover */
  readonly words: string
  /** what a click opens; none for a Kernel operation or an error, which have no page */
  readonly target?: string
  /** a read's, a write's or a Kernel operation's authority */
  readonly as?: CallAuthority
  /** where the code names that authority, when it is in the same file */
  readonly authority?: CodeSpan
}

/**
 * The calls the Domain's handlers make, by the file each is written in, in source order. A helper
 * two handlers share is marked once; if they reach it under different authorities, it is unknown.
 */
export function codeMarksOf(
  bundle: Pick<StudioSchemaBundle, 'overlay'>,
  domain?: string,
): ReadonlyMap<string, readonly CodeMark[]> {
  const { handlerLinks, definitions, integrations } = bundle.overlay
  const declared = new Set(definitions.map((each) => definitionTarget(each)))
  const marks = new Map<string, CodeMark>()
  const wordsOf = (site: CallSite, link: HandlerLink): Pick<CodeMark, 'words' | 'target'> => {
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
        const call = integrationCall(integrations, site.name)
        return { words: `${call.contract} · ${call.provider.name}`, target: call.target }
      }
      case 'kernel':
        return { words: `${opening(kernelWords(site.name))} · Kernel` }
      case 'error':
        return { words: link.errors?.[site.name]?.message ?? `${site.name} · error` }
    }
  }
  for (const link of handlerLinks) {
    for (const site of link.sites ?? []) {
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
        if (known.as === site.as) continue
        const { authority: _, ...rest } = known
        marks.set(key, { ...rest, as: 'unknown' })
        continue
      }
      const { file, line, column, endLine, endColumn, kind, as, authority } = site
      marks.set(key, {
        file,
        line,
        column,
        endLine,
        endColumn,
        kind,
        ...wordsOf(site, link),
        ...(as === undefined ? {} : { as }),
        ...(authority?.file === file ? { authority } : {}),
      })
    }
  }
  const byFile = new Map<string, CodeMark[]>()
  for (const mark of marks.values()) byFile.set(mark.file, [...(byFile.get(mark.file) ?? []), mark])
  for (const each of byFile.values())
    each.sort((left, right) => left.line - right.line || left.column - right.column)
  return byFile
}

/** A part of a line as the modal draws it: code, marked or not, or an authority's glyph. */
export type LinePiece =
  | { readonly kind: 'code'; readonly tokens: readonly Token[]; readonly mark?: CodeMark }
  | { readonly kind: 'authority'; readonly as: CallAuthority; readonly mark: CodeMark }

/**
 * Line `number`'s tokens, cut where the marks on it start and end. Where marks nest (a Kernel
 * call in a query's arguments), the inner one marks its own span. An authority's glyph follows
 * where the code names it, or a call whose authority it leaves out.
 */
export function linePieces(
  tokens: readonly Token[],
  number: number,
  marks: readonly CodeMark[],
): LinePiece[] {
  const length = tokens.reduce((sum, token) => sum + token.text.length, 0)
  // each mark on the line, as the columns it covers there (1-based, end excluded)
  const covering = marks.flatMap((mark) => {
    if (number < mark.line || number > mark.endLine) return []
    const from = number === mark.line ? mark.column : 1
    const to = number === mark.endLine ? mark.endColumn : length + 1
    return to > from ? [{ mark, from, to }] : []
  })
  const glyphs = marks.flatMap((mark) => {
    if (mark.as === undefined) return []
    const at = mark.authority ?? (mark.as === 'unknown' ? mark : undefined)
    return at !== undefined && at.endLine === number
      ? [{ column: Math.min(at.endColumn, length + 1), as: mark.as, mark }]
      : []
  })
  const cuts = [
    ...new Set([
      1,
      length + 1,
      ...covering.flatMap(({ from, to }) => [from, to]),
      ...glyphs.map((glyph) => glyph.column),
    ]),
  ]
    .filter((column) => column >= 1 && column <= length + 1)
    .sort((left, right) => left - right)
  const size = (mark: CodeMark) =>
    (mark.endLine - mark.line) * 100_000 + mark.endColumn - mark.column
  const pieces: LinePiece[] = []
  const placed = new Set<CodeMark>()
  for (let index = 0; index < cuts.length; index++) {
    const column = cuts[index]!
    // a glyph whose span is shared (one `as` for two calls) is drawn once
    for (const glyph of glyphs)
      if (glyph.column === column && !placed.has(glyph.mark)) {
        const twin = pieces.some(
          (piece) =>
            piece.kind === 'authority' &&
            piece.as === glyph.as &&
            sameSpan(piece.mark.authority, glyph.mark.authority),
        )
        placed.add(glyph.mark)
        if (!twin) pieces.push({ kind: 'authority', as: glyph.as, mark: glyph.mark })
      }
    const next = cuts[index + 1]
    if (next === undefined) break
    const inner = covering
      .filter(({ from, to }) => from <= column && to >= next)
      .map(({ mark }) => mark)
      .sort((left, right) => size(left) - size(right))[0]
    const cut = sliceTokens(tokens, column - 1, next - 1)
    const last = pieces.at(-1)
    if (last?.kind === 'code' && last.mark === inner)
      pieces[pieces.length - 1] = { ...last, tokens: [...last.tokens, ...cut] }
    else pieces.push({ kind: 'code', tokens: cut, ...(inner === undefined ? {} : { mark: inner }) })
  }
  return pieces
}

/** Whether two placed spans are the same stretch of code: each call's data carries its own. */
function sameSpan(left: CodeSpan | undefined, right: CodeSpan | undefined): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    left.file === right.file &&
    left.line === right.line &&
    left.column === right.column &&
    left.endLine === right.endLine &&
    left.endColumn === right.endColumn
  )
}

/** Pieces drawn as one: a call's code, with the authority glyph written inside it. */
export interface LineRun {
  readonly mark?: CodeMark
  readonly pieces: readonly LinePiece[]
}

/**
 * A line's pieces as the modal draws them: each call's code as one run, a glyph inside the call
 * it follows, so the call reads, hovers and opens as one.
 */
export function lineRuns(pieces: readonly LinePiece[]): LineRun[] {
  const runs: { mark?: CodeMark; pieces: LinePiece[] }[] = []
  for (const piece of pieces) {
    const last = runs.at(-1)
    const joins =
      last !== undefined &&
      (piece.kind === 'authority' ? last.mark !== undefined : last.mark === piece.mark)
    if (joins) last.pieces.push(piece)
    else
      runs.push({
        ...(piece.kind === 'code' && piece.mark !== undefined ? { mark: piece.mark } : {}),
        pieces: [piece],
      })
  }
  return runs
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

/** The mark whose call starts on line `number`, for its margin icon: the first on the line. */
export function lineMark(number: number, marks: readonly CodeMark[]): CodeMark | undefined {
  return marks.find((mark) => mark.line === number)
}
