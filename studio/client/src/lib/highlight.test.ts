import { expect, test } from 'bun:test'

import { highlight, type CodeLine } from './highlight'

const kinds = (line: CodeLine) =>
  line.filter((token) => token.kind !== 'plain').map((token) => `${token.kind}:${token.text}`)

test('keywords, type names, strings, numbers and comments each read in their own colour', () => {
  const [line] = highlight("export const settle: Action = 'paid' // done")
  expect(kinds(line!)).toEqual([
    'keyword:export',
    'keyword:const',
    'type:Action',
    "string:'paid'",
    'comment:// done',
  ])
  expect(kinds(highlight('if (amount <= 0x1f && n > 1.5e3) return 2n')[0]!)).toEqual([
    'keyword:if',
    'number:0x1f',
    'number:1.5e3',
    'keyword:return',
    'number:2n',
  ])
  // a digit inside a name is part of the name
  expect(kinds(highlight('const step2 = v8')[0]!)).toEqual(['keyword:const'])
})

test('the lines are the text’s, and a comment or a string spanning lines is cut at each', () => {
  const text = 'a /* one\ntwo */ b\nconst s = `x\n${y}`\n'
  const lines = highlight(text)
  expect(lines.map((line) => line.map((token) => token.text).join(''))).toEqual(text.split('\n'))
  expect(kinds(lines[0]!)).toEqual(['comment:/* one'])
  expect(kinds(lines[1]!)).toEqual(['comment:two */'])
  expect(kinds(lines[3]!)).toEqual(['string:${', 'string:}`'])
})

test('a template string’s code reads as code, braces and nested templates included', () => {
  const [line] = highlight('`a ${f({ k: 1 })} b ${`c${d}`}` + 2')
  expect(kinds(line!)).toEqual([
    'string:`a ${',
    'number:1',
    'string:} b ${`c${',
    'string:}`}`',
    'number:2',
  ])
})

test('an escaped quote stays in its string, and an unclosed one ends with its line', () => {
  expect(kinds(highlight("'it\\'s' + x")[0]!)).toEqual(["string:'it\\'s'"])
  const lines = highlight("const a = 'open\nconst b = 1")
  expect(kinds(lines[0]!)).toEqual(['keyword:const', "string:'open"])
  expect(kinds(lines[1]!)).toEqual(['keyword:const', 'number:1'])
})
