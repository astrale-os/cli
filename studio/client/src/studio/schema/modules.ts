import type { StudioSchemaBundle } from '@shared/contracts/schema'

/** Authored declarations share a module folder; technical subfolders stay out of the tree. */
type MemberKind = 'class' | 'edge' | 'policy' | 'function' | 'view'

interface FolderModule {
  path: string
  classes: string[]
  edges: string[]
}

const HUES = [264, 190, 150, 90, 30, 320, 220, 55, 0, 170, 120, 290]

function moduleHue(index: number): number {
  return HUES[index % HUES.length]
}

interface SchemaLocation {
  modulePath: string
}

interface RawMember extends SchemaLocation {
  name: string
  kind: MemberKind
}

function schemaLocation(file: string | undefined, schemaDir: string): SchemaLocation {
  if (!file) return { modulePath: 'root' }
  const parts = file.split('/').filter(Boolean)
  const schemaParts = schemaDir.split('/').filter(Boolean)
  let start = -1
  for (let index = 0; index <= parts.length - schemaParts.length; index += 1) {
    if (schemaParts.every((part, offset) => parts[index + offset] === part)) {
      start = index + schemaParts.length
    }
  }
  const rest = start >= 0 ? parts.slice(start) : parts
  if (rest.length === 0) return { modulePath: 'root' }
  return {
    modulePath:
      rest[0] === 'modules' && rest.length > 2
        ? rest.slice(0, 2).join('/')
        : rest.length > 1 &&
            !['classes', 'policies', 'functions', 'views', 'types', 'states', 'errors'].includes(
              rest[0]!,
            )
          ? rest[0]!
          : 'root',
  }
}

/** The folder of a bundle's Schema, as its source spans name their files; `schema` where it says none. */
const schemaDirOf = (bundle: StudioSchemaBundle) => bundle.schemaDir ?? 'schema'

function locate(bundle: StudioSchemaBundle, key: string): SchemaLocation {
  return schemaLocation(bundle.overlay.sourceSpans[key]?.file, schemaDirOf(bundle))
}

function collectClasses(bundle: StudioSchemaBundle): RawMember[] {
  if (!bundle.ir) return []
  return Object.entries(bundle.ir.classes).map(([name, value]) => {
    const kind: MemberKind = value.type === 'edge' ? 'edge' : 'class'
    return {
      name,
      kind,
      ...locate(bundle, `${kind}.${name}`),
    }
  })
}

/** The module a declaration lives in, from its source location; `'root'` outside any. */
export function moduleOfMember(bundle: StudioSchemaBundle, kind: MemberKind, name: string): string {
  return locate(bundle, `${kind}.${name}`).modulePath
}

/** Each Class module's hue, as the tree and the canvas paint it. */
export function moduleHues(bundle: StudioSchemaBundle): Map<string, number> {
  return topHueMap(collectClasses(bundle))
}

function topHueMap(members: readonly RawMember[]): Map<string, number> {
  const roots = [...new Set(members.map((member) => member.modulePath))].sort()
  return new Map(roots.map((root, index) => [root, moduleHue(index)]))
}

/**
 * A module's name as its heading reads it, wherever the Studio heads one (the canvas, the Index,
 * a page): `modules/payment-schedule` reads `Payment Schedule`, a folder at the schema's root
 * (`billing`) `Billing`, and what the schema's folder holds itself is named by it (`Schema`). A
 * deeper path reads as written.
 */
export function moduleLabel(modulePath: string, schemaDir = 'schema'): string {
  const moduleName =
    modulePath === 'root'
      ? (schemaDir.split('/').findLast((part) => part !== '' && part !== '.') ?? 'schema')
      : /^(?:modules\/)?([^/]+)$/u.exec(modulePath)?.[1]
  if (!moduleName) return modulePath

  const words = moduleName
    .replace(/([a-z\d])([A-Z])/gu, '$1 $2')
    .split(/[-_\s]+/u)
    .filter(Boolean)
  if (words.length === 0) return modulePath

  return words.map((word) => word[0]?.toLocaleUpperCase() + word.slice(1)).join(' ')
}

export function folderModules(bundle: StudioSchemaBundle): FolderModule[] {
  const modules = new Map<string, FolderModule>()
  for (const value of collectClasses(bundle)) {
    const selected = modules.get(value.modulePath) ?? {
      path: value.modulePath,
      classes: [],
      edges: [],
    }
    selected[value.kind === 'edge' ? 'edges' : 'classes'].push(value.name)
    modules.set(value.modulePath, selected)
  }
  for (const value of modules.values()) {
    value.classes.sort()
    value.edges.sort()
  }
  return [...modules.values()].sort((left, right) => left.path.localeCompare(right.path))
}

export function moduleOfClass(bundle: StudioSchemaBundle, className: string): string {
  return moduleOfMember(bundle, 'class', className)
}
