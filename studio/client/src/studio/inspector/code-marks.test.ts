import type { CallSite, HandlerLink, SchemaIR, SchemaOverlay } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import type { Token } from '@/lib/highlight'

import {
  type CodeMark,
  codeMarksOf,
  hoverOf,
  lineMark,
  linePieces,
  withKeywords,
} from './code-marks'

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
        providers: [{ id: 'stripe', name: 'Stripe', file: 'src/runtime.ts', line: 3 }],
      },
      { key: 'notifications', operations: [] },
    ],
    sourceSpans: {},
  },
})

describe('what the code modal marks', () => {
  test('each placed call, in words, with what a click opens; an Integration by its Provider', () => {
    const marks = codeMarksOf(
      overlay([
        link(
          'settle',
          [
            site('integration', 'ledger.record', [4, 11, 4, 52]),
            site('integration', 'notifications.send', [4, 60, 4, 90]),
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
    expect(marks.map(({ kind, words, target, as }) => [kind, words, target, as])).toEqual([
      ['integration', 'Stripe · Ledger', 'integration.ledger', undefined],
      // no Provider declared: its contract leads, and says so
      ['integration', 'Notifications · provider unknown', 'integration.notifications', undefined],
      ['mutation', 'settle · mutation', 'mutation.invoice.settle', 'caller'],
      // a Query the overlay does not declare is named, and opens nothing
      ['query', 'unknown · query', undefined, 'executor'],
      ['kernel', 'Downloads a file · Kernel', undefined, 'executor'],
      ['error', 'This invoice is already paid', undefined, undefined],
      ['error', 'LOST · error', undefined, undefined],
    ])
  })

  test('a Provider’s and a View’s calls of a function, by its name and the Domain declaring it', () => {
    const { overlay: base } = overlay([])
    const ir = {
      functions: { remind: {} },
      classes: { Invoice: { methods: { settle: {} } } },
    } as unknown as SchemaIR
    const SCHEDULE = 'payments.example:class.Payout.schedule'
    const marks = codeMarksOf(
      {
        ir,
        overlay: {
          ...base,
          integrations: [
            {
              key: 'ledger',
              operations: [],
              providers: [
                {
                  id: 'stripe',
                  name: 'Stripe',
                  file: 'src/runtime.ts',
                  line: 3,
                  calls: [SCHEDULE, 'Invoice.settle'],
                  sites: [
                    site('call', SCHEDULE, [4, 7, 4, 50], { as: 'caller' }),
                    site('call', 'Invoice.settle', [5, 7, 5, 40], { as: 'caller' }),
                  ],
                },
              ],
            },
          ],
          views: [
            {
              slug: 'desk',
              queries: [],
              mutations: ['invoice.settle'],
              calls: ['remind', 'Invoice.lost'],
              sites: [
                site('mutation', 'invoice.settle', [6, 7, 6, 30]),
                site('call', 'remind', [7, 7, 7, 30]),
                site('call', 'Invoice.lost', [8, 7, 8, 30]),
              ],
              gaps: [],
            },
          ],
        },
      },
      'invoice',
    ).get(FILE)!
    expect(marks.map(({ kind, words, target }) => [kind, words, target])).toEqual([
      ['call', 'Payout.schedule · Payments Domain', `function.${SCHEDULE}`],
      ['call', 'Invoice.settle', 'function.Invoice.settle'],
      ['mutation', 'settle · mutation', 'mutation.invoice.settle'],
      ['call', 'remind', 'function.remind'],
      // one the Schema does not declare is named, and opens nothing
      ['call', 'Invoice.lost', undefined],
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
    expect(hoverOf(marks[0]!)).toBe('invoice · settle · mutation\nas whom is not known')
  })
})

const tokens = (...parts: [Token['kind'], string][]): Token[] =>
  parts.map(([kind, text]) => ({ kind, text }))

const mark = (
  kind: CodeMark['kind'],
  [line, column, endLine, endColumn]: [number, number, number, number],
  more: Partial<CodeMark> = {},
): CodeMark => ({ file: FILE, line, column, endLine, endColumn, kind, words: kind, ...more })

/** The text each mark's keyword covers in `lines`; `-` where it has none. */
const keywords = (lines: string[], marks: CodeMark[]) =>
  withKeywords(lines, marks).map(({ keyword }) =>
    keyword === undefined
      ? '-'
      : `${keyword.line}:${lines[keyword.line - 1]!.slice(keyword.column - 1, keyword.endColumn - 1)}`,
  )

/** A call written at the start of `code`'s first line, to its end. */
const call = (kind: CodeMark['kind'], code: string) => {
  const lines = code.split('\n')
  const at = mark(kind, [1, 1, lines.length, lines.at(-1)!.length + 1])
  return keywords(lines, [at])[0]
}

describe('the word a call is written with', () => {
  test('is the context’s own for its kind, however the call reaches it', () => {
    expect(call('query', 'query(readOrder, self, { as: "executor" })')).toBe('1:query')
    expect(call('query', 'context.query.all(listOrders, {})')).toBe('1:query')
    expect(call('query', 'step.query(readOrder, self)')).toBe('1:query')
    expect(call('mutation', 'context.mutate(settle, input)')).toBe('1:mutate')
    expect(call('error', "error('LOST', {})")).toBe('1:error')
    expect(call('integration', 'context.integrations.languageModel.ask({ prompt })')).toBe(
      '1:integrations',
    )
    expect(call('integration', 'integrations?.ledger.record({})')).toBe('1:integrations')
    expect(call('kernel', 'kernel.self.content.download(file)')).toBe('1:kernel')
    expect(call('kernel', 'context.kernel!.get(id)')).toBe('1:kernel')
    expect(call('call', 'execution.invoke?.(schedule, { amount })')).toBe('1:invoke')
  })

  test('is the name called where the code does not write that word there', () => {
    // a destructured Integration operation, a Kernel session kept aside, a renamed helper
    expect(call('integration', 'record({ amount })')).toBe('1:record')
    expect(call('kernel', 'session.get(id)')).toBe('1:get')
    expect(call('query', 'read<Order>(readOrder, self)')).toBe('1:read')
  })

  test('follows a callee written over several lines', () => {
    expect(call('integration', 'context\n  .integrations\n  .ledger.record({})')).toBe(
      '2:integrations',
    )
    expect(call('mutation', 'context.mutate(\n  settle,\n  input,\n)')).toBe('1:mutate')
  })

  test('is none where the call is made by no plain name', () => {
    expect(call('mutation', '(pick ? context.mutate : other)(settle)')).toBe('-')
    expect(call('query', 'queries[name](self)')).toBe('-')
    expect(call('query', 'query')).toBe('-')
  })

  test('is found where the call starts on its line', () => {
    const lines = ['  const note = await query(readNote, self)']
    const at = mark('query', [1, 22, 1, 43])
    expect(keywords(lines, [at])).toEqual(['1:query'])
    // a place inside a name, where a file changed since it was read, is none
    expect(keywords(lines, [mark('query', [1, 24, 1, 43])])).toEqual(['-'])
  })
})

const text = (pieces: ReturnType<typeof linePieces>) =>
  pieces.map(
    (piece) =>
      `${piece.mark === undefined ? '' : `<${piece.mark.kind}>`}${piece.tokens.map((each) => each.text).join('')}`,
  )

describe('a line as the modal draws it', () => {
  const line = 'await context.mutate(settle, input, { as: "caller" })'
  const code = tokens(
    ['keyword', 'await '],
    ['plain', 'context.mutate(settle, input, '],
    ['plain', '{ as: "caller" })'],
  )
  const placed = (...marks: CodeMark[]) => withKeywords([line], marks)

  test('marks the keyword alone, the rest of the call as the code colours it', () => {
    const write = mark('mutation', [1, 7, 1, line.length + 1], { as: 'caller' })
    const pieces = linePieces(code, 1, placed(write))
    expect(text(pieces)).toEqual([
      'await context.',
      '<mutation>mutate',
      '(settle, input, { as: "caller" })',
    ])
    expect(pieces[0]!.tokens.map((each) => each.kind)).toEqual(['keyword', 'plain'])
    // whose rights is said on hover, never drawn in the code
    expect(pieces.every((piece) => piece.mark === undefined || piece.tokens.length === 1)).toBe(
      true,
    )
  })

  test('two calls on a line each mark their own word', () => {
    const both = 'await query(read, kernel.self.get(id))'
    const marks = withKeywords(
      [both],
      [mark('query', [1, 7, 1, both.length + 1]), mark('kernel', [1, 19, 1, both.length])],
    )
    expect(text(linePieces(tokens(['plain', both]), 1, marks))).toEqual([
      'await ',
      '<query>query',
      '(read, ',
      '<kernel>kernel',
      '.self.get(id))',
    ])
  })

  test('one word two marks share wears the first one’s', () => {
    const marks = placed(
      mark('mutation', [1, 7, 1, line.length + 1]),
      mark('mutation', [1, 7, 1, line.length + 1], { words: 'other' }),
    )
    const pieces = linePieces(code, 1, marks)
    expect(
      pieces.filter((piece) => piece.mark !== undefined).map((piece) => piece.mark!.words),
    ).toEqual(['mutation'])
  })

  test('a call over several lines is marked once, its icon where its keyword is', () => {
    const lines = ['await context', '  .mutate(', '    settle,', '  )']
    const [write] = withKeywords(lines, [mark('mutation', [1, 7, 4, 4])])
    expect(text(linePieces(tokens(['plain', lines[1]!]), 2, [write!]))).toEqual([
      '  .',
      '<mutation>mutate',
      '(',
    ])
    expect(text(linePieces(tokens(['plain', lines[2]!]), 3, [write!]))).toEqual(['    settle,'])
    expect(lineMark(2, [write!])).toBe(write)
    expect(lineMark(1, [write!])).toBeUndefined()
    // a call with no keyword wears its icon where it starts
    const unplaced = mark('query', [3, 5, 3, 11])
    expect(lineMark(3, [unplaced])).toBe(unplaced)
  })

  test('an unmarked line is its tokens', () => {
    expect(text(linePieces(code, 9, placed(mark('query', [1, 1, 1, 5]))))).toEqual([line])
  })
})
