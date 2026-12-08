/**
 * A synthetic, deterministic Astrale Project for benchmarking how Domain Studio loads a large one.
 *
 *   bun studio/bench/fixture.ts <outDir> [--domains 24] [--scale 4]
 *
 * Each Domain is the canonical browser fixture (`studio/e2e/fixture`, its nested Domains aside),
 * copied with its own origin and package name, and amplified by `features`: each feature adds,
 * in the fixture's own patterns, four Node Classes and five or more Edge Classes in their own
 * Schema files, a Policy, Core Nodes, three Functions, two Method handlers and two Function
 * handlers wired through the Runtime's `functions`, three Queries, three Mutations and a View
 * page, and every fourth one a dataset and every second one a View. A Domain has
 * `4 × scale − 3` features (none at scale 0): scale 1 is the fixture and a little, scale 4 a big
 * real Domain.
 *
 * Every Domain depends on a shared Payments Schema, as the fixture does (`schema/external.ts`),
 * and some on one or two other Domains of the Project, through a local copy of the Class they
 * relate to (as the fixture's `peer` Domain does). Each Domain's `node_modules` links the exact
 * packages the fixture resolves and no lockfile pins it: Studio reads it as `no-lockfile` and
 * installed, with nothing to install.
 *
 * The same options write the same bytes. `outDir` is wiped and written again only when it holds
 * the marker this generator writes there first; a folder without it is refused, unless empty.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface ProjectOptions {
  /** The Project folder: created, or wiped when it holds this generator's marker. */
  readonly dir: string
  /** How many Domains the Project has. */
  readonly domains: number
  /** How much each Domain adds to the fixture: `4 × scale − 3` features, none at 0. */
  readonly scale: number
}

export interface GeneratedDomain {
  readonly id: string
  /** The Domain's folder. */
  readonly root: string
  readonly origin: string
  readonly packageName: string
  readonly features: number
  /** The ids of the Project Domains its Schema depends on. */
  readonly peers: readonly string[]
  /** Authored files written, `node_modules` aside. */
  readonly files: number
}

export interface GeneratedProject {
  readonly dir: string
  readonly domains: readonly GeneratedDomain[]
  readonly files: number
}

const FIXTURE = fileURLToPath(new URL('../e2e/fixture/', import.meta.url))
const MARKER = '.astrale-bench-project.json'
const GENERATOR = 'studio/bench/fixture.ts'
const ORIGIN_SUFFIX = 'bench.astrale.ai'
/** The packages each Domain links, as the fixture resolves them. */
const PACKAGES = [
  '@astrale-os/sdk',
  '@astrale-os/adapter-cloudflare',
  'zod',
  'typescript',
  '@types/node',
] as const
/** What the copy leaves out of the fixture: installs, Studio's state and the deliberately broken. */
const SKIPPED = new Set(['node_modules', '.domain-studio', 'tests/datasets/broken.ts'])

// ── the plan ─────────────────────────────────────────────────────────────────

type ValueType = 'string' | 'number' | 'boolean' | 'date'

interface Prop {
  readonly name: string
  readonly type: ValueType
  readonly required: boolean
}

interface Feature {
  readonly index: number
  /** `Parcel`: the main Class, and the prefix of every other name. */
  readonly stem: string
  /** `parcel` */
  readonly camel: string
  /** `parcel`: its folders and ids */
  readonly kebab: string
  readonly icon: string
  readonly extendsDocument: boolean
  readonly lifecycle: boolean
  readonly guarded: boolean
  readonly streams: boolean
  readonly view: boolean
  readonly dataset: boolean
  readonly mainProps: readonly Prop[]
  readonly itemProps: readonly Prop[]
  readonly noteProps: readonly Prop[]
  readonly zoneProps: readonly Prop[]
  readonly cron: string
  /** The feature its main Class follows on from: the one before, within the Domain. */
  readonly previous: Feature | null
  /** The Project Domains whose zone Class this feature's zone is served by. */
  readonly served: readonly DomainPlan[]
}

interface DomainPlan {
  readonly index: number
  readonly id: string
  /** `D07` */
  readonly upper: string
  readonly origin: string
  readonly schemaName: string
  readonly features: readonly Feature[]
  readonly peers: readonly DomainPlan[]
}

const STEMS = [
  'Asset',
  'Batch',
  'Booking',
  'Campaign',
  'Claim',
  'Contract',
  'Course',
  'Delivery',
  'Device',
  'Donation',
  'Episode',
  'Fleet',
  'Grant',
  'Harvest',
  'Incident',
  'Journey',
  'Kiosk',
  'Lease',
  'Mission',
  'Notice',
  'Order',
  'Parcel',
  'Permit',
  'Project',
  'Recipe',
  'Route',
  'Sample',
  'Shipment',
  'Survey',
  'Task',
  'Tender',
  'Trial',
  'Venue',
  'Voucher',
  'Warehouse',
  'Workshop',
] as const

/** Properties a generated Class may carry; none an inherited or reserved name. */
const VOCABULARY: readonly (readonly [string, ValueType])[] = [
  ['title', 'string'],
  ['summary', 'string'],
  ['channel', 'string'],
  ['category', 'string'],
  ['color', 'string'],
  ['locale', 'string'],
  ['tag', 'string'],
  ['weight', 'number'],
  ['score', 'number'],
  ['budget', 'number'],
  ['capacity', 'number'],
  ['rank', 'number'],
  ['level', 'number'],
  ['ratio', 'number'],
  ['dueOn', 'date'],
  ['openedOn', 'date'],
  ['closedOn', 'date'],
  ['startsOn', 'date'],
  ['flagged', 'boolean'],
  ['archived', 'boolean'],
  ['urgent', 'boolean'],
  ['verified', 'boolean'],
]

const ICONS = [
  'company',
  'document',
  'invoice',
  'message',
  'opportunity',
  'party',
  'payment',
  'product',
  'subscription',
  'team',
  'ticket',
] as const

/** A seeded PRNG (mulberry32): the same seed, the same draws. */
function random(seed: string): () => number {
  let state = 2166136261
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `count` distinct properties of the vocabulary, about two in three required. */
function drawProps(next: () => number, count: number): Prop[] {
  const pool = [...VOCABULARY]
  const props: Prop[] = []
  for (let i = 0; i < count && pool.length > 0; i++) {
    const [name, type] = pool.splice(Math.floor(next() * pool.length), 1)[0]!
    props.push({ name, type, required: next() < 0.65 })
  }
  return props
}

const between = (next: () => number, low: number, high: number) =>
  low + Math.floor(next() * (high - low + 1))

export function featureCount(scale: number): number {
  return scale === 0 ? 0 : 4 * scale - 3
}

/** The Project Domains a Domain depends on: its predecessor most often, sometimes its half. */
function peerIndexes(index: number): number[] {
  const peers: number[] = []
  if (index >= 1 && index % 3 !== 0) peers.push(index - 1)
  if (index >= 4 && index % 4 === 0) peers.push(index / 2)
  return peers
}

function plan(domains: number, scale: number): DomainPlan[] {
  const width = Math.max(2, String(domains - 1).length)
  const count = featureCount(scale)
  const plans: DomainPlan[] = []
  for (let index = 0; index < domains; index++) {
    const id = `d${String(index).padStart(width, '0')}`
    const upper = id.toUpperCase()
    const peers = count === 0 ? [] : peerIndexes(index).map((peer) => plans[peer]!)
    const features: Feature[] = []
    for (let f = 0; f < count; f++) {
      const next = random(`${index}:${f}`)
      const word = STEMS[(index * 11 + f) % STEMS.length]!
      const cycle = Math.floor(f / STEMS.length)
      const stem = cycle === 0 ? word : `${word}${cycle + 1}`
      const camel = stem[0]!.toLowerCase() + stem.slice(1)
      features.push({
        index: f,
        stem,
        camel,
        kebab: camel.toLowerCase(),
        icon: ICONS[Math.floor(next() * ICONS.length)]!,
        extendsDocument: f % 2 === 0,
        lifecycle: f % 3 === 1,
        guarded: f % 2 === 1,
        streams: f % 2 === 0,
        view: f % 2 === 0,
        dataset: f % 4 === 0,
        mainProps: drawProps(next, between(next, 2, 5)),
        itemProps: drawProps(next, between(next, 1, 3)),
        noteProps: drawProps(next, between(next, 0, 2)),
        zoneProps: drawProps(next, between(next, 1, 3)),
        cron: `${(f * 7 + index) % 60} */${1 + (f % 6)} * * *`,
        previous: features[f - 1] ?? null,
        served: peers.filter((_, k) => k % count === f),
      })
    }
    plans.push({
      index,
      id,
      upper,
      origin: `${id}.${ORIGIN_SUFFIX}`,
      schemaName: `${upper}Schema`,
      features,
      peers,
    })
  }
  return plans
}

// ── writing Schema source ────────────────────────────────────────────────────

const valueOf = (prop: Prop) =>
  prop.required ? prop.type : `property(${prop.type}, { required: false })`

function propertyLines(props: readonly Prop[], indent: string): string {
  return props.map((prop) => `${indent}${prop.name}: ${valueOf(prop)},\n`).join('')
}

/** A literal of the property's type, as a dataset, a Core Node or a Mutation writes it. */
function literal(prop: Prop, seed: string): string {
  switch (prop.type) {
    case 'string':
      return `'${seed} ${prop.name}'`
    case 'number':
      return String((seed.length * 7) % 100)
    case 'boolean':
      return 'true'
    case 'date':
      return "'2026-01-15'"
  }
}

const requiredValues = (props: readonly Prop[], seed: string, indent: string) =>
  props
    .filter((prop) => prop.required)
    .map((prop) => `${indent}${prop.name}: ${literal(prop, seed)},\n`)
    .join('')

/** The value schemas (`../values.js`) and `property` a set of properties names. */
function valueImports(props: readonly Prop[], always: readonly ValueType[] = []): string[] {
  return [...new Set([...always, ...props.map((prop) => prop.type)])].sort()
}

const usesProperty = (props: readonly Prop[]) => props.some((prop) => !prop.required)

/** The zone Class of a feature: written once in its Domain, and copied as is by its dependents. */
function zoneClass(feature: Feature, name: string): string {
  return (
    `export const ${name} = nodeClass({\n` +
    `  policies: { read: true },\n` +
    `  description: 'A place where ${feature.camel} work happens.',\n` +
    `  icon: icons.${feature.icon},\n` +
    `  properties: {\n` +
    `    name: string,\n` +
    `    region: string,\n` +
    propertyLines(feature.zoneProps, '    ') +
    `  },\n` +
    `})\n`
  )
}

function importLine(names: readonly string[], from: string, type = false): string {
  const sorted = [...new Set(names)].sort((a, b) => a.localeCompare(b))
  return `import ${type ? 'type ' : ''}{ ${sorted.join(', ')} } from '${from}'\n`
}

function nodesFile(feature: Feature): string {
  const { stem, camel } = feature
  const all = [
    ...feature.mainProps,
    ...feature.itemProps,
    ...feature.noteProps,
    ...feature.zoneProps,
  ]
  const sdk = ['method', 'nodeClass', 'valueSchema']
  if (usesProperty(all)) sdk.push('property')
  if (feature.streams) sdk.push('output')
  if (feature.lifecycle) sdk.push('stateProperty')
  const values = valueImports(all, ['boolean', 'number', 'string'])
  let out = importLine(sdk, '@astrale-os/sdk/schema')
  if (feature.lifecycle) out += `import { stateMachine } from '@astrale-os/sdk/state'\n`
  out += `\nimport { icons } from '../icons.js'\n`
  if (feature.guarded) out += `import { hasRole, roles } from '../people/roles.js'\n`
  if (feature.extendsDocument) out += `import { Document } from '../shared/index.js'\n`
  out += importLine(values, '../values.js')
  out += `import { mayRead${stem} } from './policies.js'\n\n`
  if (feature.lifecycle) {
    out +=
      `/** A ${camel}'s life: a draft is submitted for review, approved or sent back; done reopens. */\n` +
      `export const ${camel}Lifecycle = stateMachine({\n` +
      `  initial: 'draft',\n` +
      `  transitions: {\n` +
      `    draft: { submit: 'review', drop: 'closed' },\n` +
      `    review: { approve: 'done', reject: 'draft' },\n` +
      `    done: { reopen: 'review' },\n` +
      `    closed: {},\n` +
      `  },\n` +
      `})\n\n`
  }
  out +=
    `/** A ${camel} the business tracks, read by who answers for it. */\n` +
    `export const ${stem} = nodeClass({\n` +
    `  policies: {\n` +
    `    read: () => mayRead${stem},\n` +
    `    traverse: () => mayRead${stem},\n` +
    (feature.guarded ? `    update: ({ check, ref }) => check(hasRole, ref(roles.agent)),\n` : '') +
    `  },\n` +
    `  description: 'A ${camel} the business tracks.',\n` +
    `  icon: icons.${feature.icon},\n` +
    (feature.extendsDocument ? `  extends: [Document],\n` : '') +
    `  properties: {\n` +
    `    code: string,\n` +
    propertyLines(feature.mainProps, '    ') +
    (feature.lifecycle ? `    status: stateProperty(${camel}Lifecycle),\n` : '') +
    `  },\n` +
    `  methods: {\n` +
    `    approve: method({\n` +
    `      description: 'Approve this ${camel}, with a note.',\n` +
    `      auth: 'authorized',\n` +
    `      policy: true,\n` +
    `      input: valueSchema<{ note: string }>()({\n` +
    `        type: 'object',\n` +
    `        properties: { note: { type: 'string' } },\n` +
    `        required: ['note'],\n` +
    `      }),\n` +
    `      output: boolean,\n` +
    `    }),\n` +
    `    tally: method({\n` +
    `      description: 'Count the ${camel} records of one zone.',\n` +
    `      static: true,\n` +
    `      auth: 'authenticated',\n` +
    `      input: valueSchema<{ zone: string }>()({\n` +
    `        type: 'object',\n` +
    `        properties: { zone: { type: 'string' } },\n` +
    `        required: ['zone'],\n` +
    `      }),\n` +
    `      output: number,\n` +
    `    }),\n` +
    (feature.streams
      ? `    search: method({\n` +
        `      description: 'Find ${camel} records by code.',\n` +
        `      static: true,\n` +
        `      auth: 'anonymous',\n` +
        `      input: valueSchema<{ query: string; limit?: number }>()({\n` +
        `        type: 'object',\n` +
        `        properties: { query: { type: 'string' }, limit: { type: 'number' } },\n` +
        `        required: ['query'],\n` +
        `      }),\n` +
        `      output: output.stream(\n` +
        `        valueSchema<{ code: string }>()({\n` +
        `          type: 'object',\n` +
        `          properties: { code: { type: 'string' } },\n` +
        `          required: ['code'],\n` +
        `        }),\n` +
        `      ),\n` +
        `    }),\n`
      : '') +
    `  },\n` +
    `})\n\n` +
    `/** One line of a ${camel}. */\n` +
    `export const ${stem}Item = nodeClass({\n` +
    `  policies: { read: true },\n` +
    `  description: 'One line of a ${camel}.',\n` +
    `  icon: icons.product,\n` +
    `  properties: {\n` +
    `    label: string,\n` +
    propertyLines(feature.itemProps, '    ') +
    `  },\n` +
    `})\n\n` +
    `/** A note left on a ${camel}. */\n` +
    `export const ${stem}Note = nodeClass({\n` +
    `  policies: { read: true },\n` +
    `  description: 'A note left on a ${camel}.',\n` +
    `  icon: icons.message,\n` +
    `  properties: {\n` +
    `    body: string,\n` +
    `    author: string,\n` +
    propertyLines(feature.noteProps, '    ') +
    `  },\n` +
    `})\n\n` +
    `/** Copied as is by the Project Domains that relate to it. */\n` +
    zoneClass(feature, `${stem}Zone`)
  return out
}

function policiesFile(feature: Feature): string {
  const { stem, camel } = feature
  return (
    `import { policy } from '@astrale-os/sdk/schema'\n\n` +
    `import { ${stem}OwnedBy } from './edges.js'\n\n` +
    `/** Only who answers for a ${camel} reads it. */\n` +
    `export const mayRead${stem} = policy({\n` +
    `  description: 'The caller answers for this ${camel}.',\n` +
    `  match: ({ edge, subject, object }) =>\n` +
    `    edge({ source: object, class: () => ${stem}OwnedBy, target: subject }),\n` +
    `})\n`
  )
}

/** The Edge Classes of a feature, by name. */
function edgeNames(feature: Feature): string[] {
  const { stem } = feature
  return [
    `${stem}Contains`,
    `${stem}NoteOn`,
    `${stem}LocatedIn`,
    `${stem}OwnedBy`,
    `${stem}ForAccount`,
    ...(feature.previous ? [`${stem}Follows`] : []),
    ...feature.served.map((peer) => `${stem}ServedBy${peer.upper}`),
  ]
}

function edgesFile(feature: Feature): string {
  const { stem, camel, previous } = feature
  let out =
    `import { edgeClass, property } from '@astrale-os/sdk/schema'\n\n` +
    (previous ? `import { ${previous.stem} } from '../${previous.kebab}/nodes.js'\n` : '') +
    `import { Company, Person } from '../people/index.js'\n`
  for (const peer of feature.served) {
    out += `import { ${peer.upper}${peer.features[0]!.stem}Zone } from '../peers/${peer.id}.js'\n`
  }
  out +=
    `import { number } from '../values.js'\n` +
    `import { ${stem}, ${stem}Item, ${stem}Note, ${stem}Zone } from './nodes.js'\n\n` +
    `export const ${stem}Contains = edgeClass.directed({\n` +
    `  policies: { read: true },\n` +
    `  description: 'An item a ${camel} holds, and how many.',\n` +
    `  properties: { quantity: property(number, { required: false }) },\n` +
    `  source: { as: '${camel}', accepts: [${stem}], outgoing: '0..*' },\n` +
    `  target: { as: 'items', accepts: [${stem}Item], incoming: '0..1' },\n` +
    `})\n\n` +
    `export const ${stem}NoteOn = edgeClass.directed({\n` +
    `  policies: { read: true },\n` +
    `  source: { as: 'note', accepts: [${stem}Note], outgoing: '1' },\n` +
    `  target: { as: '${camel}', accepts: [${stem}], incoming: '0..*' },\n` +
    `})\n\n` +
    `export const ${stem}LocatedIn = edgeClass.directed({\n` +
    `  policies: { read: true },\n` +
    `  description: 'The zone a ${camel} sits in.',\n` +
    `  source: { as: '${camel}', accepts: [${stem}], outgoing: '0..1' },\n` +
    `  target: { as: 'zone', accepts: [${stem}Zone], incoming: '0..*' },\n` +
    `})\n\n` +
    `export const ${stem}OwnedBy = edgeClass.directed({\n` +
    `  policies: { read: true },\n` +
    `  description: 'Who answers for a ${camel}.',\n` +
    `  source: { as: '${camel}', accepts: [${stem}], outgoing: '1' },\n` +
    `  target: { as: 'owner', accepts: [Person], incoming: '0..*' },\n` +
    `})\n\n` +
    `export const ${stem}ForAccount = edgeClass.directed({\n` +
    `  policies: { read: true },\n` +
    `  source: { as: '${camel}', accepts: [${stem}], outgoing: '0..1' },\n` +
    `  target: { as: 'account', accepts: [Company], incoming: '0..*' },\n` +
    `})\n`
  if (previous) {
    out +=
      `\n/** A ${camel} follows on from a ${previous.camel}. */\n` +
      `export const ${stem}Follows = edgeClass.directed({\n` +
      `  policies: { read: true },\n` +
      `  source: { as: 'follower', accepts: [${stem}], outgoing: '0..*' },\n` +
      `  target: { as: 'follows', accepts: [${previous.stem}], incoming: '0..*' },\n` +
      `})\n`
  }
  for (const peer of feature.served) {
    const zone = `${peer.upper}${peer.features[0]!.stem}Zone`
    out +=
      `\n/** A relationship whose other end is a Class of the ${peer.upper} Domain. */\n` +
      `export const ${stem}ServedBy${peer.upper} = edgeClass.directed({\n` +
      `  policies: { read: true },\n` +
      `  source: { as: '${camel}Zone', accepts: [${stem}Zone], outgoing: '0..*' },\n` +
      `  target: { as: '${peer.id}Zone', accepts: [${zone}], incoming: '0..*' },\n` +
      `})\n`
  }
  return out
}

function functionsFile(feature: Feature): string {
  const { stem, camel } = feature
  const sdk = ['func', 'onSchedule', 'path', ...(feature.view ? ['output', 'valueSchema'] : [])]
  return (
    importLine(sdk, '@astrale-os/sdk/schema') +
    `import { z } from 'zod'\n\n` +
    importLine(['boolean', ...(feature.view ? ['string'] : [])], '../values.js') +
    `import { ${stem} } from './nodes.js'\n\n` +
    `/** Review one ${camel}, for a reason. */\n` +
    `export const review${stem} = func({\n` +
    `  description: 'Review one ${camel} and keep what the review found.',\n` +
    `  auth: 'authenticated',\n` +
    `  input: z.object({ ${camel}: path(${stem}), reason: z.string() }),\n` +
    `  output: boolean,\n` +
    `})\n\n` +
    `/** Pull the ${camel} zones from the field, on a schedule. */\n` +
    `export const sync${stem} = func({\n` +
    `  description: 'Pull the ${camel} zones recorded since the last sync.',\n` +
    `  auth: 'authorized',\n` +
    `  policy: false,\n` +
    `  input: z.object({}),\n` +
    `  output: boolean,\n` +
    `  execution: { durable: true },\n` +
    `  trigger: onSchedule({ cron: '${feature.cron}' }),\n` +
    `})\n` +
    (feature.view
      ? `\n/** Stream the ${camel} records of a period: no handler implements it yet. */\n` +
        `export const export${stem} = func({\n` +
        `  description: 'Stream the ${camel} records of a period.',\n` +
        `  auth: 'anonymous',\n` +
        `  input: valueSchema<{ period: string }>()({\n` +
        `    type: 'object',\n` +
        `    properties: { period: { type: 'string' } },\n` +
        `    required: ['period'],\n` +
        `  }),\n` +
        `  output: output.stream(string),\n` +
        `})\n`
      : '')
  )
}

function coreFile(feature: Feature): string {
  const { stem, camel } = feature
  const node = (side: string, region: string) =>
    `export const ${camel}${side} = core.node(${stem}Zone, {\n` +
    `  name: '${stem} ${side.toLowerCase()}',\n` +
    `  region: '${region}',\n` +
    requiredValues(feature.zoneProps, `${stem} ${side}`, '  ') +
    `})\n`
  return (
    `import { core } from '@astrale-os/sdk/schema'\n\n` +
    `import { ${stem}Zone } from './nodes.js'\n\n` +
    node('North', 'EU') +
    node('South', 'US')
  )
}

function peerFile(peer: DomainPlan): string {
  const feature = peer.features[0]!
  const name = `${peer.upper}${feature.stem}Zone`
  const sdk = [
    'defineSchema',
    'nodeClass',
    ...(usesProperty(feature.zoneProps) ? ['property'] : []),
  ]
  return (
    importLine(sdk, '@astrale-os/sdk/schema') +
    `\nimport { icons } from '../icons.js'\n` +
    importLine(valueImports(feature.zoneProps, ['string']), '../values.js') +
    `\n/** The ${peer.upper} Domain's ${feature.camel} zone, as this Domain relates to it. */\n` +
    zoneClass(feature, name) +
    `\nexport const ${peer.schemaName} = defineSchema('${peer.origin}', {\n` +
    `  name: 'Bench ${peer.upper}',\n` +
    `  classes: { ${feature.stem}Zone: ${name} },\n` +
    `})\n`
  )
}

// ── writing behavior source ──────────────────────────────────────────────────

/** The values a new main Node needs: its code, and each required property. */
function mainValues(feature: Feature, indent: string): string {
  return (
    `${indent}code: input.code,\n` +
    (feature.extendsDocument ? `${indent}reference: input.code,\n` : '') +
    requiredValues(feature.mainProps, feature.stem, indent)
  )
}

function mutationsFile(plan: DomainPlan, feature: Feature): string {
  const { stem, camel, kebab } = feature
  const settle = feature.lifecycle
    ? `    mutation.transition({\n` +
      `      node: input.${camel},\n` +
      `      class: ${stem},\n` +
      `      property: 'status',\n` +
      `      from: 'review',\n` +
      `      event: 'approve',\n` +
      `    })\n`
    : ''
  return (
    `import { defineMutation } from '@astrale-os/sdk/mutation'\n\n` +
    `/** Open a ${camel} with its first item, owned by a Person, in a zone. */\n` +
    `export const open${stem} = defineMutation()('${plan.id}.${kebab}.open', {\n` +
    `  build: (\n` +
    `    input,\n` +
    `    { ${stem}, ${stem}Item, ${stem}Contains, ${stem}LocatedIn, ${stem}OwnedBy },\n` +
    `    mutation,\n` +
    `  ) => {\n` +
    `    const ${camel} = mutation.createNode({\n` +
    `      as: '${camel}',\n` +
    `      class: ${stem},\n` +
    `      props: {\n` +
    mainValues(feature, '        ') +
    `      },\n` +
    `    })\n` +
    `    const item = mutation.createNode({\n` +
    `      as: 'item',\n` +
    `      class: ${stem}Item,\n` +
    `      props: {\n` +
    `        label: input.label,\n` +
    requiredValues(feature.itemProps, `${stem} item`, '        ') +
    `      },\n` +
    `    })\n` +
    `    mutation.createEdge({ class: ${stem}OwnedBy, source: ${camel}, target: input.owner })\n` +
    `    mutation.createEdge({ class: ${stem}LocatedIn, source: ${camel}, target: input.zone })\n` +
    `    mutation.createEdge({\n` +
    `      class: ${stem}Contains,\n` +
    `      source: ${camel},\n` +
    `      target: item,\n` +
    `      props: { quantity: 1 },\n` +
    `    })\n` +
    `  },\n` +
    `})\n\n` +
    `/** Record an approval of a ${camel}: a note on it${feature.lifecycle ? ', and its review done' : ''}. */\n` +
    `export const record${stem}Approval = defineMutation()('${plan.id}.${kebab}.approve', {\n` +
    `  build: (input, { ${stem}, ${stem}Note, ${stem}NoteOn }, mutation) => {\n` +
    `    mutation.expect.node({ node: input.${camel}, class: ${stem} })\n` +
    `    const note = mutation.createNode({\n` +
    `      as: 'note',\n` +
    `      class: ${stem}Note,\n` +
    `      props: {\n` +
    `        body: input.note,\n` +
    `        author: 'approver',\n` +
    requiredValues(feature.noteProps, `${stem} note`, '        ') +
    `      },\n` +
    `    })\n` +
    `    mutation.createEdge({ class: ${stem}NoteOn, source: note, target: input.${camel} })\n` +
    settle +
    `  },\n` +
    `})\n\n` +
    `/** Take one item off a ${camel}. */\n` +
    `export const remove${stem}Item = defineMutation()('${plan.id}.${kebab}.remove-item', {\n` +
    `  build: (input, { ${stem}Item }, mutation) => {\n` +
    `    mutation.expect.node({ node: input.item, class: ${stem}Item })\n` +
    `    mutation.deleteNode({ node: input.item, class: ${stem}Item })\n` +
    `  },\n` +
    `})\n`
  )
}

function queriesFile(plan: DomainPlan, feature: Feature): string {
  const { stem, camel, kebab } = feature
  return (
    `import type { NodeId } from '@astrale-os/sdk/graph/node'\n\n` +
    `import { defineQuery } from '@astrale-os/sdk/query'\n\n` +
    `import type { ${plan.schemaName} } from '../schema/index.js'\n\n` +
    `export interface ${stem}ByZoneInput {\n` +
    `  /** The zone the ${camel} records sit in. */\n` +
    `  readonly zone: NodeId\n` +
    `  /** Only the ${camel} of this code; every one when absent. */\n` +
    `  readonly code?: string\n` +
    `}\n\n` +
    `/** The ${camel} records of one zone, each with who answers for it and its account. */\n` +
    `export const ${camel}ByZone = defineQuery<${plan.schemaName}>()('${plan.id}.${kebab}.by-zone', {\n` +
    `  build: (input: ${stem}ByZoneInput, { ${stem} }) =>\n` +
    `    ${stem}.where((one) => [\n` +
    `      one.zone.is(input.zone),\n` +
    `      input.code !== undefined && one.code.eq(input.code),\n` +
    `    ])\n` +
    `      .with((one) => ({ owner: one.owner.get(), account: one.account.find() }))\n` +
    `      .all({ max: 200 }),\n` +
    `})\n\n` +
    `/** One ${camel} as its page shows it: its owner, its zone, its notes and its items. */\n` +
    `export const ${camel}Page = defineQuery<${plan.schemaName}>()('${plan.id}.${kebab}.page', {\n` +
    `  build: (${camel}: NodeId, { ${stem}, ${stem}NoteOn, ${stem}Contains }) =>\n` +
    `    ${stem}.with((one) => ({\n` +
    `      owner: one.owner.get(),\n` +
    `      zone: one.zone.find(),\n` +
    `      notes: one.via(${stem}NoteOn, { direction: 'incoming' }).all({ max: 100 }),\n` +
    `      items: one.via(${stem}Contains, { direction: 'outgoing' }).all({ max: 100 }),\n` +
    `    })).find(${camel}),\n` +
    `})\n\n` +
    `/** Every ${camel} zone, by name. */\n` +
    `export const ${camel}Zones = defineQuery<${plan.schemaName}>()('${plan.id}.${kebab}.zones', {\n` +
    `  build: (_: undefined, { ${stem}Zone }) =>\n` +
    `    ${stem}Zone.orderBy((zone) => zone.name.asc()).all({ max: 500 }),\n` +
    `})\n`
  )
}

function actionsFile(feature: Feature): string {
  const { stem, camel } = feature
  return (
    `import { defineAction } from '@astrale-os/sdk/action'\n` +
    `import { defineWorkflow } from '@astrale-os/sdk/workflow'\n` +
    `import { z } from 'zod'\n\n` +
    `import { record${stem}Approval } from '../mutations/${feature.kebab}.js'\n` +
    `import { ${camel}ByZone, ${camel}Zones } from '../queries/${feature.kebab}.js'\n\n` +
    `/** What approving refuses, in its caller's words. */\n` +
    `const refusals = {\n` +
    `  errors: {\n` +
    `    NOTE_REQUIRED: {\n` +
    `      family: 'VALIDATION_ERROR',\n` +
    `      message: 'An approval carries a note.',\n` +
    `      details: z.object({}),\n` +
    `    },\n` +
    `  },\n` +
    `} as const\n\n` +
    `/** Approve: announce it, then record the note in the graph, with the caller's rights. */\n` +
    `export const approve${stem} = defineAction()('${stem}.approve', refusals, async (context) => {\n` +
    `  if (context.input.note.trim() === '') throw context.error('NOTE_REQUIRED', {})\n` +
    `  await context.integrations.mail.send({ invoice: context.self })\n` +
    `  const approval = { ${camel}: context.self, note: context.input.note }\n` +
    `  return context.mutate(record${stem}Approval, approval, { as: 'caller' })\n` +
    `})\n\n` +
    `/** Tally: the ${camel} records of one zone, as the caller reads them. */\n` +
    `export const tally${stem} = defineAction()('${stem}.tally', async (context) => {\n` +
    `  const rows = await context.query(${camel}ByZone, { zone: context.input.zone }, { as: 'caller' })\n` +
    `  return rows.length\n` +
    `})\n\n` +
    `/** Review: book it, archive it, then note it, with the Domain's rights. */\n` +
    `export const review${stem} = defineAction()('review${stem}', async (context) => {\n` +
    `  await context.integrations.ledger.record({ invoice: context.input.${camel}, amount: 0 })\n` +
    `  await context.integrations.archive.keep({ invoice: context.input.${camel} })\n` +
    `  const review = { ${camel}: context.input.${camel}, note: context.input.reason }\n` +
    `  return context.mutate(record${stem}Approval, review, { as: 'executor' })\n` +
    `})\n\n` +
    `/** Sync: read every zone in one journaled Step, as the Domain. */\n` +
    `export const sync${stem} = defineWorkflow()('sync${stem}', async ({ step }) => {\n` +
    `  await step.query('zones', ${camel}Zones, undefined, { as: 'executor' })\n` +
    `  return true\n` +
    `})\n`
  )
}

function pageFile(plan: DomainPlan, feature: Feature): string {
  const { stem, camel } = feature
  return (
    `import type { NodeId } from '@astrale-os/sdk/graph/node'\n\n` +
    `import { useDomain, useMutation, useQuery } from '@astrale-os/shell-react'\n\n` +
    `import { ${camel}ByZone } from '../../../queries/${feature.kebab}.js'\n` +
    `import { ${plan.schemaName} } from '../../../schema/index.js'\n\n` +
    `/** The ${camel} records of one zone, and one to approve. */\n` +
    `export function ${stem}Board({ zone, ${camel} }: { zone: NodeId; ${camel}: NodeId }) {\n` +
    `  const rows = useQuery(${camel}ByZone, { zone })\n` +
    `  const { ${stem} } = useDomain(${plan.schemaName}).domain.classes\n` +
    `  const approve = useMutation(${stem}.methods.approve)\n` +
    `  return (\n` +
    `    <section>\n` +
    `      <p>{rows.data?.length ?? 0} ${camel} records</p>\n` +
    `      <button onClick={() => approve.run(${camel}, { note: 'Approved' })}>Approve</button>\n` +
    `    </section>\n` +
    `  )\n` +
    `}\n`
  )
}

function datasetFile(plan: DomainPlan, feature: Feature): string {
  const { stem, camel, kebab } = feature
  return (
    `import { defineDataset } from '@astrale-os/sdk/testing'\n\n` +
    `import { ${plan.schemaName} } from '../../schema/index.js'\n\n` +
    `/** One ${camel} in one zone, owned by one person. */\n` +
    `export default defineDataset(${plan.schemaName}, {\n` +
    `  id: '${kebab}-desk',\n` +
    `  title: '${stem} desk',\n` +
    `  description: 'One ${camel} in one zone, owned by Ann.',\n` +
    `  graph({ classes, node, edge }) {\n` +
    `    const ann = node(classes.Person, {\n` +
    `      id: 'ann',\n` +
    `      props: { displayName: 'Ann', fullName: 'Ann Lee' },\n` +
    `    })\n` +
    `    const zone = node(classes.${stem}Zone, {\n` +
    `      id: 'zone',\n` +
    `      props: {\n` +
    `        name: 'Main',\n` +
    `        region: 'EU',\n` +
    requiredValues(feature.zoneProps, 'Main', '        ') +
    `      },\n` +
    `    })\n` +
    `    const ${camel} = node(classes.${stem}, {\n` +
    `      id: '${kebab}-1',\n` +
    `      props: {\n` +
    `        code: '${kebab.toUpperCase()}-1',\n` +
    (feature.extendsDocument ? `        reference: '${kebab.toUpperCase()}-1',\n` : '') +
    requiredValues(feature.mainProps, stem, '        ') +
    `      },\n` +
    `    })\n` +
    `    edge(classes.${stem}OwnedBy, ${camel}, ann)\n` +
    `    edge(classes.${stem}LocatedIn, ${camel}, zone)\n` +
    `  },\n` +
    `})\n`
  )
}

// ── the copied fixture ───────────────────────────────────────────────────────

/** `text` with the one `from` replaced; throws when the fixture no longer holds it once. */
function replaceOnce(text: string, from: string, to: string, file: string): string {
  const at = text.indexOf(from)
  if (at < 0 || text.indexOf(from, at + 1) >= 0) {
    throw new Error(`${file}: expected exactly one ${JSON.stringify(from)} in the fixture`)
  }
  return text.slice(0, at) + to + text.slice(at + from.length)
}

/** `text` with `lines` inserted after its last import declaration. */
function afterImports(text: string, lines: string, file: string): string {
  let end = -1
  for (const match of text.matchAll(/^import\b[^;]*?'[^'\n]*'[ \t]*\n/gmu)) {
    end = match.index + match[0].length
  }
  if (end < 0) throw new Error(`${file}: the fixture has no import declaration`)
  return text.slice(0, end) + lines + text.slice(end)
}

/** The fixture's files, from its folder, its nested Domains and `SKIPPED` aside. */
function fixtureFiles(directory = FIXTURE): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    const local = relative(FIXTURE, path).split('\\').join('/')
    if (SKIPPED.has(entry.name) || SKIPPED.has(local)) continue
    if (entry.isDirectory()) {
      if (!existsSync(join(path, 'astrale.config.ts'))) files.push(...fixtureFiles(path))
    } else if (entry.isFile()) {
      files.push(local)
    }
  }
  return files.sort()
}

/** A fixture file as the Domain `plan` holds it. */
function adapt(plan: DomainPlan, file: string, text: string): string {
  const features = plan.features
  let out = text.replaceAll('StudioE2ESchema', plan.schemaName)
  switch (file) {
    case 'package.json': {
      const manifest = JSON.parse(out) as Record<string, unknown>
      return `${JSON.stringify({ ...manifest, name: `@astrale-bench/${plan.id}` }, null, 2)}\n`
    }
    case 'astrale.config.ts': {
      const datasets = features
        .filter((feature) => feature.dataset)
        .map((feature) => `, dataset('./tests/datasets/${feature.kebab}.ts')`)
        .join('')
      return replaceOnce(out, ", dataset('./tests/datasets/broken.ts')", datasets, file)
    }
    case 'schema/external.ts':
      out = replaceOnce(
        out,
        "'payments.studio-demo.astrale.ai'",
        `'payments.${ORIGIN_SUFFIX}'`,
        file,
      )
      return replaceOnce(out, "name: 'Test Domain'", "name: 'Payments'", file)
    case 'schema/index.ts':
      return schemaIndex(plan, out, file)
    case 'runtime.ts': {
      const imports = features
        .map((f) =>
          importLine(
            [`approve${f.stem}`, `review${f.stem}`, `sync${f.stem}`, `tally${f.stem}`],
            `./actions/${f.kebab}.js`,
          ),
        )
        .join('')
      const handlers = features.flatMap((f) => [
        `approve${f.stem}`,
        `tally${f.stem}`,
        `review${f.stem}`,
        `sync${f.stem}`,
      ])
      out = afterImports(out, imports, file)
      return handlers.length === 0
        ? out
        : replaceOnce(
            out,
            'functions: [',
            `functions: [\n    ${handlers.join(',\n    ')},\n    `,
            file,
          )
    }
    case 'frontend/src/main.tsx':
      return features.length === 0 ? out : afterImports(out, `import './pages/index.js'\n`, file)
    default:
      return out
  }
}

function schemaIndex(plan: DomainPlan, text: string, file: string): string {
  let out = replaceOnce(text, "'crm.studio-demo.astrale.ai'", `'${plan.origin}'`, file)
  out = replaceOnce(out, "name: 'Test Domain'", `name: 'Bench ${plan.upper}'`, file)
  const features = plan.features
  if (features.length === 0) return out
  // edges first: their module reads the Node Classes at once, the Node Classes read theirs lazily
  let imports = ''
  for (const peer of plan.peers)
    imports += `import { ${peer.schemaName} } from './peers/${peer.id}.js'\n`
  for (const f of features) {
    const s = f.stem
    imports +=
      importLine(edgeNames(f), `./${f.kebab}/edges.js`) +
      importLine([s, `${s}Item`, `${s}Note`, `${s}Zone`], `./${f.kebab}/nodes.js`) +
      importLine([`mayRead${s}`], `./${f.kebab}/policies.js`) +
      importLine(
        [`review${s}`, `sync${s}`, ...(f.view ? [`export${s}`] : [])],
        `./${f.kebab}/functions.js`,
      ) +
      importLine([`${f.camel}North`, `${f.camel}South`], `./${f.kebab}/core.js`)
  }
  out = afterImports(out, imports, file)
  const list = (names: readonly string[], indent: string) =>
    names.map((name) => `\n${indent}${name},`).join('')
  const classes = features.flatMap((f) => [
    f.stem,
    `${f.stem}Item`,
    `${f.stem}Note`,
    `${f.stem}Zone`,
    ...edgeNames(f),
  ])
  const functions = features.flatMap((f) => [
    `review${f.stem}`,
    `sync${f.stem}`,
    ...(f.view ? [`export${f.stem}`] : []),
  ])
  const views = features
    .filter((f) => f.view)
    .map((f) => `${f.camel}Board: view({ description: 'The ${f.camel} board.' })`)
  const core = features.flatMap((f) => [
    `'${f.kebab}-north': ${f.camel}North`,
    `'${f.kebab}-south': ${f.camel}South`,
  ])
  if (plan.peers.length > 0) {
    const peers = plan.peers.map((peer) => `${peer.id}: ${peer.schemaName}`).join(', ')
    out = replaceOnce(out, 'payments: PaymentsSchema', `payments: PaymentsSchema, ${peers}`, file)
  }
  out = replaceOnce(out, 'classes: {', `classes: {${list(classes, '    ')}`, file)
  out = replaceOnce(out, 'functions: {', `functions: {${list(functions, '    ')}`, file)
  out = replaceOnce(out, 'views: {', `views: {${list(views, '    ')}`, file)
  out = replaceOnce(
    out,
    'policies: {',
    `policies: {${list(
      features.map((f) => `mayRead${f.stem}`),
      '    ',
    )}`,
    file,
  )
  return replaceOnce(out, 'nodes: {', `nodes: {${list(core, '      ')}`, file)
}

// ── the Project ──────────────────────────────────────────────────────────────

/** The files of one Domain, by path from its folder. */
function domainFiles(plan: DomainPlan, fixture: ReadonlyMap<string, string>): Map<string, string> {
  const files = new Map<string, string>()
  for (const [file, text] of fixture) files.set(file, adapt(plan, file, text))
  for (const peer of plan.peers) files.set(`schema/peers/${peer.id}.ts`, peerFile(peer))
  for (const feature of plan.features) {
    const dir = `schema/${feature.kebab}`
    files.set(`${dir}/nodes.ts`, nodesFile(feature))
    files.set(`${dir}/edges.ts`, edgesFile(feature))
    files.set(`${dir}/policies.ts`, policiesFile(feature))
    files.set(`${dir}/functions.ts`, functionsFile(feature))
    files.set(`${dir}/core.ts`, coreFile(feature))
    files.set(`mutations/${feature.kebab}.ts`, mutationsFile(plan, feature))
    files.set(`queries/${feature.kebab}.ts`, queriesFile(plan, feature))
    files.set(`actions/${feature.kebab}.ts`, actionsFile(feature))
    files.set(`frontend/src/pages/${feature.kebab}.tsx`, pageFile(plan, feature))
    if (feature.dataset) {
      files.set(`tests/datasets/${feature.kebab}.ts`, datasetFile(plan, feature))
    }
  }
  if (plan.features.length > 0) {
    files.set(
      'frontend/src/pages/index.ts',
      plan.features.map((f) => `export { ${f.stem}Board } from './${f.kebab}.js'\n`).join(''),
    )
  }
  return files
}

/** Where each linked package really is: the fixture's own install. */
function linkedPackages(): Map<string, string> {
  const links = new Map<string, string>()
  for (const name of PACKAGES) {
    const path = join(FIXTURE, 'node_modules', name)
    if (!existsSync(path)) {
      throw new Error(`${path} is missing: run \`pnpm install\` in the repository first`)
    }
    links.set(name, realpathSync(path))
  }
  return links
}

function markerText(options: ProjectOptions): string {
  const { domains, scale } = options
  return `${JSON.stringify({ generator: GENERATOR, domains, scale }, null, 2)}\n`
}

/** Was this folder written by this generator? */
function isGenerated(dir: string): boolean {
  try {
    const marker = JSON.parse(readFileSync(join(dir, MARKER), 'utf8')) as { generator?: unknown }
    return marker.generator === GENERATOR
  } catch {
    return false
  }
}

/** An empty `dir` to write in: created, or emptied when this generator wrote it; else throws. */
function prepare(dir: string): void {
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) throw new Error(`${dir} is not a directory`)
    if (readdirSync(dir).length > 0) {
      if (!isGenerated(dir)) {
        throw new Error(`${dir} is not empty and holds no ${MARKER}: refusing to wipe it`)
      }
      rmSync(dir, { recursive: true, force: true })
    }
  }
  mkdirSync(dir, { recursive: true })
}

function check(options: ProjectOptions): void {
  const { domains, scale } = options
  if (!Number.isInteger(domains) || domains < 1 || domains > 999) {
    throw new Error(`domains must be an integer from 1 to 999, not ${domains}`)
  }
  if (!Number.isInteger(scale) || scale < 0 || scale > 64) {
    throw new Error(`scale must be an integer from 0 to 64, not ${scale}`)
  }
}

export function generateProject(options: ProjectOptions): GeneratedProject {
  check(options)
  const dir = resolve(options.dir)
  const links = linkedPackages()
  const fixture = new Map(
    fixtureFiles().map((file) => [file, readFileSync(join(FIXTURE, file), 'utf8')] as const),
  )
  prepare(dir)
  writeFileSync(join(dir, MARKER), markerText(options))
  const domains: GeneratedDomain[] = []
  let total = 0
  for (const domain of plan(options.domains, options.scale)) {
    const root = join(dir, domain.id)
    const files = domainFiles(domain, fixture)
    for (const [file, text] of files) {
      const path = join(root, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text)
    }
    for (const [name, target] of links) {
      const path = join(root, 'node_modules', name)
      mkdirSync(dirname(path), { recursive: true })
      symlinkSync(target, path, 'dir')
    }
    total += files.size
    domains.push({
      id: domain.id,
      root,
      origin: domain.origin,
      packageName: `@astrale-bench/${domain.id}`,
      features: domain.features.length,
      peers: domain.peers.map((peer) => peer.id),
      files: files.size,
    })
  }
  return { dir, domains, files: total }
}

// ── the CLI ──────────────────────────────────────────────────────────────────

function parseArguments(argv: readonly string[]): ProjectOptions {
  let dir: string | undefined
  const numbers = { domains: 24, scale: 4 }
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i]!
    const name = argument.replace(/^--/u, '')
    if (argument.startsWith('--') && (name === 'domains' || name === 'scale')) {
      const value = Number(argv[++i])
      if (!Number.isInteger(value)) throw new Error(`${argument} takes an integer`)
      numbers[name] = value
    } else if (!argument.startsWith('--') && dir === undefined) {
      dir = argument
    } else {
      throw new Error(`unexpected argument ${argument}`)
    }
  }
  if (dir === undefined) {
    throw new Error('usage: bun studio/bench/fixture.ts <outDir> [--domains 24] [--scale 4]')
  }
  return { dir, ...numbers }
}

if (import.meta.main) {
  try {
    const options = parseArguments(process.argv.slice(2))
    const project = generateProject(options)
    const files = project.domains.map((domain) => domain.files)
    console.log(
      JSON.stringify({
        dir: project.dir,
        domains: project.domains.length,
        scale: options.scale,
        features: featureCount(options.scale),
        files: project.files,
        filesPerDomain: { min: Math.min(...files), max: Math.max(...files) },
        dependencies: project.domains.reduce((sum, domain) => sum + domain.peers.length, 0),
      }),
    )
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
