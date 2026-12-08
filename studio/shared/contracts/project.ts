/**
 * The Project's contracts and its persisted state.
 *
 * This module owns the JSON shapes written below `.domain-studio/`, the machine-side
 * UI state for one scanned Project folder, and the Domain summaries derived around them.
 * Server stores consume these types; they do not redeclare persisted state.
 */

import type { DependencyState } from './dependencies'

import { PUBLISHED_DOMAIN_PREFIX, publicationOf, type PublicationAddress } from './versions'

/** A kernel instance the CLI knows about (a local bookmark or an admin-managed one). */
export interface InstanceInfo {
  name: string
  url: string
  active: boolean
  kind: 'bookmark' | 'managed'
  /**
   * The user owns the Admin Instance behind this entry, in the Admin sense: the Admin Policy
   * `OwnInstanceOrAdministerAdminInstance`. Studio works only with owned instances; the others
   * stay listed, but cannot be selected.
   */
  owned: boolean
  /** Why an entry is not owned, shown beside it: `Not owner`, `Not an Admin instance`, … */
  reason?: string
  /**
   * Whether the user holds its root identity, which Live needs to view it as anyone. Absent when
   * it is not known: a listing cut short gives no issuer to check it against.
   */
  root?: RootAccess
}

/**
 * Root access to an instance: a local key that signs as the instance's issuer (`astrale instance
 * root import`), proven when the instance still publishes that key.
 */
export type RootAccess =
  | { status: 'proven'; identity: string }
  /** a local root key the instance could not be checked against, or no longer publishes */
  | { status: 'unproven'; reason: string }
  | { status: 'none' }

/** Global (NOT per-domain) — the CLI's instances + which is active. Source of truth: `astrale instance list`. */
export interface InstancesState {
  active: string | null
  instances: InstanceInfo[]
  /**
   * Why the instances could not all be listed, when Admin's listing failed or timed out: those
   * listed are the bookmarks alone, and an instance left out is not known not to be there.
   */
  unlisted?: string
}

/** One Domain installed on an instance, as `astrale domain list -i <instance> --json` names it. */
export interface InstanceDomain {
  origin: string
  /** The registry version of the installed release, when one names it. */
  version?: string
  /** The Schema revision it runs, as the instance's Kernel pins it. */
  revision?: string
  /** The deployment's printed name: the version, a preview name, `local` or `unknown`. */
  name: string
  /** The deployment URL; absent for a local install. */
  url?: string
  /** The highest stable version above the installed one, when one is known. */
  available?: string
}

/** What runs on one instance, or why it could not be read. */
export interface InstanceDomains {
  ok: boolean
  domains: InstanceDomain[]
  /**
   * The listing may leave Domains out (the Kernel lists only what a deployment pins): one it does
   * not name may still run there, so it is not listed, never not installed.
   */
  partial?: boolean
  error?: string
}

/**
 * What Live's Overview draws of one Domain an instance runs, read from the Schema it runs there,
 * never from the Project's code.
 */
export interface InstanceMapDomain {
  origin: string
  /** the Domains its Schema depends on, under their aliases; unknown where its Schema was not read */
  dependencies?: { alias: string; origin: string }[]
  /** its icon as SVG: its Schema's, else the logo its release carries */
  icon?: string
}

/** The Domains an instance runs and what each depends on, or why they could not be read. */
export type InstanceMap = { ok: true; domains: InstanceMapDomain[] } | { ok: false; domains: [] }

/** What `Schedule.status` reports of one Schedule (ADR-10): its definition and firing state. */
export interface ScheduleStatus {
  /** Declared by its Domain's Release, as opposed to created at runtime by `Function.schedule`. */
  declared: boolean
  /** The canonical calendar as one cron text. */
  cron: string
  timezone: string
  overlap: 'skip' | 'allow'
  /** Seconds a tick may still start late; absent means no limit. */
  maxDelay?: number
  state: 'active' | 'paused' | 'blocked'
  /** Why a blocked Schedule acts as nobody: its Function or its creator is gone. */
  blocked?: string
  /** The next instant due, ISO 8601; absent until the Kernel derived its ledger row. */
  next?: string
  /** The last instant decided (fired, skipped, missed or refused), ISO 8601. */
  cursor?: string
  pausedAt?: string
  /** The Execution of its last started tick. */
  lastExecution?: string
  missed: number
  skipped: number
  refused: number
}

/** One Schedule of an installed Domain: a `K.Schedule` linked to its Function by `schedule_of`. */
export interface InstanceSchedule {
  id: string
  name: string
  /** The callable it starts: a Function's name, or `Class.method` for a static Method. */
  callable: string
  /** The Path a run-now call addresses; absent when the callable's member was not readable. */
  call?: string
  /** The input every tick records; run now sends the same. */
  input: unknown
  status?: ScheduleStatus
  /** Why `Schedule.status` could not be read. */
  error?: string
}

/** The Schedules of one Domain on one instance, or why they could not be read. */
export interface InstanceSchedules {
  ok: boolean
  schedules: InstanceSchedule[]
  error?: string
}

export type ScheduleAction = 'pause' | 'resume'

/** The answer of `Schedule.pause` or `Schedule.resume`: the Schedule's status after it. */
export interface ScheduleActionResult {
  ok: boolean
  status?: ScheduleStatus
  error?: string
}

/** The answer of a run-now call: the Execution it started. */
export interface ScheduleRunResult {
  ok: boolean
  execution?: string
  error?: string
}

export type ThreadRole = 'user' | 'author'
export type ThreadEntryType = 'text' | 'choice'

export interface ThreadEntry {
  id: string
  role: ThreadRole
  type: ThreadEntryType
  text: string
  options?: string[]
  answer?: string | null
}

export type AnchorKind = 'schema' | 'section' | 'file'

export interface AnchorRef {
  ref: string
  kind: AnchorKind
  file?: string
  startLine?: number
  endLine?: number
  label?: string
}

export interface Comment {
  id: string
  /** annotate-compatible: array of string excerpts */
  anchors: string[]
  /** studio-only, index-aligned to `anchors` */
  anchorRefs: AnchorRef[]
  status: 'open' | 'closed'
  closeNote?: string
  thread: ThreadEntry[]
  createdAt: string
  /** derived: a thread whose first entry is role:'author' is a question */
  kind: 'comment' | 'question'
  /** set when the anchor ref no longer resolves against the current schema */
  orphaned?: boolean
}

export interface CommentStore {
  /** Historical annotate wire key; contains Studio's render fingerprint. */
  schemaVersion: string
  comments: Comment[]
}

export interface MergeResult {
  merged: number
  closed: number
  unknownIds: string[]
  schemaMismatch: boolean
  pastedSchemaVersion?: string
}

export interface ContextItem {
  id: string
  bucket: 'user' | 'auto'
  title: string
  body: string
  source?: string
  updatedAt: string
  /** auto items: included in the copy payload only when true */
  includeInHandoff?: boolean
  freshness?: string
}

export interface ContextStore {
  user: ContextItem[]
  auto: ContextItem[]
}

/** A document the user drops in as context for the AI agent. */
export interface DocMeta {
  id: string
  name: string
  type: string
  size: number
  addedAt: string
  updatedAt?: string
  /** relative path under the dotted folder (server-side) */
  stored: string
}

/** A domain in the catalog — local to this workspace, a faked external service, or the kernel. */
export interface DomainCatalogEntry {
  origin: string
  name: string
  kind: 'kernel' | 'local' | 'external'
  description: string
  /** raw lucide-style SVG icon (stroke="currentColor") */
  icon: string
}

export interface DomainSummary {
  id: string
  /** the origin its code declares; its directory's name until that is read (`originUnknown`) */
  origin: string
  /**
   * Studio could not read the origin its code declares: `origin` is its directory's name, and
   * whether an instance runs it is unknown, never not installed.
   */
  originUnknown?: true
  path: string
  schemaDir: string
  /**
   * Whether its packages are installed as its lockfile pins them. Null for what has nothing on
   * disk to install: the Kernel, a Publication.
   */
  dependencies: DependencyState | null
  configFile: string
}

/** Machine-side work-panel placement for one scanned workspace. */
export interface ProjectPanelUiState {
  open: boolean
  tab: 'agent' | 'comments'
  side: 'left' | 'right' | 'bottom'
  size: number
  /** Width of the centred bottom dock; it grows on both sides and stays centred. */
  dockWidth: number
  /** Height of the conversation the bottom dock opens above its composer. */
  dockHeight: number
}

/** Machine-side placement of the domains/modules rail. */
export interface ProjectRailUiState {
  width: number
  collapsed: boolean
}

/**
 * UI state belongs to the machine, but is isolated by scanned workspace. It is
 * deliberately not written into any domain: domains only own domain artifacts.
 */
/** What the workspace's UI state may hold: a patch past one is refused (413). */
export const PROJECT_UI_LIMITS = {
  /** the reader Domain's id, in characters */
  readerDomainId: 512,
} as const

export interface ProjectUiState {
  version: 1
  /**
   * The Project this state is of, as the server answers it. A page sends it back with what it
   * saves: one left open on a folder the Studio no longer reads writes nothing into another's.
   */
  project?: string
  /** The Domain the Schema and the Data level read; this is not an active domain. */
  readerDomainId?: string
  /** How relationship edges are drawn across the workspace canvases. */
  edgeStyle: 'curved' | 'orthogonal'
  /** Width of the shared right-hand detail panel; absent in older saved states. */
  detailWidth?: number
  panel: ProjectPanelUiState
  rail: ProjectRailUiState
}

export interface NodePosition {
  x: number
  y: number
  /** persisted size — only expanded module containers carry one. */
  w?: number
  h?: number
}

/**
 * A canvas's persisted arrangement: a Domain's, the Kernel's, or the Project map's
 * (`PROJECT_MAP_ID`). This is the sole authority for its JSON shape.
 */
export interface LayoutState {
  renderFingerprint?: string
  /**
   * Each Studio lens's own arrangement, by lens id: a placed box's top-left by box id, in
   * the lens canvas's world units. Lenses never share positions.
   */
  lenses?: Record<string, Record<string, NodePosition>>
  /**
   * Each Studio lens's shut modules, by lens id: their group ids, sorted. An empty list is
   * every module open; a lens absent here shows its scene's default.
   */
  collapsed?: Record<string, string[]>
  /**
   * Each Studio lens's folds the reader opened by hand, by lens id: their ids, sorted, each
   * laid out open. A lens absent here, or a fold not named, shows its scene's default.
   */
  opened?: Record<string, string[]>
  /**
   * How each Studio lens draws the other Domains, by lens id, then by Domain origin: `hidden`
   * draws none of its Classes, `whole` draws all of them in an area of their own. A Domain absent
   * here shows only the Classes the canvas's own Domain reaches.
   */
  domains?: Record<string, Record<string, DomainShare>>
}

/** How much of another Domain a canvas draws, past what its own Domain reaches. */
export type DomainShare = 'hidden' | 'whole'

export const DOMAIN_SHARES: readonly DomainShare[] = ['hidden', 'whole']

/**
 * What a layout record may hold, in counts and characters. A write past one is refused (413)
 * and a file past one is not read whole — never cut down to fit.
 */
export const LAYOUT_LIMITS = {
  /** lenses arranged per record */
  lenses: 16,
  /** boxes placed per lens */
  positions: 10_000,
  /** ids per set a lens keeps: its shut modules, its folds opened by hand */
  ids: 10_000,
  /** a box's, a module's or a fold's id, or a Domain's origin */
  id: 512,
  /** other Domains a lens says how to draw */
  domains: 256,
  /** a coordinate or a size, either way from 0, in world units */
  coordinate: 10_000_000,
} as const

/**
 * What one request's body may weigh, in bytes, on every route that reads one. A body past its
 * bound is refused (413) — before it is read when it declares its length, as it arrives
 * otherwise — never cut down to fit. The record limits above apply within it.
 */
export const REQUEST_LIMITS = {
  /** a JSON body: a write, an agent message, a bridge call */
  json: 4 * 1024 * 1024,
  /** a multipart body: one chat image, or the files one Documents upload sends together */
  upload: 32 * 1024 * 1024,
} as const

/** Origin of the Kernel Domain every Domain is built on. */
export const KERNEL_ORIGIN = 'kernel.astrale.ai'

/**
 * Whether the registry carries Publications of `origin`. It carries none of the Kernel, whose
 * Schema ships with the SDK a Domain is built with: the registry is never asked about it.
 */
export function isRegistryOrigin(origin: string): boolean {
  return origin !== KERNEL_ORIGIN
}

/**
 * Studio's id for the read-only Kernel Domain. Not a Project Domain: it has no project on
 * disk, so it never appears in `/api/project/domains`. Project Domain ids are `<name>-<hash>`, so
 * this one cannot collide with them.
 */
export const KERNEL_DOMAIN_ID = '@kernel'

/**
 * What a Domain id names, read from the id alone: a workspace Domain (`<folder>-<8 hex>`, as the
 * server keys a project), the Kernel (`KERNEL_DOMAIN_ID`), one Publication
 * (`@registry:<origin>@<version>`), or nothing (`invalid`). Whether a workspace Domain of that id
 * is registered is the server's to say.
 */
type DomainAddress =
  | { readonly kind: 'workspace'; readonly id: string }
  | { readonly kind: 'kernel' }
  | ({ readonly kind: 'publication' } & Readonly<PublicationAddress>)
  | { readonly kind: 'invalid' }

/** A workspace Domain's id: its project folder's name made safe (1–40 characters), `-`, and 8 hex digits of its path. */
const WORKSPACE_DOMAIN_ID = /^[A-Za-z0-9._-]{1,40}-[0-9a-f]{8}$/

/** The one reading of a Domain id; every other test of an id derives from it. */
export function domainAddressOf(domainId: string): DomainAddress {
  if (domainId === KERNEL_DOMAIN_ID) return { kind: 'kernel' }
  if (domainId.startsWith(PUBLISHED_DOMAIN_PREFIX)) {
    const publication = publicationOf(domainId)
    return publication ? { kind: 'publication', ...publication } : { kind: 'invalid' }
  }
  return WORKSPACE_DOMAIN_ID.test(domainId)
    ? { kind: 'workspace', id: domainId }
    : { kind: 'invalid' }
}

/**
 * Whether a Domain id names a Domain the Studio only reads: the Kernel, or a Publication. Neither
 * has sources on disk, so nothing edits, comments on or publishes it, and its arrangement is kept
 * on this machine. The server refuses those writes in one place (`api.ts`), and every write to an
 * id that names nothing.
 */
export function isReadOnlyDomainId(domainId: string): boolean {
  const { kind } = domainAddressOf(domainId)
  return kind === 'kernel' || kind === 'publication'
}

/**
 * The Project map's id where a canvas names whose layout record it reads. The map names no
 * Domain: its record is the Project's, kept on this machine (`/api/project/layout`).
 */
export const PROJECT_MAP_ID = '@project'
