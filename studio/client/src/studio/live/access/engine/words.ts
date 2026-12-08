/**
 * A residual in words: what a rule still asks, as the few words written on the step that reads it
 * (`if the Ticket is raised by them`). The caller is `they`; the Node a rule is about is its Class
 * (`the Ticket`); a call's input is its name (`the invoice`); a fixed reference, its name.
 */

import type { AuthorityExpr, Term } from '@astrale-os/kernel-core/auth/authority'

import { joined } from '../../../project/words'

/** How a rule's terms are named where it sits. */
export interface Lexicon {
  /** the Node the rule is about, by its Class: `Ticket`; none, `it` */
  readonly object?: string
  /** a Class or a fixed reference by its key (`<origin>:<kind>.<name>`): its name */
  readonly name?: (key: string) => string | undefined
}

/** `RaisedBy` → `raised by`; `belongs_to` → `belongs to`. */
export const spaced = (name: string): string =>
  name
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim()

/** A relationship whose words need `is` before them: `raised by`, `billed to`, `member of`. */
const PASSIVE = /^(\w+ed|\w+en|member|part|owner|holder)\b|\b(by|to|of|from|in|on|at|for|with)$/

const refName = (ref: { origin: string; kind: string; name: string }, lexicon: Lexicon) =>
  lexicon.name?.(`${ref.origin}:${ref.kind}.${ref.name}`) ?? ref.name

/** A Node the rule names but no one passes: its words (`a ReleaseNote`) and its Class's name. */
interface Local {
  readonly words: string
  readonly class?: string
}

/** A term, as the subject of a clause (`they`) or its object (`them`). */
function termWords(term: Term, lexicon: Lexicon, locals: Map<number, Local>, object: boolean) {
  switch (term.kind) {
    case 'subject':
      return object ? 'them' : 'they'
    case 'input': {
      if (term.input === 'object') return lexicon.object ? `the ${lexicon.object}` : 'it'
      if (term.input.startsWith('input:')) return `the ${spaced(term.input.slice('input:'.length))}`
      return `the ${term.input}`
    }
    case 'local':
      return locals.get(term.id)?.words ?? 'something'
    case 'node':
      return lexicon.name?.(`@${term.id}`) ?? 'a Node'
    case 'class':
    case 'ref':
    case 'core':
      return refName(term.ref, lexicon)
    case 'domain':
      return term.origin
  }
}

/** The Class a term is known by, where the rule names one: the Node it is about, or a local. */
function termClass(term: Term, lexicon: Lexicon, locals: Map<number, Local>) {
  if (term.kind === 'input' && term.input === 'object') return lexicon.object
  if (term.kind === 'local') return locals.get(term.id)?.class
  return undefined
}

/**
 * A relationship's words without the Class names its ends already say: `entry_told_to` from an
 * Entry is `told to`; `release_note_includes_entry`, from a ReleaseNote to an Entry, `includes`.
 */
function relationWords(name: string, source?: string, target?: string) {
  let words = spaced(name)
  const from = source && spaced(source)
  const to = target && spaced(target)
  if (from && words.startsWith(`${from} `)) words = words.slice(from.length + 1)
  if (to && words.endsWith(` ${to}`)) words = words.slice(0, -(to.length + 1))
  return words
}

function clause(value: AuthorityExpr, lexicon: Lexicon, locals: Map<number, Local>): string {
  switch (value.op) {
    case 'true':
      return 'always'
    case 'false':
      return 'never'
    case 'all':
      return joined(
        value.predicates.map((each) => clause(each, lexicon, locals)),
        'and',
      )
    case 'any':
      return joined(
        value.predicates.map((each) => clause(each, lexicon, locals)),
        'or',
      )
    case 'not':
      return `not (${clause(value.predicate, lexicon, locals)})`
    case 'as':
      return clause(value.where, lexicon, locals)
    case 'same-node': {
      const [left, right] =
        value.right.kind === 'subject' ? [value.right, value.left] : [value.left, value.right]
      const who = termWords(left, lexicon, locals, false)
      const what = termWords(right, lexicon, locals, true)
      return left.kind === 'subject' ? `they act as ${what}` : `${who} is ${what}`
    }
    case 'related': {
      const words = relationWords(
        value.via[0]!.name,
        termClass(value.source, lexicon, locals),
        termClass(value.target, lexicon, locals),
      )
      const source = termWords(value.source, lexicon, locals, false)
      const target = termWords(value.target, lexicon, locals, true)
      const be = value.source.kind === 'subject' ? 'are' : 'is'
      return PASSIVE.test(words)
        ? `${source} ${be} ${words} ${target}`
        : `${source} ${words} ${target}`
    }
    case 'exists': {
      for (const node of value.nodes) {
        const name = node.kind === 'classes' ? refName(node.classes[0], lexicon) : undefined
        locals.set(node.id, name ? { words: `a ${name}`, class: name } : { words: 'something' })
      }
      return clause(value.where, lexicon, locals)
    }
    case 'instance-of':
      return `${termWords(value.node, lexicon, locals, false)} is a ${refName(value.class, lexicon)}`
    case 'edge-class':
      return `it is a ${refName(value.class, lexicon)}`
  }
}

/** What a residual still asks, as a condition: `if the Ticket is raised by them`. */
export const conditionWords = (residual: AuthorityExpr, lexicon: Lexicon = {}): string =>
  `if ${clause(residual, lexicon, new Map())}`
