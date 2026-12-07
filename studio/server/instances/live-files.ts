/**
 * The files an instance's Nodes hold, as Live reads them: which Properties of a Class are files,
 * from the Schema the instance runs, never from the values themselves. A Property is a file when
 * its schema carries the SDK's value mark (`../../shared/schema/file-value`); its Class's own
 * Properties and every ancestor's are read, as the Finder reads them.
 */
import type { FileFacts } from '../../shared/schema/file-value'

import { fileFactsOf } from '../../shared/schema/file-value'

/** A Class's reference in a DSL Bundle document: `extends` names its parents so. */
interface ClassRef {
  readonly origin: string
  readonly name: string
}

/** What a DSL Bundle document declares of its Classes: enough to walk them. */
interface SchemaDocument {
  readonly origin: string
  readonly classes?: Readonly<
    Record<
      string,
      {
        readonly extends?: readonly ClassRef[]
        readonly properties?: Readonly<Record<string, { readonly schema?: unknown }>>
      }
    >
  >
}

/** One installed Domain's Schema, as its root document and those it reaches. */
export interface SchemaBundle {
  readonly root: unknown
  readonly closure: readonly unknown[]
}

const CLASS = ':class.'

/** The origin and name of a Class key `origin:class.Name`, or none when it is not one. */
export function classRefOf(key: string): ClassRef | undefined {
  const at = key.lastIndexOf(CLASS)
  if (at <= 0) return undefined
  const name = key.slice(at + CLASS.length)
  if (name === '' || name.includes('.')) return undefined
  return { origin: key.slice(0, at), name }
}

const isDocument = (value: unknown): value is SchemaDocument =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { origin?: unknown }).origin === 'string'

/**
 * The file Properties of the Class `key` and of every Class it extends, by Property key
 * (`origin:class.Name.property.name`), each with what it accepts. None when `bundle` does not
 * declare the Class.
 */
export function fileProperties(bundle: SchemaBundle, key: string): Record<string, FileFacts> {
  const start = classRefOf(key)
  if (start === undefined) return {}
  const documents = new Map(
    [bundle.root, ...bundle.closure].filter(isDocument).map((each) => [each.origin, each]),
  )
  const files: Record<string, FileFacts> = {}
  const seen = new Set<string>()
  const queue: ClassRef[] = [start]
  for (let ref = queue.shift(); ref !== undefined; ref = queue.shift()) {
    const owner = `${ref.origin}${CLASS}${ref.name}`
    if (seen.has(owner)) continue
    seen.add(owner)
    const declared = documents.get(ref.origin)?.classes?.[ref.name]
    if (declared === undefined) continue
    for (const [name, property] of Object.entries(declared.properties ?? {})) {
      const facts = fileFactsOf(property.schema)
      const propertyKey = `${owner}.property.${name}`
      if (facts !== undefined && !Object.hasOwn(files, propertyKey)) files[propertyKey] = facts
    }
    queue.push(...(declared.extends ?? []))
  }
  return files
}
