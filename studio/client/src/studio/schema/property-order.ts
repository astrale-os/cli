/**
 * The order a Class's Properties are read in. The Schema serves them by name, which says nothing
 * of them; what it declares of each does. First the Property that is the Class's lifecycle, then
 * what every one holds (what is written once before what changes), then what one may hold, and
 * last what the Kernel writes by itself. Within one standing, by name. Pure over the bundle.
 */
import type { IrClass, JsonSchema, StudioSchemaBundle } from '@shared/contracts/schema'
import type { IrClassRef } from '@shared/schema/identity'

import { parseClassRefKey } from '@shared/schema/identity'

import { inheritedGroupsOfClass, resolveClass } from './inheritance'

/** What a Class declares of one of its Properties beside its type. */
export type PropertyMetadata = {
  readonly required?: boolean
  readonly description?: string
  readonly immutable?: 'create' | 'once'
  readonly auto?: { readonly on?: readonly string[] }
  readonly searchable?: true
  readonly state?: {
    readonly initial?: string
    readonly transitions?: Readonly<Record<string, Readonly<Record<string, string>>>>
  }
}

export const propertyMetadataOf = (owner: IrClass, name: string): PropertyMetadata =>
  (owner.propertyMetadata?.[name] ?? {}) as PropertyMetadata

/** Whether every Node or Edge of the Class holds the Property. */
export const isRequiredProperty = (owner: IrClass, name: string): boolean =>
  propertyMetadataOf(owner, name).required ?? (owner.required ?? []).includes(name)

const LIFECYCLE = 0
const HELD_FIXED = 1
const HELD = 2
/** Also where a value the Schema says nothing of stands. */
const OPTIONAL = 3
const AUTOMATIC = 4

/** Where a Property stands among its Class's: lower is read first. */
export function propertyStanding(owner: IrClass, name: string): number {
  const metadata = propertyMetadataOf(owner, name)
  if (metadata.state !== undefined) return LIFECYCLE
  if (metadata.auto !== undefined) return AUTOMATIC
  if (!isRequiredProperty(owner, name)) return OPTIONAL
  return metadata.immutable === undefined ? HELD : HELD_FIXED
}

/** One Class's Properties, each named by `nameOf`, in reading order. */
export function inReadingOrder<T>(
  owner: IrClass,
  properties: readonly T[],
  nameOf: (property: T) => string,
): T[] {
  return properties
    .map((property) => ({ property, name: nameOf(property) }))
    .map((each) => ({ ...each, standing: propertyStanding(owner, each.name) }))
    .sort((a, b) => a.standing - b.standing || a.name.localeCompare(b.name))
    .map((each) => each.property)
}

const QUALIFIED = /^(.+:class\.[A-Za-z][A-Za-z0-9_]*)\.property\.([A-Za-z][A-Za-z0-9_]*)$/

/** The Property a value is of: the Class that declares it, and its name there. */
interface DeclaredProperty {
  readonly owner: IrClass
  readonly name: string
}

/**
 * The Property a value a Node or an Edge of `ref` holds is of, by the key it is written under: a
 * Property's name, or its exact Key when two Classes it is of declare the name. The Class's own
 * declaration answers before an ancestor's; a key no Class declares is of none.
 */
function declaredProperty(
  bundle: StudioSchemaBundle,
  ref: IrClassRef,
): (key: string) => DeclaredProperty | undefined {
  const byName = new Map<string, IrClass>()
  const cls = resolveClass(bundle, ref)
  for (const name of Object.keys(cls?.properties ?? {})) byName.set(name, cls!)
  for (const group of inheritedGroupsOfClass(bundle, ref)) {
    const owner = resolveClass(bundle, group.ref)
    if (owner === undefined) continue
    for (const [name] of group.props) if (!byName.has(name)) byName.set(name, owner)
  }
  const named = (name: string): DeclaredProperty | undefined => {
    const owner = byName.get(name)
    return owner === undefined ? undefined : { owner, name }
  }
  return (key) => {
    const qualified = QUALIFIED.exec(key)
    if (qualified === null) return named(key)
    const ownerRef = parseClassRefKey(qualified[1]!)
    const owner = ownerRef ? resolveClass(bundle, ownerRef) : undefined
    return owner?.properties[qualified[2]!] === undefined
      ? named(qualified[2]!)
      : { owner, name: qualified[2]! }
  }
}

/**
 * Where a value a Node or an Edge of `ref` holds stands, by the key it is written under
 * (`declaredProperty`); a key no Class declares stands with what one may hold.
 */
export function valueStanding(
  bundle: StudioSchemaBundle,
  ref: IrClassRef,
): (key: string) => number {
  const at = declaredProperty(bundle, ref)
  return (key) => {
    const property = at(key)
    return property === undefined ? OPTIONAL : propertyStanding(property.owner, property.name)
  }
}

/**
 * The value schema of the Property a value a Node or an Edge of `ref` holds is of, by the key it
 * is written under (`declaredProperty`); none for a key no Class declares.
 */
export function valueSchema(
  bundle: StudioSchemaBundle,
  ref: IrClassRef,
): (key: string) => JsonSchema | undefined {
  const at = declaredProperty(bundle, ref)
  return (key) => {
    const property = at(key)
    return property?.owner.properties[property.name]
  }
}
