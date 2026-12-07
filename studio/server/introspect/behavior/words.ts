/**
 * The behavior facts say where a reading lost track as codes (`GapReason`, `GapSubject`), and
 * leave the words to their reader: these are Studio's. A code this Studio does not know yet (a
 * later minor version of the facts) still reads as a place the reading cannot follow.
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

/**
 * Why the reading cannot tell what runs at a place of a flow, said of the handler. A reason with a
 * subject is the handler's context leaving the reading, and reads as a gap does.
 */
const FLOW_REASONS: Readonly<Record<string, string>> = {
  syntax: 'is written in a way the reading does not read',
  label: 'jumps to a label, which the reading does not follow',
  generator: 'runs a generator, which the reading does not follow',
  'async-iteration': 'iterates with `for await`, which the reading does not follow',
  fallthrough: 'falls from one `case` into the next',
  unread: 'runs code the reading never reached',
  'callee-unknown': 'calls a function that is unknown',
  'opaque-call': 'calls code from outside the Domain, whose steps are unknown',
  'computed-member': 'calls a function by a computed name',
  eval: 'runs code from a string',
  'dynamic-import': 'loads a module and runs it',
  callback: 'hands a function to code that may call it at any time, any number of times',
  recursion: 'may call itself, any number of times',
  'too-deep': 'calls deeper than the reading follows',
  unawaited: 'starts a promise nothing awaits',
  'target-unknown': 'runs a step whose target is unknown',
}

/** Why the reading cannot tell what runs at a place of a flow, in Studio's words. */
export function flowWords(unknown: Pick<Gap, 'reason' | 'subject'>): string {
  return (unknown.subject === undefined && FLOW_REASONS[unknown.reason]) || gapWords(unknown)
}
