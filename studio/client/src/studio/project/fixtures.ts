/**
 * Everything the v2 Project prototype shows that no backend answers yet, in this one module, so
 * each piece can be replaced by a real read:
 *
 * - `dataOf`, `classDataOf`: how much data an installed Domain holds (Live).
 * - `PEOPLE`: who Live can be viewed as.
 * - `GENERATED_SHAPES`, `SIZES`: the Datasets the dataset generation draws (a Shape: counts against
 *   a size, ratios between Classes, biases in how values fall), which Studio does not read yet.
 * - `seedOf`: which Dataset an instance started from, and whether its data moved since: no
 *   backend records either.
 * - `simulate`: what Publish, Reset, Import and the New Project dialogs do: wait, and change nothing.
 * - `SAMPLE_PROJECTS`, `recentFacts`: the Projects home beyond the Project that is open.
 * - `withSample`: an opt-in set of Draft changes (`?sample=1`, off with `?sample=0`), to see the
 *   states the folder does not happen to be in. `withPublished`: what Publish was pressed for,
 *   until the page is reloaded.
 */

import type { Bump, ChangeReport, PublicationChange } from '@shared/contracts/versions'

import { type DomainFacts, ready, valueOf } from '../workspace/facts'

/** A stable number for a text, so a fixture answers the same on every read. */
function seed(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

// ─── Live ────────────────────────────────────────────────────────────────────

/** Someone Live can be viewed as. */
export interface Person {
  id: string
  name: string
  role: string
  /** how much of the data they see, for the counts to move */
  sees: number
}

export const PEOPLE: readonly Person[] = [
  { id: 'maya', name: 'Maya', role: 'Administrator', sees: 1 },
  { id: 'theo', name: 'Theo', role: 'Member', sees: 0.4 },
  { id: 'anyone', name: 'Anyone', role: 'Not signed in', sees: 0.05 },
]

export const personOf = (id: string | undefined): Person | undefined =>
  PEOPLE.find((person) => person.id === id)

/** How many Nodes an installed Domain holds on an instance, as `viewer` sees them. */
export function dataOf(instance: string, origin: string, viewer?: string): number {
  const draw = seed(`${instance}/${origin}`)
  const whole = draw % 5 === 0 ? (draw % 9) + 1 : (draw % 900) + 12
  return Math.round(whole * (personOf(viewer)?.sees ?? 1))
}

/** The same count, shared out among a Domain's Classes. */
export function classDataOf(total: number, classes: readonly string[]): [string, number][] {
  const weights = classes.map((name) => (seed(name) % 100) + 1)
  const sum = weights.reduce((all, weight) => all + weight, 0)
  const shares = classes
    .map((name, index): [string, number] => [name, Math.floor((total * weights[index]!) / sum)])
    .sort((left, right) => right[1] - left[1])
  // what rounding left over is the largest one's, so the shares add up
  const [most] = shares
  if (most) most[1] += total - shares.reduce((all, [, count]) => all + count, 0)
  return shares
}

// ─── Datasets on an instance ─────────────────────────────────────────────────

/**
 * A Shape the dataset generation draws from: how many of each Class against a size, the ratios
 * between Classes, the biases in how values fall. Drawn at a size, it is a Dataset.
 */
export interface GeneratedShape {
  id: string
  name: string
  counts: number
  ratios: number
  biases: number
}

export const GENERATED_SHAPES: readonly GeneratedShape[] = [
  { id: 'even', name: 'Even spread', counts: 4, ratios: 2, biases: 0 },
  { id: 'long-tail', name: 'Long tail', counts: 4, ratios: 3, biases: 2 },
  { id: 'few-large', name: 'A few large accounts', counts: 3, ratios: 2, biases: 3 },
]

/** The sizes a generated Dataset is drawn at, in Nodes. */
export const SIZES = [1_000, 10_000, 100_000] as const

/** What an instance started from, and whether its data moved since. */
export type Seed = { modified: boolean } & (
  | { kind: 'static'; label: string; origin?: string }
  | { kind: 'dynamic'; label: string; size: number }
  | { kind: 'empty' }
)

/** The Dataset an instance started from, until Import or Reset says otherwise. */
export function seedOf(instance: string): Seed {
  const draw = seed(`seed/${instance}`)
  const modified = draw % 3 !== 0
  if (draw % 4 === 0) return { kind: 'empty', modified }
  if (draw % 2 === 0) {
    const shape = GENERATED_SHAPES[(draw >>> 2) % GENERATED_SHAPES.length]!
    return {
      kind: 'dynamic',
      label: shape.name,
      size: SIZES[(draw >>> 4) % SIZES.length]!,
      modified,
    }
  }
  return { kind: 'static', label: 'Seed data', modified }
}

/** Stands for an action no backend answers yet: it waits, and changes nothing. */
export const simulate = (ms = 900): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

// ─── Projects home ───────────────────────────────────────────────────────────

export interface ProjectEntry {
  name: string
  /** the Domains it holds, by origin */
  domains: readonly string[]
  toPublish: number
}

/** Domains the open Project is likely to have read the icons of, for the rows to look like rows. */
const FAMILIAR = ['issues', 'product', 'services', 'integrations', 'ai-gateway', 'changelog'].map(
  (name) => `${name}.astrale.ai`,
)

export const SAMPLE_PROJECTS: readonly ProjectEntry[] = [
  { name: 'field-service', domains: FAMILIAR.slice(0, 4), toPublish: 2 },
  { name: 'playground', domains: FAMILIAR.slice(4, 5), toPublish: 0 },
]

/** What a folder read lately holds: its name is real, the rest is not read yet. */
export function recentFacts(root: string): Omit<ProjectEntry, 'name'> {
  const draw = seed(root)
  return { domains: FAMILIAR.slice(0, (draw % 4) + 1), toPublish: draw % 3 }
}

// ─── Draft states the folder is not in ───────────────────────────────────────

const SAMPLE_KEY = 'studio.project.sample'

function readSample(): boolean {
  try {
    const asked = new URLSearchParams(window.location.search).get('sample')
    if (asked !== null) localStorage.setItem(SAMPLE_KEY, asked === '0' ? '' : '1')
    return Boolean(localStorage.getItem(SAMPLE_KEY))
  } catch {
    return false
  }
}

/** Whether the sample Draft is shown; asked for in the address. */
export const SAMPLE = readSample()

export function leaveSample() {
  try {
    localStorage.removeItem(SAMPLE_KEY)
  } catch {
    // nothing was kept
  }
  window.location.assign('/workspace')
}

type Sampled = [path: string, state: PublicationChange['state'], facet: string, bump: Bump]

const SAMPLE_CHANGES: readonly (readonly Sampled[])[] = [
  // one Domain much changed, two a little, the rest equal
  [
    ['class.Deployment', 'added', 'class.composition', 'minor'],
    ['class.Deployment.property.startedAt', 'added', 'property', 'minor'],
    ['class.Deployment.property.status', 'added', 'property', 'minor'],
    ['class.Service.property.region', 'changed', 'property', 'patch'],
    ['class.Service.property.owner', 'added', 'property', 'minor'],
    ['class.Service.method.restart', 'changed', 'method.signature', 'minor'],
    ['class.Secret.property.hint', 'missing', 'property', 'major'],
    ['function.rollback', 'missing', 'function.existence', 'major'],
    ['policy.OwnService', 'changed', 'policy', 'patch'],
  ],
  [
    ['class.Connection.property.expiresAt', 'added', 'property', 'minor'],
    ['function.refresh', 'added', 'function.existence', 'minor'],
  ],
  [['class.Model.property.price', 'changed', 'property', 'patch']],
]

const bumped = (version: string, bump: Bump): string => {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number)
  // under 0.x the platform reads a major as a minor
  if (bump !== 'patch') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

function report(
  domain: DomainFacts,
  baseline: string,
  changes: readonly Sampled[],
): ChangeReport | undefined {
  const local = valueOf(domain.local)
  const origin = local?.origin ?? domain.summary.origin
  const level = (['major', 'minor', 'patch'] as const).find((bump) =>
    changes.some((change) => change[3] === bump),
  )
  return {
    look: 'sample',
    origin,
    declared: level ? bumped(baseline, level) : baseline,
    published: level === undefined,
    registry: 'read',
    baseline,
    ...(level ? { level } : {}),
    accepted: true,
    changes: changes.map(([path, state, facet, bump]) => ({
      subject: `${origin}:${path}`,
      facet,
      state,
      bump,
      reason:
        state === 'missing'
          ? 'unsatisfied-requirement'
          : state === 'added'
            ? 'addition'
            : 'other-change',
    })),
    revision: local?.revision ?? ('' as ChangeReport['revision']),
    judgedAt: new Date(0).toISOString(),
    notes: [],
  }
}

const answered = (domain: DomainFacts, value: ChangeReport | undefined): DomainFacts =>
  value === undefined
    ? domain
    : {
        ...domain,
        changes: ready({ status: 'ok', value, readAt: value.judgedAt }),
      }

/** The Domains as if some were published and changed since; three keep their real standing. */
export function withSample(domains: readonly DomainFacts[]): readonly DomainFacts[] {
  if (!SAMPLE) return domains
  const order = ['services', 'integrations', 'ai-gateway', 'product']
  return domains.map((domain) => {
    const at = order.findIndex((name) => domain.summary.origin.startsWith(`${name}.`))
    if (at < 0) return domain
    const version = valueOf(domain.local)?.declared ?? '0.1.0'
    return answered(domain, report(domain, version, SAMPLE_CHANGES[at] ?? []))
  })
}

/** The Domains as if the versions Publish was pressed for were in the registry. */
export function withPublished(
  domains: readonly DomainFacts[],
  published: Readonly<Record<string, string>>,
): readonly DomainFacts[] {
  if (Object.keys(published).length === 0) return domains
  return domains.map((domain) => {
    const version = published[domain.summary.id]
    return version === undefined ? domain : answered(domain, report(domain, version, []))
  })
}
