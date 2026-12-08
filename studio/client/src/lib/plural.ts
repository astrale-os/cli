/**
 * A name in the plural, as English writes it: what Studio calls a collection of a Class's
 * instances (`Roles`, `People`, `Companies`), never the Class itself. `pluralize` reads the
 * English: irregulars (`Person` → `People`), words already plural or uncountable (`Settings`,
 * `Data`, `Media`), case kept. Only the name's last word is put in the plural (`ApiKey` →
 * `ApiKeys`, `user_role` → `user_roles`), and an initialism takes a bare `s` (`URL` → `URLs`).
 */

import pluralize from 'pluralize'

// Words a Schema names whose English `pluralize` gets wrong, or gives in a Latin plural software
// does not use.
pluralize.addIrregularRule('schema', 'schemas')
pluralize.addIrregularRule('index', 'indexes')
pluralize.addIrregularRule('virus', 'viruses')
pluralize.addIrregularRule('canvas', 'canvases')
pluralize.addIrregularRule('lens', 'lenses')
pluralize.addIrregularRule('agenda', 'agendas')
pluralize.addUncountableRule('feedback')

/** A name's last word: after its last space, `_` or `-`, or its last change of case. */
const LAST_WORD = /(\p{Lu}{2,}|\p{Lu}?\p{Ll}+)$/u

/** The name in the plural: its last word as English writes it, the rest as it is. */
export function pluralOf(name: string): string {
  const last = LAST_WORD.exec(name)?.[1]
  if (last === undefined) return `${name}s`
  const head = name.slice(0, name.length - last.length)
  // an initialism (`URL`, `API`) reads letter by letter: its plural is a bare `s`
  if (/^\p{Lu}{2,}$/u.test(last)) return `${head}${last}s`
  return `${head}${pluralize.plural(last)}`
}
