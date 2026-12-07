import type { CallSite, HandlerLink, SchemaOverlay } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import type { Token } from '@/lib/highlight'

import { type CodeMark, codeMarksOf, lineMark, linePieces, lineRuns } from './code-marks'

const FILE = 'src/actions/invoice.ts'

const site = (
  kind: CallSite['kind'],
  name: string,
  [line, column, endLine, endColumn]: [number, number, number, number],
  more: Partial<CallSite> = {},
): CallSite => ({ file: FILE, line, column, endLine, endColumn, kind, name, ...more })

const link = (method: string, sites: CallSite[], more: Partial<HandlerLink> = {}): HandlerLink => ({
  owner: 'invoice.Invoice',
  ownerKind: 'class',
  kind: 'action',
  method,
  static: false,
  implemented: true,
  sites,
  ...more,
})

const overlay = (handlerLinks: HandlerLink[]): { overlay: SchemaOverlay } => ({
  overlay: {
    handlerLinks,
    definitions: [
      {
        kind: 'mutation',
        id: 'invoice.settle',
        file: 'src/mutations/invoice.ts',
        line: 3,
        classes: [],
      },
    ],
    integrations: [
      {
        key: 'ledger',
        operations: [],
        provider: { id: 'stripe', name: 'Stripe' },
      },
    ],
    sourceSpans: {},
  },
})

describe('what the code modal marks', () => {
  test('each placed call, in words, with what a click opens', () => {
    const marks = codeMarksOf(
      overlay([
        link(
          'settle',
          [
            site('integration', 'ledger.record', [4, 11, 4, 52]),
            site('mutation', 'invoice.settle', [5, 11, 5, 70], { as: 'caller' }),
            site('query', 'invoice.unknown', [6, 11, 6, 40], { as: 'executor' }),
            site('kernel', 'content.download', [7, 11, 7, 50], { as: 'executor' }),
            site('error', 'ALREADY_PAID', [8, 13, 8, 42]),
            site('error', 'LOST', [9, 13, 9, 34]),
          ],
          { errors: { ALREADY_PAID: { message: 'This invoice is already paid' }, LOST: {} } },
        ),
      ]),
      'invoice',
    ).get(FILE)!
    expect(marks.map(({ kind, words, target, as }) => ({ kind, words, target, as }))).toEqual([
      {
        kind: 'integration',
        words: 'Ledger · Stripe',
        target: 'integration.ledger',
        as: undefined,
      },
      {
        kind: 'mutation',
        words: 'settle · mutation',
        target: 'mutation.invoice.settle',
        as: 'caller',
      },
      // a Query the overlay does not declare is named, and opens nothing
      { kind: 'query', words: 'unknown · query', target: undefined, as: 'executor' },
      { kind: 'kernel', words: 'Downloads a file · Kernel', target: undefined, as: 'executor' },
      { kind: 'error', words: 'This invoice is already paid', target: undefined, as: undefined },
      { kind: 'error', words: 'LOST · error', target: undefined, as: undefined },
    ])
  })

  test('a helper two handlers reach under different authorities is marked once, unknown', () => {
    const at: [number, number, number, number] = [3, 3, 3, 40]
    const authority = { file: FILE, line: 3, column: 30, endLine: 3, endColumn: 39 }
    const marks = codeMarksOf(
      overlay([
        link('settle', [site('mutation', 'invoice.settle', at, { as: 'caller', authority })]),
        link('repay', [site('mutation', 'invoice.settle', at, { as: 'caller', authority })]),
        link('force', [site('mutation', 'invoice.settle', at, { as: 'executor', authority })]),
      ]),
    ).get(FILE)!
    expect(marks).toHaveLength(1)
    expect(marks[0]!.as).toBe('unknown')
    expect(marks[0]!.authority).toBeUndefined()
  })

  test('behavior data that places no call marks nothing', () => {
    expect(codeMarksOf(overlay([link('settle', [], { sites: undefined })])).size).toBe(0)
  })
})

const tokens = (...parts: [Token['kind'], string][]): Token[] =>
  parts.map(([kind, text]) => ({ kind, text }))

const mark = (
  kind: CodeMark['kind'],
  [line, column, endLine, endColumn]: [number, number, number, number],
  more: Partial<CodeMark> = {},
): CodeMark => ({ file: FILE, line, column, endLine, endColumn, kind, words: kind, ...more })

const text = (pieces: ReturnType<typeof linePieces>) =>
  pieces.map((piece) =>
    piece.kind === 'authority'
      ? `[${piece.as}]`
      : `${piece.mark === undefined ? '' : `<${piece.mark.kind}>`}${piece.tokens.map((each) => each.text).join('')}`,
  )

describe('a line as the modal draws it', () => {
  //            1234567890123456789012345678901234567890
  const line = 'await context.mutate(settle, input, { as: "caller" })'
  const code = tokens(
    ['keyword', 'await '],
    ['plain', 'context.mutate(settle, input, '],
    ['plain', '{ as: "caller" })'],
  )

  test('cuts the tokens where a mark starts and ends, keeping their kinds', () => {
    const write = mark('mutation', [1, 7, 1, line.length + 1])
    const pieces = linePieces(code, 1, [write])
    expect(text(pieces)).toEqual(['await ', `<mutation>${line.slice(6)}`])
    const marked = pieces[1]!
    expect(marked.kind === 'code' && marked.tokens.map((each) => each.kind)).toEqual([
      'plain',
      'plain',
    ])
  })

  test('the authority glyph follows where the code names it', () => {
    const start = line.indexOf('as:') + 1
    const write = mark('mutation', [1, 7, 1, line.length + 1], {
      as: 'caller',
      authority: {
        file: FILE,
        line: 1,
        column: start,
        endLine: 1,
        endColumn: start + 'as: "caller"'.length,
      },
    })
    expect(text(linePieces(code, 1, [write]))).toEqual([
      'await ',
      '<mutation>context.mutate(settle, input, { as: "caller"',
      '[caller]',
      '<mutation> })',
    ])
  })

  test('one `as` several calls share wears one glyph', () => {
    const start = line.indexOf('as:') + 1
    // each call's data carries the span it shares as a value of its own
    const shared = () => ({ file: FILE, line: 1, column: start, endLine: 1, endColumn: start + 12 })
    const calls = [3, 4, 5].map((at) =>
      mark('mutation', [at, 3, at, 30], { as: 'caller', authority: shared() }),
    )
    expect(text(linePieces(code, 1, calls))).toEqual([
      'await context.mutate(settle, input, { as: "caller"',
      '[caller]',
      ' })',
    ])
    // another authority at the same place is not the same glyph
    const other = mark('query', [6, 3, 6, 30], { as: 'executor', authority: shared() })
    expect(text(linePieces(code, 1, [...calls, other]))).toContain('[executor]')
  })

  test('a call whose authority is computed and not placed shows it after the call', () => {
    const write = mark('mutation', [1, 7, 1, 28], { as: 'unknown' })
    expect(text(linePieces(code, 1, [write]))).toEqual([
      'await ',
      '<mutation>context.mutate(settle',
      '[unknown]',
      ', input, { as: "caller" })',
    ])
  })

  test('a call is drawn as one run, the glyph written inside it', () => {
    const start = line.indexOf('as:') + 1
    const write = mark('mutation', [1, 7, 1, line.length + 1], {
      as: 'caller',
      authority: { file: FILE, line: 1, column: start, endLine: 1, endColumn: start + 12 },
    })
    const unknown = mark('query', [1, 7, 1, 28], { as: 'unknown' })
    const runs = (marks: CodeMark[]) =>
      lineRuns(linePieces(code, 1, marks)).map((run) => [
        run.mark?.kind,
        run.pieces
          .map((piece) =>
            piece.kind === 'authority'
              ? `[${piece.as}]`
              : piece.tokens.map((each) => each.text).join(''),
          )
          .join(''),
      ])
    expect(runs([write])).toEqual([
      [undefined, 'await '],
      ['mutation', 'context.mutate(settle, input, { as: "caller"[caller] })'],
    ])
    // a glyph that follows the call ends its run
    expect(runs([unknown])).toEqual([
      [undefined, 'await '],
      ['query', 'context.mutate(settle[unknown]'],
      [undefined, ', input, { as: "caller" })'],
    ])
  })

  test('a call implied to act as the Domain has no glyph in the code', () => {
    const write = mark('mutation', [1, 7, 1, 28], { as: 'executor' })
    expect(text(linePieces(code, 1, [write]))).not.toContain('[executor]')
  })

  test('nested marks: the inner one marks its own span', () => {
    const outer = mark('query', [1, 7, 1, line.length + 1])
    const inner = mark('kernel', [1, 22, 1, 28])
    expect(text(linePieces(code, 1, [outer, inner]))).toEqual([
      'await ',
      '<query>context.mutate(',
      '<kernel>settle',
      `<query>${line.slice(27)}`,
    ])
  })

  test('a call over several lines marks each, and its icon is on the first', () => {
    const write = mark('mutation', [2, 3, 4, 5])
    const middle = tokens(['plain', '  input,'])
    expect(text(linePieces(middle, 3, [write]))).toEqual(['<mutation>  input,'])
    expect(text(linePieces(tokens(['plain', '  })'], ['plain', ' // done']), 4, [write]))).toEqual([
      '<mutation>  })',
      ' // done',
    ])
    expect(lineMark(2, [write])).toBe(write)
    expect(lineMark(3, [write])).toBeUndefined()
  })

  test('an unmarked line is its tokens', () => {
    expect(text(linePieces(code, 9, [mark('query', [1, 1, 1, 5])]))).toEqual([line])
  })
})
