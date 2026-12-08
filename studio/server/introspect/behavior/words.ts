/**
 * The behavior data says where a reading lost track as codes (`GapReason`, `GapSubject`), and
 * leaves the words to its reader: these are Studio's. A code this Studio does not know yet (a
 * later minor version of the behavior data) still reads as a place the reading cannot follow.
 */
import type { Gap } from '../../../../src/lib/behavior'
import type { SourceGap } from '../../../shared/contracts/schema'

/** What the reading followed where it lost track, as the subject of a sentence's verb. */
const SUBJECTS: Readonly<Record<string, string>> = {
  context: 'its context',
  integrations: 'its Integrations',
  kernel: 'its Kernel session',
  dependencies: 'its dependencies',
  steps: 'its steps',
  builder: 'its builder',
  handles: 'its Class handles',
  rows: 'its rows',
  input: 'the input',
}

/** Each code, with `{subject}` for what the reading followed (a value, without one). */
const REASONS: Readonly<Record<string, string>> = {
  'computed-member': 'reads {subject} by a computed name',
  stored: 'stores {subject} where the reading cannot follow',
  returned: 'returns {subject} to a caller the reading does not read',
  escaped: 'hands {subject} on where the reading cannot follow',
  'opaque-call': 'hands {subject} to a function the reading cannot read',
  'too-deep': 'reaches {subject} through calls deeper than the reading follows',
  'class-unknown': 'names a Class the reading cannot tell',
  'class-partial': 'names a Class the reading cannot tell on some path',
  'property-unknown': 'names a Property the reading cannot tell',
  'verb-unknown': 'calls a verb the reading does not know',
  'handle-unknown': 'reads a Class handle that names no Class',
  'query-document': 'reads a Query document, which the reading does not open',
  'nodes-unnamed': 'starts from Nodes whose Class the source does not name',
  'build-not-found': 'has a `build` the reading cannot find',
  'nothing-found': 'does nothing the reading can find',
  'term-unopened': 'states part of its condition as a value the reading cannot open',
  'name-unknown': 'names its failure with a value the reading cannot tell',
  'input-undeclared': 'takes an input whose type the source does not declare',
  'input-unresolved': 'takes its input as a type the reading cannot resolve',
  'fields-unknown': 'spreads {subject}, whose fields the reading cannot tell',
  'handler-not-found': 'has a handler the reading cannot find',
  'id-unknown': 'declares a definition whose id the reading cannot tell',
  duplicate: 'is declared again here',
  'analysis-failed': 'could not be read here',
  'outside-project': 'imports code from outside the Project, which the reading does not follow',
  'provider-unread': 'calls something the reading cannot tell, or has code it cannot read',
  'view-unread': 'calls something the reading cannot tell, or loads code it cannot read',
}

/** One gap in Studio's words. */
export function gapWords(gap: Pick<Gap, 'reason' | 'subject'>): string {
  const subject = (gap.subject && SUBJECTS[gap.subject]) ?? 'a value'
  return (REASONS[gap.reason] ?? 'does something the reading cannot follow').replace(
    '{subject}',
    subject,
  )
}

/** Gaps as Studio's `SourceGap`s, at the place each names. */
export function sourceGaps(gaps: readonly Gap[] | undefined): SourceGap[] {
  return (gaps ?? []).map((gap) => ({ file: gap.file, line: gap.line, reason: gapWords(gap) }))
}
