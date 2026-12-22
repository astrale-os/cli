import { Path, PathError } from '@astrale-os/sdk/graph/path'
import { describe, expect, test } from 'bun:test'

import { pathHint } from '../path-hint'

const hintOf = (input: string) => {
  try {
    Path.parse(input)
  } catch (error) {
    if (error instanceof PathError) return pathHint(error)
  }
  throw new Error(`${input} is a Path.`)
}

describe('pathHint', () => {
  test.each<[string, string | undefined]>([
    ['f3Kd9-ab_x', 'Did you mean @f3Kd9-ab_x?'],
    ['self', 'Did you mean @self?'],
    ['notes.example:class.Note', 'Did you mean /:notes.example:class.Note?'],
    ['notes.example', 'Did you mean @notes.example or /:notes.example?'],
    ['foo bar', undefined],
    ['@foo bar', undefined],
  ])('%s: %s', (input, hint) => {
    expect(hintOf(input)).toBe(hint)
  })

  test('shows the Path received when its origin does not read', () => {
    expect(hintOf('/:crm.example.ailass.Deal:open')).toStartWith(
      'The CLI received /:crm.example.ailass.Deal:open. In a script, write a variable before ":" with braces, ${ORIGIN}',
    )
  })
})
