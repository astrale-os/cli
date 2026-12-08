/**
 * The Scene: what a lens hands the canvas.
 *
 * A Scene names the things to draw and how they relate — never where they go, how they
 * read at a given zoom, or which lens produced them. Every id is the selection target of
 * what it draws (`class.Issue`, `function.Issue.archive`, `module.modules/fleet`), so a
 * thing keeps its identity, and its place on screen, when the lens changes.
 *
 * A lens is a projector: a pure function from a schema bundle to a Scene. The canvas
 * applies one grammar to every Scene — every link is drawn, union ends meet a junction,
 * parallel links bundle, groups collapse — so a new lens is written as a projector and
 * nothing else. A Scene may ask for ribbons instead of routes (`lines`), quiet headings over
 * its columns (`bands`), and groups drawn as one box of rows (`SceneGroup.members`).
 */

import type {
  DomainAnatomy,
  IntegrationProviderLink,
  StudioSchemaBundle,
} from '@shared/contracts/schema'

export interface Scene {
  /** Equal keys guarantee equal content: the canvas lays a Scene out again only when it changes. */
  key: string
  nodes: SceneNode[]
  links: SceneLink[]
  groups: SceneGroup[]
  /** What the projector left out, counted, so the canvas can say so instead of dropping it. */
  folded: SceneFold[]
  /** What the canvas says while it draws no box: what the lens found none of. */
  empty?: string
  /**
   * What a closed trunk of several links reads: `count` says how many relationships it
   * carries (the default); `labels` names what its links say, as long as that stays short.
   */
  trunkLabel?: 'count' | 'labels'
  /**
   * When a link says its name: `rest` (the default), at rest as when lit; `focus`, only once lit
   * or under the pointer, for a map whose lines say what they mean by their tone and dash.
   */
  linkNames?: 'rest' | 'focus'
  /**
   * How links travel at rest. `routes` (the default): each link is drawn, bundled into a
   * trunk with the links between the same two ends, along orthogonal routes. `ribbons`: the
   * links between two boxes of different columns travel as one ribbon — a smooth band as
   * thick as the nodes it carries (bounded), one stripe per tone — and each is drawn alone,
   * as a curve named on its line, only while lit or under the pointer.
   */
  lines?: 'routes' | 'ribbons'
  /**
   * Which way links lead, in a Scene of routes: `across` (the default), left to right; `either`,
   * across or down, whichever lays the Scene out with the shorter longer side — a map read whole
   * in one pane then reads at the largest zoom it can, few layers or many cards to a layer;
   * `none`, nowhere — a network, as a Schema's relationships are — laid out by what is linked to
   * what: the linked close, the most linked in the middle.
   */
  flow?: 'across' | 'either' | 'none'
  /** Quiet headings over columns: what each column holds. */
  bands?: SceneBand[]
  /**
   * How links draw at rest: `regular` (the default), or `thin`, for a Scene whose cards say
   * what it is about and whose links matter where something walks them: thinner and lighter
   * until lit.
   */
  lineWeight?: 'regular' | 'thin'
  /**
   * The Domains drawn whole beside each other, each a framed area: the canvas's own first. Every
   * node, group and link then names its area; without areas the Scene is one Domain's.
   */
  areas?: SceneArea[]
  /**
   * What the Index lists instead of the nodes and links: entries of their own, grouped by
   * these groups (never drawn on the canvas), each a selection target.
   */
  index?: {
    groups: SceneGroup[]
    entries: SceneEntry[]
    /**
     * What the Index says while it lists none of the lens's own: what the lens found none of. Read
     * above what is listed beside it, a Domain's requirements under Rules (`withRequirements`).
     */
    empty?: string
    /** The groups listed shut until the reader opens them: more than the canvas draws at rest. */
    shut?: string[]
  }
}

/**
 * One Domain's area: a frame holding what the canvas draws of it, named and marked as the
 * Domain. The canvas's own Domain always has one. Another Domain has one beside it: its whole
 * Schema when it is drawn whole, else (`reached`) the Classes of it that the Domains drawn reach,
 * once for all of them.
 */
export interface SceneArea {
  /** `area.<origin>`: what its parts name as their area, and what places it */
  id: string
  origin: string
  /** The Domain's id in the Studio: its comments are filed there, and it opens there. */
  domainId: string
  /** The Domain's name. */
  label: string
  /** Read after the name, quieter: the version the Domain declares. */
  version?: string
  /** The icon the Domain's Schema declares, as SVG markup: drawn as an image before its name. */
  icon?: string
  /** The canvas's own Domain. */
  home?: boolean
  /**
   * A Domain the Domains drawn reach into, not drawn whole: its frame is quiet, and holds only
   * the Classes reached. `domainId` is then the canvas's own Domain, where its comments are filed.
   */
  reached?: true
  /** The Domain's hue on this canvas: its frame, its name and its Index row wear it. */
  hue: number
}

/** A thing the Index lists that the canvas draws no box for: a Policy, a constraint's form. */
export interface SceneEntry {
  /** The selection target, e.g. `policy.<key>`. */
  id: string
  /** The comment anchor, when it is not the id (`SceneNode.anchor`). */
  anchor?: string
  /** The Domain a comment on the entry is filed under, when not the canvas's (`SceneNode`). */
  anchorDomain?: string
  /** A word that links the label to its group's, read before it, quieter: `of`. */
  lead?: string
  label: string
  /** Read after the label, quieter, e.g. the Domain it is another's. */
  sublabel?: string
  /** Read after the label only while its row is pointed at, focused or selected: `12 places`. */
  detail?: string
  /** Its whole name, on hover, when its row reads a part of it. */
  title?: string
  /** The id of the index group it is listed under. */
  group?: string
  tone?: SceneTone
  icon?: SceneIcon
  /** Worn at the row's right end, as a node's (`SceneNode.emblem`). */
  emblem?: SceneEmblem
  /** Right after the label, as a node's (`SceneNode.nameMark`). */
  nameMark?: SceneEmblem
  /** Read at the row's right end: the one state it is in, as its card's badge says it. */
  state?: SceneBadge
  /** Listed quieter than the rest: what it names is not there. */
  quiet?: true
  /** Listed faint, its icon grey, as its card is drawn (`SceneNode.faded`). */
  faded?: true
  /** Its icon ringed by a dashed line, as its card's border is (`SceneNode.absent`). */
  absent?: true
  /** For a Policy, the operations it decides, in slot order: what the Index reads after it. */
  ops?: RuleOp[]
  /** Its `ops` are the operations it holds, a scope's, not those it decides. */
  opsHeld?: true
  /**
   * For a Policy: what its own rule walks and its steps, as a site's rule carries them
   * (`SceneRuleRef`). Selected, the map draws this walk, not that of a site it sits on.
   */
  walk?: string[]
  steps?: SceneWalkStep[]
}

/** A heading over one column, read above its topmost box. */
export interface SceneBand {
  column: number
  label: string
}

/**
 * The semantic hue a mark wears; each maps to a token of the stylesheet. A kind's hue
 * (`node` … `muted`) shows on a link once it is lit; a verb's hue (`create` … `warning`) is
 * what the link says, so it shows at rest; a rule's hue (`who`, `what`) says which question
 * a rule answers, everywhere it is read — on a link, as the mark before its name.
 */
export type SceneTone = KindTone | VerbTone | StandingTone | RuleTone | ObserveTone | CallerTone

type KindTone = 'node' | 'edge' | 'view' | 'core' | 'fn' | 'muted'

/** What a function does to what it reaches. */
export type VerbTone = 'create' | 'update' | 'delete' | 'transition' | 'link' | 'unlink' | 'call'

/**
 * Where something stands: `warning` when it breaks, needs action, or would repeat on another
 * attempt; `success` when it holds or is allowed; `danger` when it is denied.
 */
type StandingTone = 'warning' | 'success' | 'danger'

/** A Policy, which reads its caller, or a constraint, which never does. */
type RuleTone = 'who' | 'what'

/** The operations that observe a Node or an Edge, each in its own hue; writes wear their verb's. */
type ObserveTone = 'read' | 'traverse'

/**
 * What starts or calls a function from the External band, in its box's token, wherever it is
 * read — on its line, its mark: a trigger (a schedule) starts it, a View calls it. A View's call
 * wears the Views' hue at rest, as the `view` kind's never does.
 */
type CallerTone = 'trigger' | 'view-call'

/**
 * What a rule decides: an operation on a Class or relationship, or calling a callable. Each is
 * the tone it wears: observing in its own hue, writing and calling in its verb's.
 */
export type RuleOp = ObserveTone | 'create' | 'update' | 'delete' | 'call'

/**
 * Whom a rule admits, as its mark says: a Policy decides (`policy`); every caller (`open`); any
 * signed-in caller (`signed-in`); only Root, the Domain and holders of the operation's
 * capability (`holders`); only Root and the Domain (`closed`); or the reader cannot tell
 * (`unread`).
 */
export type RuleAdmission = 'policy' | 'open' | 'signed-in' | 'holders' | 'closed' | 'unread'

/** A rule's mark: whom it admits, in the hue of the operation; hollow where nothing is written. */
export interface SceneRuleMark {
  op: RuleOp
  admits: RuleAdmission
  /** Nothing is written: the Kernel's default admits whom it says. */
  unwritten?: boolean
}

/**
 * The hues a link's line and name wear at rest: the verbs, where something stands, what starts or
 * calls a function from the External band.
 */
export const HUED_TONES: ReadonlySet<SceneTone> = new Set<VerbTone | StandingTone | CallerTone>([
  'create',
  'update',
  'delete',
  'transition',
  'link',
  'unlink',
  'call',
  'warning',
  'success',
  'danger',
  'trigger',
  'view-call',
])

/** A built-in pictogram, for nodes whose definition carries no icon of its own. */
export type SceneGlyph =
  | 'class'
  | 'relationship'
  | 'action'
  | 'workflow'
  | 'schedule'
  | 'mutation'
  | 'integration'
  | 'identity'
  | 'view'
  /** the screen a View opens on */
  | 'start'
  /** what a View's router wraps round its screens: a menu, a guard */
  | 'frame'
  | 'module'
  | 'policy'
  | 'constraint'
  | 'precondition'
  | 'scenario'
  | 'query'
  | 'measure'
  /** an Integration operation another attempt applies once per key */
  | 'keyed'
  /** an Integration operation another attempt may repeat */
  | 'repeats'
  /** a value that is a file, as a row of its Node's card */
  | 'file'
  /** a Node the Domain ships with its Schema: data, not structure */
  | 'constant'
  /** the secrets and variables a deployment binds: its keys */
  | 'environment'
  /** a Role: a Core Node its holders hold, and what it includes */
  | 'role'
  /** who may grant and revoke a Role */
  | 'grant'
  /** a rule written as a constant: `true` allows, `false` denies */
  | 'allow'
  | 'deny'

/** An icon that marks nothing (`SceneIcon`): its place stays empty. */
export const blankIcon = (icon: SceneIcon | undefined): boolean =>
  icon !== undefined &&
  icon.glyph === undefined &&
  icon.svg === undefined &&
  icon.domain === undefined &&
  icon.providers === undefined

/** What a Provider's mark is drawn from: its name, its icon, whether it is the one deployed. */
export type MarkedProvider = Pick<IntegrationProviderLink, 'name' | 'icon' | 'active'>

/** A mark at the right end of a card's header or an Index row: a glyph, said in words on hover. */
export interface SceneEmblem {
  glyph: SceneGlyph
  title: string
  /** Drawn as a chip of its glyph's own colour (`GLYPH_COLOR`), the glyph cut out of it. */
  solid?: true
}

/**
 * A node's mark before its name. One with neither `svg`, `glyph` nor `domain` marks nothing: what
 * it stands for has no mark that says what it is (a callable whose kind nothing tells), so its
 * place stays empty rather than wearing a generic one.
 */
export interface SceneIcon {
  /** Authored SVG markup; the renderer sanitizes it. Wins over `glyph`. */
  svg?: string
  glyph?: SceneGlyph
  /** The kind the glyph tells, in words, where the glyph alone tells it: `Workflow`. */
  title?: string
  /**
   * The node is a Domain: drawn as a Domain is wherever it is named (`DomainIcon`), by the
   * artwork its Schema declares in its own colours, a filler without one, the Kernel by its own
   * mark. Wins over `svg` and `glyph`.
   */
  domain?: { origin: string; svg?: string }
  /**
   * The node is an Integration, marked by the Providers it may run on, as they are wherever it is
   * named (`ProviderMarks`): one by the `icon` it declares, else a tile of its initials; several
   * stacked, the active one ahead; a quiet filler where none is known. Wins over `svg` and `glyph`.
   */
  providers?: readonly MarkedProvider[]
}

export interface SceneNode {
  /** The selection target, stable across lenses. */
  id: string
  /** The comment anchor, when it is not the id. */
  anchor?: string
  /**
   * The Domain a comment on the node is filed under, on a canvas that draws several (the
   * Project map); else the canvas's own.
   */
  anchorDomain?: string
  /** What the node is (`class`, `function`). */
  kind: string
  /** A card holds counts, badges and rows; a pill is its name alone, a step between cards. */
  shape: 'card' | 'pill'
  label: string
  /** Read after the label, quieter: another Domain's name, a qualifier. */
  sublabel?: string
  /**
   * Read under the label, quieter, on a card's header: what the node is where its label says who
   * (an Integration's contract under its Provider's name). The header grows to hold both lines,
   * its icon with them.
   */
  subtitle?: string
  /** The id of the SceneGroup the node belongs to. */
  group?: string
  /** The id of the SceneArea the node belongs to, on a canvas of several Domains. */
  area?: string
  /**
   * The column the node stands in, counted with the flow: the layout keeps every node left
   * of any in a higher column. A Scene that ranks one node ranks all of them.
   */
  column?: number
  icon?: SceneIcon
  /**
   * What the node is besides what its icon says, worn at the right end of its header at every
   * zoom, in the glyph's own colour: an identity, whatever its Class's icon.
   */
  emblem?: SceneEmblem
  /** A small mark right after its name where it reads as a row: a function a schedule starts. */
  nameMark?: SceneEmblem
  /**
   * Read on hover over its row, or over it drawn as a pill: what it says beyond its name, a
   * schedule's cron text.
   */
  hint?: string
  tone?: SceneTone
  /** Read at every zoom. */
  counts?: SceneCount[]
  /** Read from the middle zoom on: `extends FleetResource`, a role. */
  badges?: SceneBadge[]
  /**
   * The node stands for something the Scene holds none of — a Class no Node of a dataset is
   * of, a Domain an instance runs that the Project does not hold — so a mark on it has a place:
   * drawn quiet, its border dashed.
   */
  absent?: boolean
  /**
   * The node is the Scene's own but not there: a Project Domain the instance does not run.
   * Drawn faint, its icon grey.
   */
  faded?: true
  /**
   * The node wears no hue at its head: on a map where every card would wear the same one (the
   * Project's Domains), the mark would say nothing.
   */
  unmarked?: true
  /** Read when near: the node's members. */
  rows?: SceneRow[]
  /**
   * Its rows are what the card is read for: they show from the middle zoom on, and the card
   * keeps one size from there in, where a card's rows otherwise unfold only when near.
   */
  rowsAlways?: true
  /**
   * The rules that sit on the node, one row each, read from the middle zoom on: a row
   * selects itself, and lights what it walks.
   */
  rules?: SceneRule[]
  /** What happens to the node, counted, in words; read from the middle zoom on. */
  tallies?: SceneTally[]
  /**
   * Marks read at a glance — on the node's row, when its group draws its members as rows: a
   * dot per verb, a plug, a short word.
   */
  signs?: SceneSign[]
  /**
   * The group or node the layout keeps it level with: a Class beside the module that
   * declares it. A hint, weighed above any link.
   */
  beside?: string
  /**
   * The node is data the Domain ships, not structure (a constant): a solid pill of its hue, so it
   * never reads as a Class.
   */
  datum?: true
}

/** A phrase that counts, e.g. `updated by 11`. */
export interface SceneTally {
  /** the phrase as read, its count included */
  label: string
  value: number
  tone?: SceneTone
  /** Said on hover: what it counts, by name. Its phrase where none. */
  title?: string
}

/** A small mark; its title says it in words. */
export interface SceneSign {
  /** a dot in the tone's hue, a pictogram, or a short word */
  shape: 'dot' | 'glyph' | 'text'
  glyph?: SceneGlyph
  /** the word a `text` sign reads; after a `glyph` sign's pictogram, the count it marks */
  text?: string
  tone?: SceneTone
  /** read on hover */
  title: string
}

export interface SceneCount {
  /** The plural noun, e.g. `properties`. */
  label: string
  value: number
  /** The pictogram before the figure, in its tone's hue; a dot where none. */
  glyph?: SceneGlyph
  tone?: SceneTone
}

export interface SceneBadge {
  label: string
  tone?: SceneTone
  /** Read on hover. */
  title?: string
  /** Shown only when near, for badges that would crowd a card from afar. */
  near?: boolean
  /** Drawn as an outline: what would happen, as declared, not what is. */
  outline?: boolean
  /** Drawn as a state: a dot in its tone before its word, no chip. */
  dot?: boolean
  /** Before its word, in its tone: what it counts (`environment`: keys). */
  glyph?: SceneGlyph
}

export interface SceneRow {
  id: string
  /** Before the label, for a member of a group of rows: its node's icon. */
  icon?: SceneIcon
  /** The comment anchor of the member the row stands for. */
  anchor?: string
  /** The Domain a comment on the row is filed under, when not the canvas's (`SceneNode`). */
  anchorDomain?: string
  label: string
  /** Right after the label (`SceneNode.nameMark`). */
  nameMark?: SceneEmblem
  /** Read on hover (`SceneNode.hint`). */
  hint?: string
  /** Read after the label, e.g. the value a Node's Property holds. */
  detail?: string
  signs?: SceneSign[]
  /** The member is data, not structure (`SceneNode.datum`): its row is a solid pill of its hue. */
  datum?: true
}

/**
 * A rule a node or link carries, as selecting it lights: itself, and what its pattern walks.
 * A link lights its rules without drawing them; a card draws each as a row (`SceneRule`).
 */
export interface SceneRuleRef {
  /** The selection target: the rule's site (`class.Host#read`), or a fold's own id. */
  id: string
  /** Other selection ids said alike, lit with it: `class.Host#traverse`. */
  also?: string[]
  tone: RuleTone
  /** The operation it decides, whose hue it wears; none for a constraint or a fold of them. */
  op?: RuleOp
  /**
   * Whom it admits, as the mark it starts with: one for a rule; for a fold, each different one
   * its rows hold, in the order they read.
   */
  marks?: SceneRuleMark[]
  /** The scene ids of the Classes and relationships it reads, in the order it walks them. */
  walk?: string[]
  /**
   * Its walk's steps as the map numbers them: each beside what it numbers — a relationship it
   * follows, the Class it starts at or goes to — with the number the rule's steps give it.
   */
  steps?: SceneWalkStep[]
}

/** A step of a rule's walk, numbered beside a Class or relationship of the map. */
export interface SceneWalkStep {
  id: string
  number: number
}

/**
 * One rule as a card reads it: what it decides, then the rule as a short phrase. A fold
 * stands for several rules (`12 functions · 4 rules`) and holds a row for each: drawn while
 * the reader keeps it `open`, or while a selection raises its card.
 */
export interface SceneRule extends SceneRuleRef {
  /** What it decides: `read`, `create`, `calls`, `constraints`; none for a row a fold holds. */
  label: string
  /** The rule as a phrase, wrapped on the card and never cut in its middle. */
  text: string
  /** The whole sentence, read on hover. */
  title: string
  /** Nothing is written: `text` says what applies instead, read quietly. */
  unwritten?: boolean
  /** Written, but with no reading: `text` says why, read quietly. */
  unread?: boolean
  /** A fold's rows, one per rule it holds. */
  rows?: SceneRule[]
  /** For a fold: the rules it stands for, counted, whether open or not. */
  holds?: string[]
  /** A fold the reader opened: its rows are laid out with its card. */
  open?: boolean
  /** A fold a selection opened: its rows are drawn over the map, and its card laid out shut. */
  raised?: boolean
  /** The functions a call rule guards, named after its phrase. */
  names?: SceneRuleName[]
  /** How an option has the row read: lit, or dim beside the lit ones. */
  emphasis?: 'lit' | 'dim'
}

/**
 * A function a row's rule guards: what selecting its name selects (`function.Host.rename`),
 * its own call rule (`class.Host.method.rename#call`), lit where that rule is, and its name.
 */
export interface SceneRuleName {
  id: string
  rule: string
  label: string
}

export interface SceneLink {
  /** The selection target, stable across lenses. */
  id: string
  /** The comment anchor, when it is not the id. */
  anchor?: string
  /** The selection target a click opens, for a link that is not one itself (`extends`). */
  opens?: string
  /** What the link is (`relationship`, `extends`). */
  kind: string
  /** What the line says. */
  label: string
  /**
   * What the link is called where it is read apart from the cards it joins (the Index, a
   * comment): `Admin → Issues`, for a line that says only what its ends do not. Left out, the
   * label is its name.
   */
  name?: string
  /** The group that declares the link — the Index lists it there. */
  group?: string
  /** The area whose Domain declares the link, on a canvas of several Domains. */
  area?: string
  /** The Domain a comment on the link is filed under, when not the canvas's (`SceneNode`). */
  anchorDomain?: string
  from: SceneEnd
  to: SceneEnd
  /** A directed link reads from `from` to `to`; the canvas draws an arrowhead at `to`. */
  directed: boolean
  tone?: SceneTone
  dashed?: boolean
  /** Constraints the link carries, e.g. `no self`, `acyclic`. */
  marks?: string[]
  /**
   * One of many lines that would drown the rest at rest — to a hub most of the scene reaches, or
   * among a View's many calls: drawn faint and unnamed at rest, in full once lit.
   */
  ambient?: boolean
  /** Drawn only while lit: a link that would crowd the scene at rest (a call between rows). */
  latent?: boolean
  /** The rules that sit on the link: not drawn, but selecting one lights what it walks. */
  rules?: SceneRuleRef[]
  /**
   * Says its name only once lit or under the pointer, whatever the Scene's `linkNames`: a line
   * its dash and hue already tell (`instance of`).
   */
  nameOnFocus?: true
  /**
   * Drawn only between rows that show: while the group of either end is folded, the link is left
   * out, as if it were not there (a Domain's constants' Edges, between their groups).
   */
  whenOpen?: true
}

/** What a link is called apart from the cards it joins: its name, else what its line says. */
export function linkName(link: Pick<SceneLink, 'name' | 'label'>): string {
  return link.name ?? link.label
}

/**
 * One end of a link: the role it plays and everything it accepts. An end that accepts
 * exactly one drawn node is attached to it; an end that accepts several meets a junction
 * that fans out to each of them. Every end names at least one scene node: a link is
 * always drawn.
 */
export interface SceneEnd {
  /** The end's name, e.g. `principal`. */
  role?: string
  /** The scene nodes the end accepts. */
  nodes: string[]
  /** The end's multiplicity, e.g. `0..1`. */
  count?: string
  /**
   * The end restricts (`restrict`, as the Kernel defines or derives it): deleting a Node there is
   * refused while it has the link, unless the same change deletes the link.
   */
  restricts?: true
}

export interface SceneGroup {
  /** The selection target, e.g. `module.modules/fleet`. */
  id: string
  /** The comment anchor, when it is not the id. */
  anchor?: string
  /** The Domain a comment on the group is filed under, when not the canvas's (`SceneNode`). */
  anchorDomain?: string
  /** The id of the SceneArea the group belongs to, on a canvas of several Domains. */
  area?: string
  label: string
  /** Its label is a phrase, read in its own case (`Owns or belongs to Project`), not a heading. */
  phrase?: true
  /** The word that links the label to each member's, read after it, quieter: `to`. */
  joining?: string
  /** Listed quieter in the Index: what stands beside the Scene's own rather than in it. */
  quiet?: true
  /**
   * The group is another Domain, its members what this one uses of it: the Index heads it with
   * the Domain's icon (`SceneIcon.domain`) and a `Domain` tag, so its name, which may be a word
   * this Domain uses too (`Integrations`), never reads as one of its own.
   */
  domain?: { origin: string; svg?: string }
  /** The group's hue on the colour wheel. */
  hue?: number
  /**
   * The kind of thing it holds, as a solid chip after its toggle on its box and its frame: read
   * before its name, as a card's icon is. A group of another Domain (`domain`) wears that
   * Domain's icon instead.
   */
  glyph?: SceneGlyph
  /**
   * Drawn as a frame whatever it holds, one card included: what the frame says of its members
   * (whose they are, what kind) is read before them, never folded into a caption.
   */
  framed?: true
  /**
   * How its members are drawn: `boxes` (the default), each its own box inside the group's
   * frame; `rows`, one row each of the group's single box — open, the rows show; collapsed,
   * only its header. The box stays where it is either way.
   */
  members?: 'boxes' | 'rows'
  /** Read after the label, quieter, e.g. `12 functions`. */
  caption?: string
  /** Its Index header counts nothing: it lists a word, not things (requirements Studio can't read). */
  uncounted?: true
  /** Read on its box's header at every zoom, in place of what it holds counted. */
  counts?: SceneCount[]
  /**
   * The group whose frame its box stands in: a group of rows drawn as one box among another
   * group's. While that group is collapsed, its box stands for these members too.
   */
  within?: string
  /**
   * Folded until the reader opens it: its box is collapsed at rest whatever the Scene's size, a
   * selection opens it only to show its own member, and its members never count toward the
   * Scene's size (`defaultCollapsed`).
   */
  shut?: true
  /** Open, a group of rows reads this many of them at a time, a page at a time. */
  pageSize?: number
  /**
   * Its members are data, not structure (each `SceneNode.datum`): its box reads as a collection
   * of them, in its tone, its count to the fore, never as a Class's card.
   */
  datum?: true
  /**
   * Its boxes stand in rows, in Scene order, whatever links them: things side by side (each
   * Class's constants), not a network of their own.
   */
  grid?: true
  /**
   * Marks on the whole group, read beside its name from the middle zoom on — on its frame, on
   * its box when collapsed, on its one card when it holds one: what a selection says of it.
   */
  badges?: SceneBadge[]
}

export interface SceneFold {
  /** What was left out, e.g. `Functions`. */
  label: string
  count: number
  /** Where it is read instead, or why it is not drawn. */
  reason: string
}

/**
 * Names as a label lists them: the first `most` in order, any more counted. Names that are
 * themselves said in parts with ` · ` (an Integration call) are set apart by `between`.
 */
export function listed(names: readonly string[], most = 3, between = ' · '): string {
  if (names.length <= most) return names.join(between)
  return `${names.slice(0, most - 1).join(between)} +${names.length - most + 1}`
}

/** A toggle a lens offers; the canvas stores its value and hands it back to the projector. */
/** What a lens option's toggle pictures: what turning it on draws. */
export type LensOptionIcon = 'domains' | 'unwritten' | 'mutations' | 'reads' | 'calls'

export interface LensOption {
  id: string
  label: string
  /** Read on hover. */
  description: string
  default: boolean
  /** The toggle's pictogram; no two options of one lens share one. */
  icon: LensOptionIcon
}

export type LensOptions = Readonly<Record<string, boolean>>

/**
 * What a new lens implements: a pure, deterministic projection of one Domain's bundle.
 * `focus` is what the reader selected, for a lens that draws more around it; equal focus
 * keys give equal Scenes. `anatomy` is what the Domain's sources say beside its Schema (its
 * Views' code), for a lens that reads it; a Scene that reads it keys on what it read.
 */
export type Projector = (
  bundle: StudioSchemaBundle,
  options: LensOptions,
  focus?: string,
  anatomy?: DomainAnatomy,
) => Scene
