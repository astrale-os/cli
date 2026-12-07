import { expect, test } from 'bun:test'

import { SECTION_MARKS } from '../inspector/marks'
import { ADMISSION_GLYPHS, OP_GLYPHS } from '../rules/rule-mark'
import { CALL_GLYPH, GLYPHS, OPTION_GLYPHS } from './glyphs'

test('a Workflow’s mark says Workflow alone: no other kind, verb, section or toggle wears it', () => {
  const { workflow, ...kinds } = GLYPHS
  const others = [
    ...Object.values(kinds),
    CALL_GLYPH,
    ...Object.values(OPTION_GLYPHS),
    ...Object.values(OP_GLYPHS),
    ...Object.values(ADMISSION_GLYPHS),
    ...Object.values(SECTION_MARKS).map((mark) => mark.glyph),
  ]
  expect(others).not.toContain(workflow)
})
