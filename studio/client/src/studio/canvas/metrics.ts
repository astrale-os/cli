/**
 * The size of every box, from its content alone. Layout reserves exactly what the card
 * renders: the renderer lays each part out at the offsets computed here, so a box never
 * grows past the place the layout gave it.
 *
 * Text is measured through a `TextMeasure`, the canvas's own in the browser and a stand-in
 * in tests; either way the same content always measures the same.
 */

import type {
  RuleOp,
  SceneBadge,
  SceneCount,
  SceneNode,
  SceneRow,
  SceneRule,
  SceneRuleName,
  SceneSign,
  SceneTally,
} from '../scene/types'
import type { Rect } from './geometry'

import { type Box, namesGroup, repeatsGroup, titledAs } from '../scene/arrange'
import { phraseParts, phraseWords, plainPhrase } from '../scene/role-word'

/** `compact` reads from afar and the middle; `full` adds what a box holds when near. */
export type Detail = 'compact' | 'full'

export type FontRole =
  | 'title'
  | 'sublabel'
  | 'subtitle'
  | 'count'
  | 'badge'
  | 'row'
  | 'rowDetail'
  | 'linkLabel'
  | 'linkMarks'
  | 'regionName'
  | 'ruleLabel'
  | 'ruleText'
  | 'ruleGlance'
  | 'ruleGlanceInner'

/**
 * A step of the Studio's type weight (`--weight-<step>` in styles.css): a name or a fact
 * `medium`, a card's name `semibold`, quiet words `regular`. Measured and drawn alike.
 */
export type Weight = 'regular' | 'medium' | 'semibold'

/** Each step's value where no stylesheet is read (tests): the scale's own, in styles.css. */
export const WEIGHTS: Record<Weight, number> = { regular: 400, medium: 550, semibold: 640 }

/**
 * The canvas's type: sized so a card's name, its icon and its state marks read at the zoom a
 * Project or a Domain's map rests at, and from afar.
 */
export const FONTS: Record<FontRole, { weight: Weight; size: number }> = {
  title: { weight: 'semibold', size: 15 },
  sublabel: { weight: 'regular', size: 12 },
  subtitle: { weight: 'regular', size: 12.5 },
  count: { weight: 'medium', size: 12 },
  badge: { weight: 'medium', size: 11.5 },
  row: { weight: 'medium', size: 12 },
  rowDetail: { weight: 'regular', size: 11 },
  linkLabel: { weight: 'medium', size: 11.5 },
  linkMarks: { weight: 'regular', size: 10 },
  regionName: { weight: 'semibold', size: 12.5 },
  ruleLabel: { weight: 'medium', size: 10.5 },
  ruleText: { weight: 'regular', size: 12 },
  /** a row read as a mark, at the glance tier; a fold's row in `ruleGlanceInner` */
  ruleGlance: { weight: 'semibold', size: 15 },
  ruleGlanceInner: { weight: 'semibold', size: 13 },
}

export type TextMeasure = (text: string, font: FontRole) => number

/** A deterministic stand-in: a fixed advance per character of the font size. */
export const estimateText: TextMeasure = (text, font) =>
  Math.ceil(text.length * FONTS[font].size * 0.56)

export const CARD = {
  radius: 10,
  /** the card's border, on each side */
  border: 1,
  padX: 12,
  headerH: 46,
  /** the card's icon: its kind before its name is read, in proportion to the name */
  icon: 20,
  /**
   * A header that reads a line under its name (`SceneNode.subtitle`): taller, its icon a mark
   * that stands beside both lines; `subtitleLines` the room its two lines take, gaps included.
   */
  subtitleHeaderH: 60,
  subtitleIcon: 32,
  subtitleGap: 10,
  subtitleLines: 36,
  /** an emblem at the right end of the header */
  emblem: 16,
  gap: 8,
  minW: 192,
  maxW: 340,
  badgeRowH: 24,
  badgePadX: 6,
  badgeGap: 4,
  /** a state badge (`SceneBadge.dot`): its dot, the gap after it, and its padding */
  badgeDot: 8,
  badgeDotGap: 5,
  badgeDotPadX: 2,
  /** a badge's glyph before its word (`SceneBadge.glyph`), and the gap after it */
  badgeGlyph: 11,
  badgeGlyphGap: 4,
  rowH: 22,
  rowsPad: 6,
  /** a row's icon before its label, its mark after it, each with its gap */
  rowIcon: 14,
  rowIconGap: 6,
  rowMark: 12,
  /** a mark drawn solid (`SceneEmblem.solid`): a chip, larger so its glyph reads as large */
  rowSolidMark: 16,
  rowMarkGap: 4,
  maxRows: 14,
  /** a count's icon, or its dot: the dot is the icon's room less 3px each side */
  countIcon: 13,
  countGap: 10,
  /** a tally: its dot, the gap after it, its padding, its height, and the line it takes */
  tallyDot: 8,
  tallyPadX: 6,
  tallyGap: 4,
  tallyH: 20,
  tallyLineH: 22,
  /** the lines a card's tallies wrap into below its header, at most, room allowing */
  tallyLines: 2,
  /** the widest a card grows to read its tallies on its header line */
  tallyBesideW: 460,
  /** a sign: a dot's width, a glyph's, a word's padding, and the gap between two */
  signDot: 9,
  signGlyph: 14,
  /** between a pictogram and the count after it */
  signCountGap: 2,
  signPadX: 4,
  signGap: 3,
  /** the most rows a group of rows shows */
  maxMemberRows: 60,
} as const

const px = (value: number) => `${value}px`

/**
 * What the layout measures, as the canvas's stylesheet draws it: custom properties set on the
 * document's root, so each part of a card is drawn at the size its room was measured for.
 */
export const CANVAS_SIZES: Readonly<Record<`--${string}`, string>> = {
  '--font-title': px(FONTS.title.size),
  '--font-sublabel': px(FONTS.sublabel.size),
  '--font-subtitle': px(FONTS.subtitle.size),
  '--font-count': px(FONTS.count.size),
  '--font-badge': px(FONTS.badge.size),
  '--font-row': px(FONTS.row.size),
  '--font-row-detail': px(FONTS.rowDetail.size),
  '--font-link-label': px(FONTS.linkLabel.size),
  '--font-link-marks': px(FONTS.linkMarks.size),
  '--font-region-name': px(FONTS.regionName.size),
  '--card-icon': px(CARD.icon),
  '--card-emblem': px(CARD.emblem),
  '--card-count-icon': px(CARD.countIcon),
  '--card-badge-row': px(CARD.badgeRowH),
  '--card-badge-dot': px(CARD.badgeDot),
  '--card-badge-dot-gap': px(CARD.badgeDotGap),
  '--card-badge-glyph': px(CARD.badgeGlyph),
  '--card-badge-glyph-gap': px(CARD.badgeGlyphGap),
  '--card-row-h': px(CARD.rowH),
  '--card-row-icon': px(CARD.rowIcon),
  '--card-row-mark': px(CARD.rowMark),
  '--card-row-solid-mark': px(CARD.rowSolidMark),
  '--card-tally-h': px(CARD.tallyH),
  '--card-tally-dot': px(CARD.tallyDot),
  '--card-sign-dot': px(CARD.signDot),
  '--card-sign-glyph': px(CARD.signGlyph),
}

/**
 * A card's note (`SceneNode.note`): its author's words under its header and badges, measured
 * as a rule's phrase is, on at most `lines` lines.
 */
export const NOTE = {
  /** the least width a card with a note takes, so it reads on few lines */
  width: 264,
  lineH: 16,
  lines: 3,
  /** the room above its first line, under the header; under badges, `afterBadges` */
  top: 2,
  afterBadges: 2,
  /** the room below its last line */
  bottom: 10,
} as const

/**
 * A card's rule rows. A row that decides an operation starts with its mark and what it decides,
 * its phrase beside them on at most `lines` lines, then the functions it guards on one line; a
 * fold or a constraint says what it is above its phrase. A row a fold holds stands in, and has
 * no label: its mark, where it has one, then its phrase.
 */
export const RULE = {
  /** the least width a card with rules takes, so its phrases read on few lines */
  width: 296,
  /** the room above and below the rows */
  pad: 6,
  /** the room above and below one row */
  padY: 3,
  labelH: 15,
  lineH: 16,
  /** the line naming the functions a rule guards */
  namesH: 15,
  /** the most lines a phrase takes; past them it ends with "…" */
  lines: 3,
  /** how far a fold's rows stand in */
  indent: 14,
  /** a Role a phrase names, drawn as a token (`.scene-rule-role`): its key, gaps and frame */
  roleGlyph: 10,
  roleGap: 3,
  rolePadX: 4,
  /** a fold's chevron, before its label */
  chevron: 12,
  gap: 6,
  /** what a mark's words leave of the row's text room, at the glance tier (see `.scene-rule-glance`) */
  glanceInset: 12,
  /** a row's mark (`.rule-mark`) and the room after it */
  mark: 16,
  markGap: 6,
  /** the room between what an operation's row says it decides and its phrase */
  labelGap: 10,
  /** the room between two groups of rows (`RuleGroup`) */
  groupGap: 6,
  /** a mark at the glance tier, the room after it, and the most a fold draws */
  glanceMark: 18,
  glanceMarkGap: 5,
  glanceMarks: 3,
} as const

/** Whether a rule row says what it decides beside its phrase: one rule of an operation. */
export const inlineRule = (rule: SceneRule, depth: 0 | 1) =>
  depth === 0 && rule.op !== undefined && rule.holds === undefined

/** What an operation's row can say it decides: its column is as wide as the widest of them. */
const OP_LABELS: readonly RuleOp[] = ['read', 'traverse', 'create', 'update', 'delete', 'call']

/** The column what an operation's row decides is said in, as `measure` reads its words. */
export const opColumn = (measure: TextMeasure) =>
  Math.max(...OP_LABELS.map((label) => measure(label, 'ruleLabel'))) + RULE.labelGap

/** The room a row's mark and what it decides take before its phrase, `column` for the latter. */
function ruleLead(rule: SceneRule, depth: 0 | 1, column: number): number {
  if (inlineRule(rule, depth)) return RULE.mark + RULE.markGap + column
  return depth === 1 && rule.marks?.length ? RULE.mark + RULE.markGap : 0
}

/**
 * The groups a card's rows read in, each set apart: what observes (`read`, `traverse`), what
 * writes (`create`, `update`, `delete`), who calls, what must hold. A fold's rows are its own.
 */
export type RuleGroup = 'observe' | 'write' | 'call' | 'hold'

export function ruleGroupOf(rule: SceneRule): RuleGroup {
  if (rule.op === 'read' || rule.op === 'traverse') return 'observe'
  if (rule.op === 'create' || rule.op === 'update' || rule.op === 'delete') return 'write'
  return rule.op === 'call' ? 'call' : 'hold'
}

/** The room a row's marks take at the glance tier, before its words. */
function glanceLead(rule: SceneRule): number {
  const count = Math.min(rule.marks?.length ?? 0, RULE.glanceMarks)
  return count === 0 ? 0 : count * RULE.glanceMark + (count - 1) * 2 + RULE.glanceMarkGap
}

/**
 * The rendered size, in pixels, at which a row's phrase reads (`show`), and below which it
 * no longer does (`hide`): under it a row is a mark in its tone, which says at a glance where
 * something is written and where nothing is. The gap between them keeps a zoom resting at the
 * edge from flickering.
 */
export const LEGIBLE_TEXT = { show: 9, hide: 8.5 } as const

/** The Studio's secondary text, in px: what the Index's second lines read at. */
export const SECONDARY_TEXT = 11

/**
 * The most the camera zooms in on its own, to fit a scene or frame a selection: where a card's
 * chips and a line's name — the smallest text a compact card and its lines carry — read as the
 * Studio's secondary text. A small scene reads at that size, not blown up past it.
 */
export const READING_ZOOM = SECONDARY_TEXT / Math.min(FONTS.badge.size, FONTS.linkLabel.size)

/** Whether rule phrases read at `zoom`, given whether they read before it. */
export const rulesLegible = (zoom: number, before: boolean) =>
  FONTS.ruleText.size * zoom >= (before ? LEGIBLE_TEXT.hide : LEGIBLE_TEXT.show)

/**
 * How many times its size a link name read at every zoom is drawn at `zoom`, so it reads at
 * `LEGIBLE_TEXT.show` at least: 1 where it already does, else in steps of a quarter octave, so a
 * zoom places it again only where it crosses a step.
 */
export function spokenScale(zoom: number): number {
  const exact = LEGIBLE_TEXT.show / (FONTS.linkLabel.size * zoom)
  return exact <= 1 ? 1 : 2 ** (Math.ceil(Math.log2(exact) * 4) / 4)
}

/** The least a card's name reads at on screen once the map is zoomed out, in px: an Index name's. */
export const NAME_READ = 12.5

/** The most a card's header is drawn larger than its size: from afar, a name fills its card up to it. */
export const FAR_ZOOM = 1.6

/** The most a card's state badges are drawn larger: as far as their row's room under the header allows. */
export const BADGES_ZOOM = 1.3

/**
 * How many times their size a card's name, icon and state marks are drawn at `zoom`, so the name
 * reads at `NAME_READ` at least: 1 where it already does, else in steps of an eighth of an
 * octave, so a zoom redraws the cards only where it crosses one; at most `FAR_ZOOM`. Each card
 * draws them as large as its room allows, up to this.
 */
export function readingScale(zoom: number): number {
  const exact = NAME_READ / (FONTS.title.size * zoom)
  return exact <= 1 ? 1 : Math.min(FAR_ZOOM, 2 ** (Math.ceil(Math.log2(exact) * 8) / 8))
}

/** A pill: one line, its name and qualifier, between the cards it links. */
export const PILL = {
  height: 34,
  padX: 10,
  minW: 96,
  maxW: 260,
} as const

/** A tally where the card draws it, from the card's top-left. */
export interface PlacedTally extends SceneTally {
  x: number
  y: number
  width: number
}

/** A rule row where the card draws it, from the top of its rules: its phrase in lines. */
export interface PlacedRule {
  rule: SceneRule
  /** 1 for a row a fold holds: it stands in, with no label */
  depth: 0 | 1
  /** what it decides is said beside its phrase, after its mark (`inlineRule`), not above it */
  inline: boolean
  y: number
  height: number
  lines: string[]
  /** the functions it guards on the line after its phrase, `room` wide: those that fit, then how many more */
  names?: RuleNames
  /** what the row says as a mark, at the glance tier, within its width */
  glance: string
  /** the room its mark and what it decides take before its phrase */
  lead: number
  /** the group it reads in, set apart from the rows of the next */
  group: RuleGroup
}

/** A box's parts and where each one sits, in world units from the box's top-left. */
export interface BoxModel {
  width: number
  height: number
  title: string
  sublabel?: string
  /** the line read under its name, on a card (`SceneNode.subtitle`) */
  subtitle?: string
  /** its header's height: taller where a line reads under its name */
  headerH: number
  /**
   * The name of the frame this box is drawn instead of — a lone Class of another Domain, a lone
   * member of a module — when its title does not say it: it reads at every zoom.
   */
  frame?: string
  counts: SceneCount[]
  tallies: PlacedTally[]
  /** the tallies read on the name's line, beside it: the name cannot grow past them */
  talliesBeside?: true
  badges: SceneBadge[]
  badgesTop: number
  /** the node's note in lines, read from the middle zoom on */
  note?: string[]
  noteTop?: number
  rows: SceneRow[]
  /** the rows are the group's member nodes: each one selects its node */
  memberRows: boolean
  /** some row wears a mark: the rows that wear none keep its place, so the names line up */
  rowGutter: boolean
  /** rows left out past `CARD.maxRows` */
  moreRows: number
  /** an open group read a page at a time (`SceneGroup.pageSize`): the page its rows are */
  pager?: Pager
  rowsTop: number
  /** the node's rules, read from the middle zoom on */
  rules: PlacedRule[]
  rulesTop: number
}

/**
 * The page an open group's rows are, of those it holds: its place (from 0), how many pages, and
 * which members it reads, counted from 1.
 */
export interface Pager {
  page: number
  pages: number
  first: number
  last: number
  total: number
}

/** The page `page` of `total` rows read `size` at a time: the last, at most. */
export function pagerOf(page: number, size: number, total: number): Pager {
  const pages = Math.max(1, Math.ceil(total / size))
  const at = Math.min(pages - 1, Math.max(0, page))
  return { page: at, pages, first: at * size + 1, last: Math.min(total, (at + 1) * size), total }
}

/** A sign's width, as the row draws it. */
export function signWidth(sign: SceneSign, measure: TextMeasure): number {
  if (sign.shape === 'dot') return CARD.signDot
  if (sign.shape === 'glyph')
    return CARD.signGlyph + (sign.text ? measure(sign.text, 'badge') + CARD.signCountGap : 0)
  return measure(sign.text ?? '', 'badge') + CARD.signPadX * 2
}

export function signsWidth(signs: readonly SceneSign[] | undefined, measure: TextMeasure): number {
  if (!signs || signs.length === 0) return 0
  return (
    signs.reduce((total, sign) => total + signWidth(sign, measure), 0) +
    CARD.signGap * (signs.length - 1)
  )
}

/** A badge's width, as the card draws it: a chip, or a state's dot and word. */
export function badgeWidth(badge: SceneBadge, measure: TextMeasure): number {
  const text =
    measure(badge.label, 'badge') + (badge.glyph ? CARD.badgeGlyph + CARD.badgeGlyphGap : 0)
  return badge.dot
    ? text + CARD.badgeDot + CARD.badgeDotGap + CARD.badgeDotPadX * 2
    : text + CARD.badgePadX * 2
}

const tallyWidth = (tally: SceneTally, measure: TextMeasure) =>
  Math.ceil(measure(tally.label, 'badge')) + CARD.tallyDot + CARD.tallyGap + CARD.tallyPadX * 2

/** How many lines tallies this wide take, wrapped `room` wide. */
function tallyLinesIn(widths: readonly number[], room: number): number {
  let lines = 1
  let x = 0
  for (const width of widths) {
    if (x > 0 && x + width > room) {
      lines += 1
      x = 0
    }
    x += width + CARD.badgeGap
  }
  return lines
}

/** The least room tallies this wide need to wrap into `lines` lines at most. */
function tallyRoom(widths: readonly number[], lines: number): number {
  const total = widths.reduce((sum, width) => sum + width, 0) + CARD.badgeGap * (widths.length - 1)
  let room = Math.max(...widths)
  while (room < total && tallyLinesIn(widths, room) > lines) room += 4
  return Math.min(room, total)
}

/** Tallies wrapped into lines `room` wide, each where it is drawn below `top`. */
function placeTallies(
  tallies: readonly SceneTally[],
  room: number,
  top: number,
  measure: TextMeasure,
): PlacedTally[] {
  const placed: PlacedTally[] = []
  let x = 0
  let line = 0
  for (const tally of tallies) {
    const width = tallyWidth(tally, measure)
    if (x > 0 && x + width > room) {
      x = 0
      line += 1
    }
    placed.push({ ...tally, x: CARD.padX + x, y: top + line * CARD.tallyLineH, width })
    x += width + CARD.badgeGap
  }
  return placed
}

/**
 * Where a header's label ends, from the card's left, inside its border: past its name and what is
 * said beside it, or past the line under it where that runs longer.
 */
function labelEnd(
  title: string,
  sublabel: string | undefined,
  measure: TextMeasure,
  subtitle?: string,
): number {
  let end = measure(title, 'title')
  if (sublabel) end += 6 + measure(sublabel, 'sublabel')
  if (subtitle) end = Math.max(end, measure(subtitle, 'subtitle'))
  return CARD.padX + headerIcon(subtitle) + end
}

/** The room a header's icon takes, the gap after it included. */
export const headerIcon = (subtitle: string | undefined): number =>
  subtitle ? CARD.subtitleIcon + CARD.subtitleGap : CARD.icon + CARD.gap

/** A count as every card writes it: `1,274`, never `1274`. */
export const countFigure = (value: number): string => value.toLocaleString('en-US')

function countsWidth(counts: { value: number }[], measure: TextMeasure): number {
  return counts.reduce(
    (total, count) =>
      total + CARD.countGap + CARD.countIcon + 3 + measure(countFigure(count.value), 'count'),
    0,
  )
}

function headerWidth(
  title: string,
  sublabel: string | undefined,
  counts: { value: number }[],
  measure: TextMeasure,
  subtitle?: string,
): number {
  return labelEnd(title, sublabel, measure, subtitle) + countsWidth(counts, measure) + CARD.padX
}

function rowWidth(row: SceneRow, gutter: boolean, measure: TextMeasure): number {
  return (
    CARD.padX * 2 +
    (gutter ? CARD.rowIcon + CARD.rowIconGap : 0) +
    measure(row.label, 'row') +
    (row.nameMark ? CARD.rowMarkGap + (row.nameMark.solid ? CARD.rowSolidMark : CARD.rowMark) : 0) +
    CARD.gap +
    Math.min(140, measure(row.detail ?? '', 'rowDetail')) +
    (row.marks?.length ?? 0) * 14 +
    (row.signs && row.signs.length > 0 ? CARD.gap + signsWidth(row.signs, measure) : 0)
  )
}

/** A junction's side: a small mark, sized so a fan line meets it at its centre. */
export const JUNCTION_SIZE = 12

const EMPTY_PARTS = {
  headerH: CARD.headerH,
  counts: [],
  tallies: [],
  badges: [],
  badgesTop: 0,
  rows: [],
  memberRows: false,
  rowGutter: false,
  moreRows: 0,
  rowsTop: 0,
  rules: [],
  rulesTop: 0,
} as const satisfies Partial<BoxModel>

/**
 * A box's model at one detail. `width`, when given, is the width the box takes — its
 * column's — and what wraps inside it wraps to that width.
 */
export function boxModel(box: Box, detail: Detail, measure: TextMeasure, width?: number): BoxModel {
  if (box.kind === 'junction') {
    return { width: JUNCTION_SIZE, height: JUNCTION_SIZE, title: 'one of', ...EMPTY_PARTS }
  }
  const node = box.kind === 'node' ? box.node : undefined
  const title = box.kind === 'node' ? box.node.label : box.group.label
  const rowsGroup = box.kind === 'group' && box.group.members === 'rows'
  const caption = box.kind === 'node' ? box.caption : undefined
  // A lone box says its frame's name beside its own qualifier, unless that already says it.
  const sublabel =
    [
      node?.sublabel,
      caption !== undefined && node && !namesGroup(caption, node) ? caption : undefined,
    ]
      .filter(Boolean)
      .join(' · ') || (rowsGroup ? box.group.caption : undefined)
  const frame = caption !== undefined && node && !titledAs(caption, node) ? caption : undefined
  if (node?.shape === 'pill') {
    let natural = PILL.padX * 2 + CARD.icon + CARD.gap + measure(title, 'title')
    if (sublabel) natural += 6 + measure(sublabel, 'sublabel')
    if (node.signs && node.signs.length > 0) natural += CARD.gap + signsWidth(node.signs, measure)
    return {
      width:
        width ?? Math.round(Math.min(PILL.maxW, Math.max(PILL.minW, natural + CARD.border * 2))),
      height: PILL.height,
      title,
      ...(sublabel ? { sublabel } : {}),
      ...(frame ? { frame } : {}),
      ...EMPTY_PARTS,
      headerH: PILL.height,
    }
  }
  // A group of rows says what it holds in its caption; a collapsed group of boxes counts it;
  // either reads its own counts where it gives them.
  const counts =
    box.kind === 'node'
      ? (box.node.counts ?? [])
      : (box.group.counts ??
        (rowsGroup
          ? []
          : [
              { label: 'nodes', value: box.members.length },
              ...(box.inner.length > 0 ? [{ label: 'links inside', value: box.inner.length }] : []),
            ]))
  // A group's marks read on its box when collapsed, and on its one card when it holds one.
  const badges = [
    ...(box.kind === 'node' ? [...(box.captionBadges ?? []), ...(box.node.badges ?? [])] : []),
    ...(box.kind === 'group' ? (box.group.badges ?? []) : []),
  ].filter((badge) => detail === 'full' || !badge.near)
  // A group of rows shows its members whenever it is open, a page at a time where it reads so;
  // a card its own rows when near, or at every detail when they are what it is read for.
  const members =
    box.kind === 'group' && box.open
      ? (box.rows ?? []).map((member) => memberRow(member, box.group.label))
      : []
  const pageSize = box.kind === 'group' ? box.group.pageSize : undefined
  const pager =
    pageSize !== undefined && members.length > pageSize
      ? pagerOf(box.kind === 'group' ? (box.page ?? 0) : 0, pageSize, members.length)
      : undefined
  const allRows =
    box.kind === 'group'
      ? pager
        ? members.slice(pager.first - 1, pager.last)
        : members
      : detail === 'full' || node?.rowsAlways
        ? (node?.rows ?? [])
        : []
  const rows = allRows.slice(0, box.kind === 'group' ? CARD.maxMemberRows : CARD.maxRows)
  const moreRows = allRows.length - rows.length
  const tallies = node?.tallies ?? []
  const subtitle = node?.subtitle
  const headerH = subtitle ? CARD.subtitleHeaderH : CARD.headerH

  // an emblem takes its place at the header's right end, after the counts
  const emblemWidth = node?.emblem ? CARD.gap + CARD.emblem : 0
  let natural = headerWidth(title, sublabel, counts, measure, subtitle) + emblemWidth
  if (badges.length > 0) {
    const badgesWidth =
      CARD.padX * 2 +
      badges.reduce((total, badge) => total + badgeWidth(badge, measure), 0) +
      CARD.badgeGap * (badges.length - 1)
    natural = Math.max(natural, badgesWidth)
  }
  // Tallies read on the header line when the card can grow wide enough for them; else they
  // wrap below it, the card as wide as keeps them to `CARD.tallyLines` lines.
  const tallyWidths = tallies.map((tally) => tallyWidth(tally, measure))
  const label = labelEnd(title, sublabel, measure, subtitle)
  const besideWidth =
    tallies.length > 0
      ? label +
        CARD.gap +
        tallyWidths.reduce((sum, one) => sum + one, 0) +
        CARD.badgeGap * (tallies.length - 1) +
        countsWidth(counts, measure) +
        emblemWidth +
        CARD.padX
      : 0
  let most: number = CARD.maxW
  if (tallies.length > 0 && besideWidth <= CARD.tallyBesideW) {
    natural = Math.max(natural, besideWidth)
    most = Math.max(most, besideWidth + CARD.border * 2)
  } else if (tallies.length > 0) {
    natural = Math.max(natural, CARD.padX * 2 + tallyRoom(tallyWidths, CARD.tallyLines))
  }
  // a group read a page at a time is as wide as its widest member on any page: turning a page
  // moves nothing
  const measured = pager ? members : rows
  const rowGutter = measured.some((row) => row.icon?.glyph !== undefined)
  for (const row of measured) natural = Math.max(natural, rowWidth(row, rowGutter, measure))
  // A deck (a group of data) reads its name at the map's reading scale, never fit to its own
  // room: it is as wide as holds its header at the largest (`FAR_ZOOM`).
  if (box.kind === 'group' && box.group.datum)
    natural = Math.max(natural, headerWidth(title, sublabel, counts, measure) * FAR_ZOOM)
  const rules = node?.rules ?? []
  if (rules.length > 0) natural = Math.max(natural, RULE.width)
  if (node?.note) natural = Math.max(natural, NOTE.width)
  // Content is measured inside the card's border; the card is that plus the border.
  const boxWidth =
    width ?? Math.round(Math.min(most, Math.max(CARD.minW, natural + CARD.border * 2)))

  let height = headerH
  const beside = tallies.length > 0 && besideWidth <= boxWidth - CARD.border * 2
  let placedTallies: PlacedTally[]
  if (beside) {
    let x = label + CARD.gap
    placedTallies = tallies.map((tally, index) => {
      const placed = {
        ...tally,
        x,
        y: (headerH - CARD.tallyH) / 2,
        width: tallyWidths[index]!,
      }
      x += tallyWidths[index]! + CARD.badgeGap
      return placed
    })
  } else {
    placedTallies = placeTallies(
      tallies,
      boxWidth - CARD.border * 2 - CARD.padX * 2,
      height - 6,
      measure,
    )
    if (placedTallies.length > 0) height += placedTallies.at(-1)!.y - (height - 6) + CARD.tallyLineH
  }
  const badgesTop = height - 6
  if (badges.length > 0) height += CARD.badgeRowH
  const noteTop = height + (badges.length > 0 ? NOTE.afterBadges : NOTE.top)
  const note = node?.note
    ? fitLines(node.note, boxWidth - CARD.border * 2 - CARD.padX * 2, NOTE.lines, measure)
    : []
  if (note.length > 0) height = noteTop + note.length * NOTE.lineH + NOTE.bottom
  const rowsTop = height
  // every page of a group's rows takes a whole page's room, its pager after it
  if (pager) height += CARD.rowsPad * 2 + (pageSize! + 1) * CARD.rowH
  else if (rows.length > 0)
    height += CARD.rowsPad * 2 + (rows.length + (moreRows > 0 ? 1 : 0)) * CARD.rowH
  const rulesTop = height
  const placedRules = placeRules(rules, boxWidth - CARD.border * 2 - CARD.padX * 2, measure)
  if (placedRules.length > 0) {
    const last = placedRules.at(-1)!
    height += last.y + last.height + RULE.pad
  }

  return {
    width: boxWidth,
    height: Math.round(height),
    title,
    ...(sublabel ? { sublabel } : {}),
    ...(subtitle ? { subtitle } : {}),
    headerH,
    ...(frame ? { frame } : {}),
    counts,
    tallies: placedTallies,
    ...(beside ? { talliesBeside: true as const } : {}),
    badges,
    badgesTop,
    ...(note.length > 0 ? { note, noteTop } : {}),
    rows,
    memberRows: rowsGroup,
    rowGutter,
    moreRows,
    ...(pager ? { pager } : {}),
    rowsTop,
    rules: placedRules,
    rulesTop,
  }
}

/**
 * Rule rows `room` wide, each at its offset from the rows' top; an open fold's rows after it.
 * No two rows of a card read the same: rows whose lines would, though their rules differ,
 * read whole; rows whose marks would read from where they part.
 */
function placeRules(rules: readonly SceneRule[], room: number, measure: TextMeasure): PlacedRule[] {
  const drawn: { rule: SceneRule; depth: 0 | 1 }[] = []
  for (const rule of rules) {
    drawn.push({ rule, depth: 0 })
    if (rule.open || rule.raised)
      for (const row of rule.rows ?? []) drawn.push({ rule: row, depth: 1 })
  }
  const widthOf = (depth: 0 | 1) => room - (depth === 1 ? RULE.indent : 0)
  const column = opColumn(measure)
  const textRoom = (rule: SceneRule, depth: 0 | 1) => widthOf(depth) - ruleLead(rule, depth, column)
  // a fold's rows read in its group
  const groups: RuleGroup[] = []
  drawn.forEach(({ rule, depth }, index) =>
    groups.push(depth === 1 ? groups[index - 1]! : ruleGroupOf(rule)),
  )
  const fitted = drawn.map(({ rule, depth }) =>
    fitLines(rule.text, textRoom(rule, depth), RULE.lines, measure),
  )
  const said = new Map<string, Set<string>>()
  fitted.forEach((lines, index) => {
    const key = lines.join('\n')
    said.set(key, new Set([...(said.get(key) ?? []), drawn[index]!.rule.text]))
  })
  const glanceRoom = (rule: SceneRule, depth: 0 | 1) =>
    widthOf(depth) - RULE.glanceInset - glanceLead(rule)
  const marks = drawn.map(({ rule, depth }) =>
    glanceIn(rule, depth, glanceRoom(rule, depth), measure),
  )
  const placed: PlacedRule[] = []
  let y = RULE.pad
  drawn.forEach(({ rule, depth }, index) => {
    if (index > 0 && groups[index] !== groups[index - 1]) y += RULE.groupGap
    const clash = said.get(fitted[index]!.join('\n'))!.size > 1
    const lines = clash ? wrapped(rule.text, textRoom(rule, depth), measure) : fitted[index]!
    const names =
      rule.names && rule.names.length > 0
        ? namesIn(rule.names, textRoom(rule, depth), measure)
        : undefined
    const inline = inlineRule(rule, depth)
    const height =
      RULE.padY * 2 +
      (depth === 0 && !inline ? RULE.labelH : 0) +
      lines.length * RULE.lineH +
      (names ? RULE.namesH : 0)
    const alike = drawn.filter(
      (other, at) =>
        at !== index && marks[at] === marks[index] && saying(other) !== saying(drawn[index]!),
    )
    const glance =
      alike.length > 0
        ? glanceIn(rule, depth, glanceRoom(rule, depth), measure, alike.map(saying))
        : marks[index]!
    placed.push({
      rule,
      depth,
      inline,
      y,
      height,
      lines,
      ...(names ? { names } : {}),
      glance,
      lead: ruleLead(rule, depth, column),
      group: groups[index]!,
    })
    y += height
  })
  return placed
}

/** What a row says as a mark, longest first: a head, then what it counts after it. */
function sayingsOf(rule: SceneRule, depth: 0 | 1): [head: string, tail: string][] {
  const names = rule.names ?? []
  const more = names.length > 1 ? ` +${names.length - 1}` : ''
  // A function's row says it is a call where room allows: a Method may be named as an
  // operation is (`create`).
  if (depth === 1)
    return names.length === 0
      ? [[plainPhrase(rule.text), '']]
      : [
          [`call · ${names[0]!.label}`, more],
          [names[0]!.label, more],
        ]
  if (rule.holds) {
    const count = rule.holds.length
    const unwritten = (rule.rows ?? [])
      .filter((row) => row.unwritten)
      .reduce((total, row) => total + Math.max(1, row.names?.length ?? 0), 0)
    const what = rule.tone === 'what' ? `${count} constraints` : `${count} calls`
    return unwritten > 0
      ? [
          [`${what} · ${unwritten} unwritten`, ''],
          [what, ''],
        ]
      : [[what, '']]
  }
  if (names.length > 0)
    return [
      [`call · ${names[0]!.label}`, more],
      [names[0]!.label, more],
    ]
  return [[rule.label, '']]
}

/** The head of a row's shortest saying: what its mark is cut from. */
const saying = ({ rule, depth }: { rule: SceneRule; depth: 0 | 1 }) =>
  sayingsOf(rule, depth).at(-1)![0]

/**
 * What a row says as a mark, `room` wide: what it decides and how much (`12 calls · 1
 * unwritten`, `4 constraints`), or the first function it guards (`call · rename +2`). Where that
 * is too wide, its shorter saying (`rename +2`), then that saying's head cut, ending with "…"
 * before what it counts. A mark that would read like those of `apart` — the heads of other
 * rows of its card — keeps where it parts from them: it reads from the earliest word that
 * leaves that place in its room, after "…".
 */
export function glanceIn(
  rule: SceneRule,
  depth: 0 | 1,
  room: number,
  measure: TextMeasure,
  apart: readonly string[] = [],
): string {
  const font: FontRole = depth === 1 ? 'ruleGlanceInner' : 'ruleGlance'
  const sayings = sayingsOf(rule, depth)
  for (const [head, tail] of sayings) if (measure(head + tail, font) <= room) return head + tail
  const [head, tail] = sayings.at(-1)!
  const parts = Math.max(0, ...apart.map((other) => partsAt(head, other)))
  const starts = [0, ...[...head.matchAll(/ (?!· )(?=\S)/gu)].map((space) => space.index + 1)]
  const cut = (start: number, kept: number) =>
    `${start > 0 ? '…' : ''}${head.slice(start, kept).trimEnd()}${kept < head.length ? '…' : ''}${tail}`
  let best = ''
  for (const start of starts.filter((each) => each <= parts)) {
    let kept = head.length
    while (kept > Math.max(start + 1, parts + 1) && measure(cut(start, kept), font) > room)
      kept -= 1
    best = cut(start, kept)
    if (measure(best, font) <= room) return best
  }
  return best
}

/** Where `head` parts from `other`: the first character they do not share. */
function partsAt(head: string, other: string): number {
  let at = 0
  while (at < head.length && at < other.length && head[at] === other[at]) at += 1
  return Math.min(at, head.length - 1)
}

/** The names a rule row draws on its line: those shown, how many more, the line's width. */
export interface RuleNames {
  shown: SceneRuleName[]
  more: number
  room: number
}

/**
 * The names that fit on one line `room` wide, in order, and how many more there are. Names
 * `wanted` — those the selection lights — are drawn before any other, so a lit one never hides
 * in what is counted; the line keeps its height whichever it draws.
 */
export function namesIn(
  names: readonly SceneRuleName[],
  room: number,
  measure: TextMeasure,
  wanted: (name: SceneRuleName) => boolean = () => false,
): RuleNames {
  const first = [...names.filter(wanted), ...names.filter((name) => !wanted(name))]
  const shownOf = (count: number) => {
    const picked = new Set(first.slice(0, count))
    return names.filter((name) => picked.has(name))
  }
  const width = (count: number) =>
    measure(
      shownOf(count)
        .map((name) => name.label)
        .join(', ') + (count < names.length ? `, +${names.length - count}` : ''),
      'ruleLabel',
    )
  let count = names.length
  while (count > 1 && width(count) > room) count -= 1
  return { shown: shownOf(count), more: names.length - count, room }
}

/**
 * How wide a row's phrase reads: its words, and each Role it names as its token draws it
 * (`.scene-rule-role`): a key, its name, its Domain after it where it is foreign.
 */
export function phraseWidth(text: string, measure: TextMeasure): number {
  return phraseParts(text).reduce(
    (total, part) =>
      total +
      (typeof part === 'string'
        ? measure(part, 'ruleText')
        : RULE.roleGlyph +
          RULE.roleGap +
          RULE.rolePadX * 2 +
          measure(part.name, 'row') +
          (part.domain === undefined
            ? 0
            : RULE.roleGap + measure(`· ${part.domain}`, 'ruleLabel'))),
    0,
  )
}

/** Words wrapped into lines `room` wide, each line as many words as fit. */
function wrapped(text: string, room: number, measure: TextMeasure): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of phraseWords(text)) {
    const next = line ? `${line} ${word}` : word
    if (line && phraseWidth(next, measure) > room) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

/**
 * A phrase in at most `most` lines `room` wide: whole where it fits, else its first lines,
 * the last ending with "…" after the words that still fit. It is never cut in its middle.
 */
export function fitLines(text: string, room: number, most: number, measure: TextMeasure): string[] {
  const whole = wrapped(text, room, measure)
  if (whole.length <= most) return whole
  const lines = whole.slice(0, most)
  const words = phraseWords(lines[most - 1]!)
  const ended = () => `${words.join(' ').replace(/[\s,;:]+$/u, '')}…`
  while (words.length > 1 && phraseWidth(ended(), measure) > room) words.pop()
  lines[most - 1] = ended()
  return lines
}

/**
 * A member node as its group's row: its icon, its name and the mark after it, its qualifier
 * unless it says the group's name again, its signs.
 */
function memberRow(node: SceneNode, group: string): SceneRow {
  return {
    id: node.id,
    ...(node.anchor ? { anchor: node.anchor } : {}),
    ...(node.anchorDomain ? { anchorDomain: node.anchorDomain } : {}),
    ...(node.icon ? { icon: node.icon } : {}),
    label: node.label,
    ...(node.nameMark ? { nameMark: node.nameMark } : {}),
    ...(node.hint ? { hint: node.hint } : {}),
    ...(node.sublabel && !repeatsGroup(group, node.sublabel) ? { detail: node.sublabel } : {}),
    ...(node.signs && node.signs.length > 0 ? { signs: node.signs } : {}),
    ...(node.datum ? { datum: true as const } : {}),
  }
}

/** The rect of `node`'s row in the box of the group that draws it as one, when it shows. */
export function rowRect(
  model: BoxModel | undefined,
  rect: Rect | undefined,
  node: string,
): Rect | undefined {
  if (!model?.memberRows || !rect) return undefined
  const index = model.rows.findIndex((row) => row.id === node)
  if (index < 0) return undefined
  return {
    x: rect.x,
    y: rect.y + CARD.border * 2 + model.rowsTop + CARD.rowsPad + index * CARD.rowH,
    width: rect.width,
    height: CARD.rowH,
  }
}
