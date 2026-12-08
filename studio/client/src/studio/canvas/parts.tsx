/**
 * The marks the canvas draws in HTML: cards, collapsed groups, junctions, module regions and,
 * on a canvas of several Domains, each Domain's area. Each part lays itself out at the offsets its `BoxModel` computed, so what
 * renders is exactly what the layout reserved.
 */

import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'

import { concreteAnchorKind } from '@shared/comment-anchors'
import {
  Box as BoxIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Layers,
  Spline,
} from 'lucide-react'
import { memo } from 'react'

import { useRefreshed } from '@/lib/repositories'
import { domainAnchorRef } from '@/lib/targets'
import { cn } from '@/lib/utils'

import type { Box, JunctionBox } from '../scene/arrange'
import type {
  SceneArea,
  SceneBadge,
  SceneEmblem,
  SceneGlyph,
  SceneGroup,
  SceneRow,
  SceneSign,
  SceneTone,
} from '../scene/types'
import type { Emphasis } from './emphasis'
import type { Rect } from './geometry'
import type { Tier } from './viewport'

import { DomainIcon } from '../domain-icon'
import { domainNodeId } from '../project/map'
import { ProviderMarks } from '../provider-mark'
import { ConstraintMark, RuleMark, RuleMarks } from '../rules/rule-mark'
import { phraseParts } from '../scene/role-word'
import { blankIcon } from '../scene/types'
import { SchemaIcon } from '../schema-icon'
import { AREA_HEADER } from './areas'
import { commentTarget } from './comment-target'
import { GLYPH_COLOR, GLYPHS } from './glyphs'
import { measureText } from './measure'
import {
  BADGES_ZOOM,
  badgeWidth,
  type BoxModel,
  CARD,
  countFigure,
  groupMarked,
  headerIcon,
  namesIn,
  type Pager,
  PILL,
  type PlacedRule,
  REGION_HEADER,
  RULE,
  type RuleGroup,
} from './metrics'
import { NodeCommentPin } from './node-comment-pin'
import { moduleTint } from './palette'
import { INKED, TONE_CHIP, TONE_COLOR, TONE_INK, TONE_TEXT } from './tones'

function Pin({ domainId, anchor, excerpt }: { domainId: string; anchor: string; excerpt: string }) {
  const kind = concreteAnchorKind(anchor)
  if (!kind) return null
  return <NodeCommentPin domainId={domainId} anchorRef={anchor} kind={kind} excerpt={excerpt} />
}

type CardBox = Exclude<Box, JunctionBox>

interface BoxViewProps {
  box: CardBox
  model: BoxModel
  rect: Rect
  hue?: number
  tier: Tier
  /** how many times their size names, icons and state marks are drawn at the zoom shown (`readingScale`) */
  reading?: number
  emphasis: Emphasis
  selected: boolean
  /** the pointer is on this box or on what it stands for */
  hovered?: boolean
  domainId: string
  leaving?: boolean
  onToggleGroup: (group: string) => void
  /** opens or shuts a fold of the card's rules, for good */
  onToggleFold?: (fold: string) => void
  /** turns an open group read a page at a time to another page */
  onPage?: (group: string, page: number) => void
  /** drawn over the map: a selection opened its folds, and the card stands taller than its place */
  raised?: boolean
  /**
   * for a group of rows or a card of rules: the selected id, the id under the pointer, and
   * the nodes or rules lit
   */
  selectedId?: string
  hoveredId?: string | null
  litNodes?: ReadonlySet<string> | null
  litRules?: ReadonlySet<string> | null
  /** for a card of rules: the rules asked for by their own id, whose names light in their rows */
  litNames?: ReadonlySet<string> | null
}

function boxAnchor(box: CardBox): { ref: string; excerpt: string; domainId?: string } {
  if (box.kind === 'node')
    return {
      ref: box.node.anchor ?? box.node.id,
      excerpt: box.node.label,
      ...(box.node.anchorDomain ? { domainId: box.node.anchorDomain } : {}),
    }
  return {
    ref: box.group.anchor ?? box.group.id,
    excerpt: box.group.label,
    ...(box.group.anchorDomain ? { domainId: box.group.anchorDomain } : {}),
  }
}

/**
 * What a group holds, read after its toggle and before its name: another Domain's own icon, else
 * its kind's glyph cut out of a chip of its hue (`SceneGroup.glyph`); nothing for a module.
 */
function GroupMark({ group, chip }: { group: SceneGroup; chip: string }) {
  if (group.domain)
    return (
      <DomainIcon
        origin={group.domain.origin}
        {...(group.domain.svg ? { svg: group.domain.svg } : {})}
        className="size-(--card-icon)"
      />
    )
  if (!group.glyph) return null
  return (
    <GlyphMark
      glyph={group.glyph}
      solid
      chip={chip}
      className="scene-group-mark size-(--card-icon)"
    />
  )
}

/** One box: a card, or a collapsed group. */
export const BoxView = memo(function BoxView({
  box,
  model,
  rect,
  hue,
  tier,
  reading = 1,
  emphasis,
  selected,
  hovered,
  domainId,
  leaving,
  onToggleGroup,
  onToggleFold,
  onPage,
  raised,
  selectedId,
  hoveredId,
  litNodes,
  litRules,
  litNames,
}: BoxViewProps) {
  // a Project Domain's card, when a fast-forward just moved its code
  const refreshed = useRefreshed(
    (state) =>
      state.domains.size > 0 && [...state.domains].some((id) => domainNodeId(id) === box.id),
  )
  const tint = hue === undefined ? undefined : moduleTint(hue)
  // a group of data (a Class's constants) wears its tone, and its own look for a selection
  const datum = box.kind === 'group' && box.group.datum === true
  const tone = box.kind === 'node' ? (box.node.tone ?? 'node') : datum ? 'core' : 'node'
  const mark = tint?.mark ?? TONE_COLOR[tone]
  const anchor = boxAnchor(box)
  const far = tier === 'far'
  const pill = box.kind === 'node' && box.node.shape === 'pill'
  const emblem = box.kind === 'node' ? box.node.emblem : undefined
  const signed = pill && !far && box.node.signs !== undefined && box.node.signs.length > 0
  const header = headerOf(
    model,
    far,
    signed ? 1 : reading,
    pill ? PILL.height : model.headerH,
    emblem !== undefined,
    datum,
    box.kind === 'group' && groupMarked(box.group),
  )
  // the line under the name reads from the middle zoom on; from afar, the name alone
  const subtitle = far ? undefined : model.subtitle
  const badgesZoom = badgesZoomOf(model, reading)
  const open = box.kind === 'group' && box.open === true
  const icon = box.kind === 'node' ? box.node.icon : undefined
  const GlyphIcon = box.kind === 'group' ? Layers : icon?.glyph ? GLYPHS[icon.glyph] : BoxIcon
  const style = {
    transform: `translate(${rect.x}px, ${rect.y}px)`,
    width: rect.width,
    height: rect.height,
    '--box-mark': mark,
    ...(box.kind === 'group' && tint ? { background: tint.surface, borderColor: tint.border } : {}),
    ...(selected && !datum
      ? { background: tint?.wash, borderColor: mark, boxShadow: `0 0 0 2px ${mark}` }
      : {}),
  } as CSSProperties

  return (
    <div
      data-box-id={box.id}
      data-box-kind={box.kind}
      data-shape={pill ? 'pill' : undefined}
      data-hover-id={box.id}
      data-emphasis={emphasis}
      data-selected={selected || undefined}
      data-hovered={hovered || undefined}
      data-leaving={leaving || undefined}
      data-muted={tone === 'muted' || undefined}
      data-absent={(box.kind === 'node' && box.node.absent) || undefined}
      data-faded={(box.kind === 'node' && box.node.faded) || undefined}
      data-unmarked={(box.kind === 'node' && box.node.unmarked) || undefined}
      data-datum={datum || undefined}
      data-domain={(box.kind === 'group' && box.group.domain !== undefined) || undefined}
      data-open={open || undefined}
      data-subtitle={model.subtitle !== undefined || undefined}
      data-raised={raised || undefined}
      data-refreshed={refreshed || undefined}
      {...commentTarget(anchor.ref, anchor.excerpt, anchor.domainId)}
      className="scene-box"
      style={style}
    >
      <div
        className="scene-box-header"
        style={header.style}
        // a pill is its header: what it says beyond its name, on hover
        title={pill ? box.node.hint : undefined}
      >
        {box.kind === 'group' ? (
          <>
            <button
              type="button"
              aria-label={`${open ? 'Collapse' : 'Expand'} ${box.group.label}`}
              title={open ? 'Collapse the module' : 'Expand the module'}
              className="scene-box-toggle"
              onPointerDown={stopPointer}
              onClick={(event) => {
                event.stopPropagation()
                onToggleGroup(box.id)
              }}
            >
              {open ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
            <GroupMark group={box.group} chip={mark} />
          </>
        ) : icon?.domain ? (
          <DomainIcon
            origin={icon.domain.origin}
            {...(icon.domain.svg ? { svg: icon.domain.svg } : {})}
            className="size-(--card-icon)"
          />
        ) : icon?.providers ? (
          <ProviderMarks
            providers={icon.providers}
            size={model.subtitle ? CARD.subtitleIcon : CARD.icon}
          />
        ) : icon?.svg ? (
          <SchemaIcon svg={icon.svg} className="size-(--card-icon)" style={{ color: mark }} />
        ) : blankIcon(icon) ? (
          <span aria-hidden className="size-(--card-icon) shrink-0" />
        ) : (
          <GlyphIcon className="size-(--card-icon) shrink-0" style={{ color: mark }} />
        )}
        {subtitle ? (
          <span className="scene-box-names">
            <span className="scene-box-name-line">
              <span className="scene-box-title">{model.title}</span>
              {model.sublabel && <span className="scene-box-sublabel">{model.sublabel}</span>}
            </span>
            <span className="scene-box-subtitle">{subtitle}</span>
          </span>
        ) : (
          <>
            {/* a deck's name, cut short where its room runs out, is said whole on hover */}
            <span className="scene-box-title" title={datum ? model.title : undefined}>
              {model.title}
            </span>
            {(far ? model.frame : model.sublabel) && (
              <span className="scene-box-sublabel">{far ? model.frame : model.sublabel}</span>
            )}
          </>
        )}
        {pill && !far && box.node.signs && box.node.signs.length > 0 && (
          <Signs signs={box.node.signs} />
        )}
        {header.counts > 0 && (
          <span className="scene-box-counts">
            {model.counts.slice(0, header.counts).map((count) => (
              <span
                key={count.label}
                title={`${countFigure(count.value)} ${count.label}`}
                className="scene-box-count"
              >
                {datum ? (
                  // a collection's count is what it is read for: a figure alone, to the fore
                  countFigure(count.value)
                ) : (
                  <>
                    {count.glyph ? (
                      <CountGlyph glyph={count.glyph} tone={count.tone} />
                    ) : count.label === 'relationships' || count.label === 'links inside' ? (
                      <Spline className="size-(--card-count-icon)" />
                    ) : count.label.toLowerCase() === 'nodes' || count.label === 'Node' ? (
                      <BoxIcon className="size-(--card-count-icon)" />
                    ) : (
                      <span className="scene-box-count-dot" />
                    )}
                    {count.tone ? (
                      <span style={{ color: TONE_INK[count.tone] }}>
                        {countFigure(count.value)}
                      </span>
                    ) : (
                      countFigure(count.value)
                    )}
                  </>
                )}
              </span>
            ))}
          </span>
        )}
        {emblem && header.emblem && <EmblemMark emblem={emblem} className="scene-box-emblem" />}
      </div>
      {!far &&
        model.tallies.map((tally) => (
          <span
            key={tally.label}
            className="scene-box-tally"
            title={tally.title ?? tally.label}
            style={
              {
                left: tally.x,
                top: tally.y,
                width: tally.width,
                '--tally-tone': TONE_COLOR[tally.tone ?? 'muted'],
                '--tally-ink': TONE_INK[tally.tone ?? 'muted'],
              } as CSSProperties
            }
          >
            <span className="scene-box-tally-dot" />
            {tally.label}
          </span>
        ))}
      {!far && model.badges.length > 0 && (
        <div
          className="scene-box-badges"
          style={
            badgesZoom === 1
              ? { top: model.badgesTop }
              : { top: model.badgesTop / badgesZoom, zoom: badgesZoom }
          }
        >
          {model.badges.map((badge) => (
            <BadgeView key={badge.label} badge={badge} />
          ))}
        </div>
      )}
      {model.rows.length > 0 && (
        <div className="scene-box-rows" style={{ top: model.rowsTop }}>
          {model.rows.map((row) => (
            <div
              key={row.id}
              className="scene-box-row"
              title={row.hint}
              {...(model.memberRows ? memberRowData(row, selectedId, hoveredId, litNodes) : {})}
              data-datum={row.datum || undefined}
              {...commentTarget(row.anchor, row.label, row.anchorDomain)}
            >
              {row.icon?.glyph ? (
                <GlyphMark
                  glyph={row.icon.glyph}
                  title={row.icon.title}
                  className="scene-box-row-icon"
                />
              ) : (
                // a row whose kind nothing tells keeps its place in a list whose others wear one
                model.rowGutter && <span aria-hidden className="scene-box-row-icon" />
              )}
              <span className="scene-box-row-label">{row.label}</span>
              {row.nameMark && <GlyphMark {...row.nameMark} className="scene-box-row-name-mark" />}
              {row.detail && <span className="scene-box-row-detail">{row.detail}</span>}
              {row.signs && row.signs.length > 0 && <Signs signs={row.signs} />}
            </div>
          ))}
          {model.moreRows > 0 && (
            <div className="scene-box-row scene-box-row-more">+{model.moreRows} more</div>
          )}
          {model.pager && (
            <PagerView
              pager={model.pager}
              label={box.kind === 'group' ? box.group.label : model.title}
              onPage={(page) => onPage?.(box.id, page)}
            />
          )}
        </div>
      )}
      {model.rules.length > 0 && (
        <div
          className="scene-rules"
          style={{ top: model.rulesTop, height: model.height - model.rulesTop }}
        >
          {groupsOf(model.rules).map((group) => (
            <div
              key={group.y}
              aria-hidden
              className="scene-rule-group"
              data-rule-group={group.group}
              style={{ top: group.y - 2, height: group.height + 4 }}
            />
          ))}
          {model.rules.map((placed) => (
            <RuleRowView
              key={placed.rule.id}
              placed={placed}
              selectedId={selectedId}
              hoveredId={hoveredId}
              litRules={litRules}
              litNames={litNames}
              onToggleFold={onToggleFold}
            />
          ))}
        </div>
      )}
      {!leaving && (
        <Pin domainId={anchor.domainId ?? domainId} anchor={anchor.ref} excerpt={anchor.excerpt} />
      )}
    </div>
  )
})

/**
 * An open group's pager, under its last row's place: the members its page reads, of how many,
 * between a step back and a step on.
 */
function PagerView({
  pager,
  label,
  onPage,
}: {
  pager: Pager
  label: string
  onPage: (page: number) => void
}) {
  const step = (by: -1 | 1) => (event: ReactMouseEvent) => {
    event.stopPropagation()
    onPage(pager.page + by)
  }
  return (
    <div className="scene-box-row scene-box-pager" data-pager={`${pager.page + 1}/${pager.pages}`}>
      <button
        type="button"
        aria-label={`Previous ${label} page`}
        title="Previous page"
        className="scene-box-pager-step"
        disabled={pager.page === 0}
        onPointerDown={stopPointer}
        onClick={step(-1)}
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <span className="scene-box-pager-count">
        {pager.first}–{pager.last} of {pager.total}
      </span>
      <button
        type="button"
        aria-label={`Next ${label} page`}
        title="Next page"
        className="scene-box-pager-step"
        disabled={pager.page === pager.pages - 1}
        onPointerDown={stopPointer}
        onClick={step(1)}
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

/** The groups a card's rows read in, each where its rows stand: what draws them apart. */
function groupsOf(rules: readonly PlacedRule[]): { group: RuleGroup; y: number; height: number }[] {
  const groups: { group: RuleGroup; y: number; height: number }[] = []
  for (const placed of rules) {
    const last = groups.at(-1)
    if (last?.group === placed.group) last.height = placed.y + placed.height - last.y
    else groups.push({ group: placed.group, y: placed.y, height: placed.height })
  }
  return groups
}

/**
 * A line of a row's phrase: its words, and each Role it names as a token, as the rule's page
 * draws it (`scene/role-word`): a key, its name, its Domain after it where it is foreign.
 */
function PhraseLine({ line }: { line: string }) {
  return phraseParts(line).map((part, index) =>
    typeof part === 'string' ? (
      part
    ) : (
      <span key={index} className="scene-rule-role" data-rule-role={part.name}>
        <KeyRound aria-hidden />
        <span className="scene-rule-role-name">{part.name}</span>
        {part.domain !== undefined && (
          <span className="scene-rule-role-domain">· {part.domain}</span>
        )}
      </span>
    ),
  )
}

/**
 * A rule row, in the hue of the operation it decides (a constraint's in its own). One rule of an
 * operation starts with its mark — whom it admits, hollow where the Kernel's default applies —
 * and what it decides, its phrase beside them; a fold or a constraint says what it is above its
 * phrase, a fold with its chevron, which opens or shuts it for good, and the marks of the rules
 * it holds. A row a fold holds starts with its mark. The functions a row guards follow its
 * phrase, each selecting its function. It selects itself, and lights what it walks under the
 * pointer. Where phrases no longer read (`data-glance` on the canvas) it is a block in its hue,
 * hollow where nothing is written, its marks then what it decides and how much.
 */
function RuleRowView({
  placed,
  selectedId,
  hoveredId,
  litRules,
  litNames,
  onToggleFold,
}: {
  placed: PlacedRule
  selectedId?: string
  hoveredId?: string | null
  /** lit with the selection, dim beside it, or neither while nothing of the card is lit */
  litRules?: ReadonlySet<string> | null
  litNames?: ReadonlySet<string> | null
  onToggleFold?: (fold: string) => void
}) {
  const { rule, depth, lines, inline } = placed
  const names = litNamesOf(placed, selectedId, litNames)
  // what "+N" counts: lit with them when the selection lights any
  const counted = (rule.names ?? []).filter((name) => !names?.shown.includes(name))
  const indent = depth === 1 ? RULE.indent : 0
  const fold = rule.holds !== undefined
  const drawnOpen = rule.open === true || rule.raised === true
  const lit = litRules ? litRules.has(rule.id) : undefined
  const partly = fold && rule.rows?.some((row) => row.unwritten)
  const { lead } = placed
  const mark = rule.marks?.[0]
  return (
    <div
      data-rule-id={rule.id}
      data-select-id={rule.id}
      data-hover-id={rule.id}
      data-rule-tone={rule.tone}
      data-rule-op={rule.op}
      data-inline={inline || undefined}
      data-lead={lead > 0 || undefined}
      data-unwritten={rule.unwritten || undefined}
      data-unread={rule.unread || undefined}
      data-partly={partly || undefined}
      data-fold={fold ? (drawnOpen ? 'open' : 'shut') : undefined}
      data-kept={rule.open || undefined}
      data-depth={depth}
      data-selected={rule.id === selectedId || undefined}
      data-hovered={rule.id === hoveredId || undefined}
      data-lit={lit === undefined ? undefined : lit ? 'lit' : 'dim'}
      data-emphasis={rule.emphasis}
      title={rule.title}
      className="scene-rule"
      style={
        {
          top: placed.y,
          height: placed.height,
          left: CARD.padX - 4 + indent,
          right: CARD.padX - 4,
          padding: `${RULE.padY}px 4px`,
          ...(rule.op ? { '--rule-tone': TONE_COLOR[rule.op] } : {}),
          ...(rule.op && INKED.has(rule.op) ? { '--rule-ink': TONE_INK[rule.op] } : {}),
        } as CSSProperties
      }
    >
      {lead > 0 && (
        <span className="scene-rule-lead" style={{ width: lead, height: RULE.lineH }}>
          {mark && <RuleMark mark={mark} title={null} />}
          {inline && <span className="scene-rule-label">{rule.label}</span>}
        </span>
      )}
      {depth === 0 && !inline && (
        <span className="scene-rule-head" style={{ height: RULE.labelH }}>
          {fold && (
            <button
              type="button"
              className="scene-rule-chevron"
              aria-expanded={drawnOpen}
              aria-label={`${rule.open ? 'Shut' : 'Keep open'} ${rule.label}`}
              title={
                rule.open
                  ? 'Shut this fold'
                  : rule.raised
                    ? 'Keep this fold open: the map makes room for it'
                    : 'Open this fold: the map makes room for it'
              }
              data-fold-toggle={rule.id}
              onPointerDown={stopPointer}
              onClick={(event) => {
                event.stopPropagation()
                onToggleFold?.(rule.id)
              }}
            >
              {drawnOpen ? <ChevronDown /> : <ChevronRight />}
            </button>
          )}
          {rule.tone === 'what' ? <ConstraintMark /> : <RuleMarks marks={rule.marks ?? []} />}
          <span className="scene-rule-label">{rule.label}</span>
        </span>
      )}
      <span className="scene-rule-body">
        <span className="scene-rule-text">
          {lines.map((line, index) => (
            <span key={index} className="scene-rule-line" style={{ height: RULE.lineH }}>
              <PhraseLine line={line} />
            </span>
          ))}
        </span>
        {names && (
          <span className="scene-rule-names" style={{ height: RULE.namesH }}>
            {names.shown.map((name, index) => (
              <span key={name.id}>
                {index > 0 && ', '}
                <span
                  className="scene-rule-name"
                  data-rule-name={name.id}
                  data-select-id={name.id}
                  data-selected={name.id === selectedId || undefined}
                  data-lit={litNames?.has(name.rule) || undefined}
                  title={`Select ${name.label}`}
                >
                  {name.label}
                </span>
              </span>
            ))}
            {names.more > 0 && (
              <>
                {', '}
                <span
                  className="scene-rule-more"
                  data-lit={counted.some((name) => litNames?.has(name.rule)) || undefined}
                  title={counted.map((name) => name.label).join(', ')}
                >
                  +{names.more}
                </span>
              </>
            )}
          </span>
        )}
      </span>
      <span className="scene-rule-glance" aria-hidden>
        {(rule.marks?.length ?? 0) > 0 && (
          <RuleMarks
            marks={rule.marks!.slice(0, RULE.glanceMarks)}
            className="scene-glance-marks"
          />
        )}
        <span className="scene-glance-words">{placed.glance}</span>
      </span>
    </div>
  )
}

/**
 * The names a row draws: as placed, unless the selection lights one that is counted in its
 * "+N" — then that one is drawn by name, in place of names that are not lit.
 */
function litNamesOf(
  placed: PlacedRule,
  selectedId: string | undefined,
  litNames: ReadonlySet<string> | null | undefined,
): PlacedRule['names'] {
  const { names, rule } = placed
  if (!names || names.more === 0 || !rule.names) return names
  const wanted = (name: { id: string; rule: string }) =>
    name.id === selectedId || litNames?.has(name.rule) === true
  const hidden = rule.names.filter((name) => !names.shown.includes(name))
  return hidden.some(wanted) ? namesIn(rule.names, names.room, measureText, wanted) : names
}

/** A member row selects, lights and peeks its node, as its card would. */
function memberRowData(
  row: SceneRow,
  selectedId: string | undefined,
  hoveredId: string | null | undefined,
  litNodes: ReadonlySet<string> | null | undefined,
) {
  return {
    'data-member': '',
    'data-hover-id': row.id,
    'data-select-id': row.id,
    'data-selected': row.id === selectedId || undefined,
    'data-hovered': row.id === hoveredId || undefined,
    'data-emphasis': litNodes ? (litNodes.has(row.id) ? 'lit' : 'dim') : undefined,
  }
}

/** Marks read at a glance on a row: a dot per verb, a glyph, a short word; each says itself on hover. */
function Signs({ signs }: { signs: readonly SceneSign[] }) {
  return (
    <span className="scene-row-signs">
      {signs.map((sign, index) => {
        const color = TONE_COLOR[sign.tone ?? 'muted']
        const ink = TONE_INK[sign.tone ?? 'muted']
        const key = `${sign.shape}:${sign.glyph ?? sign.text ?? sign.tone ?? ''}:${index}`
        if (sign.shape === 'dot')
          return (
            <span
              key={key}
              title={sign.title}
              className="scene-row-sign-dot"
              style={{ background: color }}
            />
          )
        if (sign.shape === 'glyph' && sign.glyph) {
          const Glyph = GLYPHS[sign.glyph]
          return (
            <span
              key={key}
              title={sign.title}
              className="scene-row-sign-glyph"
              data-count={sign.text === undefined ? undefined : ''}
              style={{ color: sign.text === undefined ? color : ink }}
            >
              <Glyph className="size-[calc(var(--card-sign-glyph)-2px)]" />
              {sign.text}
            </span>
          )
        }
        return (
          <span key={key} title={sign.title} className="scene-row-sign-text" style={{ color: ink }}>
            {sign.text}
          </span>
        )
      })}
    </span>
  )
}

/** A count's room on a card's header line: its icon, its figure, and the gap before it. */
const countWidth = (count: BoxModel['counts'][number]) =>
  CARD.countGap + CARD.countIcon + 3 + measureText(countFigure(count.value), 'count')

/**
 * A card's header at the map's reading scale (`readingScale`, `FAR_ZOOM` from afar): its icon,
 * its name, what is said beside it — its sublabel, from afar the name of the frame it is drawn
 * instead of — and its first count, and its emblem, which says what the card is, as large as the
 * card holds them, up to the scale; then as many other counts as fit at that size. The icon grows
 * with the name: it is what tells a card from the others before its name is read. The header
 * keeps its height: the card is the size the layout gave it. A deck (`uniform`) reads at the
 * scale itself, as every deck beside it: never fit to its own room, its name is cut short where
 * that runs out, and its count kept. A group's mark after its toggle grows with its name.
 */
function headerOf(
  model: BoxModel,
  far: boolean,
  reading: number,
  height: number,
  emblem: boolean,
  uniform: boolean,
  marked: boolean,
): { style: CSSProperties; counts: number; emblem: boolean } {
  const whole = { style: { height }, counts: model.counts.length, emblem }
  // tallies beside the name stand where the layout measured it: a name grown would run under them
  if (reading <= 1 || model.talliesBeside) return whole
  // The zoom scales the header's padding with its text, so both are measured together.
  const room = model.width - CARD.border * 2
  // What is said beside the name is a fact (a Node's Class, a Domain's version): read at every
  // zoom, the name grows only as far as leaves it room. A module's toggle stands where a card's
  // icon does.
  const aside = far ? model.frame : model.sublabel
  // a line under the name reads from the middle zoom on, and both lines keep to the header
  const subtitle = far ? undefined : model.subtitle
  let used =
    CARD.padX * 2 +
    headerIcon(model.subtitle) +
    (marked ? CARD.icon + CARD.gap : 0) +
    Math.max(
      measureText(model.title, 'title') + (aside ? 6 + measureText(aside, 'sublabel') : 0),
      subtitle ? measureText(subtitle, 'subtitle') : 0,
    )
  // So is a card's first count.
  const first = model.counts[0]
  const kept = first ? countWidth(first) : 0
  // And its emblem, which says what the card is.
  const worn = emblem ? CARD.gap + CARD.emblem : 0
  const zoom = Math.min(
    reading,
    subtitle ? height / CARD.subtitleLines : reading,
    uniform ? reading : Math.max(1, room / (used + worn + kept)),
  )
  // A card the layout measured whole reads whole where it has no room to grow.
  if (zoom === 1 && !far) return whole
  const shown = emblem && (used + worn) * zoom <= room + 0.5
  if (shown) used += worn
  let counts = 0
  for (const count of model.counts) {
    used += countWidth(count)
    // what the zoom was set to hold, held to the pixel
    if (!uniform && used * zoom > room + 0.5) break
    counts += 1
  }
  return { style: { height: height / zoom, zoom }, counts, emblem: shown }
}

/**
 * A card's state badges at the map's reading scale, where they end the card: as large as their
 * row holds them, up to `BADGES_ZOOM`, which keeps them inside the card's foot.
 */
function badgesZoomOf(model: BoxModel, reading: number): number {
  if (reading <= 1 || model.badges.length === 0) return 1
  if (model.rows.length > 0 || model.rules.length > 0) return 1
  const width =
    CARD.padX * 2 +
    model.badges.reduce((total, badge) => total + badgeWidth(badge, measureText), 0) +
    CARD.badgeGap * (model.badges.length - 1)
  return Math.min(reading, BADGES_ZOOM, Math.max(1, (model.width - CARD.border * 2) / width))
}

/** A glyph beside a name, in the colour around it: said in words on hover when it has any, else a picture only. */
export function GlyphMark({
  glyph,
  title,
  solid,
  chip,
  className,
}: {
  glyph: SceneGlyph
  title?: string | undefined
  /** a chip of the glyph's own colour, the glyph cut out of it (`SceneEmblem.solid`) */
  solid?: true | undefined
  /** the chip's colour where the glyph keeps none of its own (`GLYPH_COLOR`) */
  chip?: string | undefined
  className?: string
}) {
  const Glyph = GLYPHS[glyph]
  return (
    <span
      {...(title === undefined
        ? { 'aria-hidden': true }
        : { role: 'img', 'aria-label': title, title })}
      data-glyph={glyph}
      data-solid-glyph={solid || undefined}
      className={cn('inline-flex shrink-0', className)}
      {...(solid
        ? {
            style: {
              '--solid-glyph': GLYPH_COLOR[glyph] ?? chip ?? 'var(--color-foreground)',
            } as CSSProperties,
          }
        : {})}
    >
      <Glyph aria-hidden className="h-full w-full" {...(solid ? { strokeWidth: 2.75 } : {})} />
    </span>
  )
}

/** A count's pictogram, in its tone's hue. */
function CountGlyph({ glyph, tone }: { glyph: SceneGlyph; tone?: SceneTone | undefined }) {
  const Glyph = GLYPHS[glyph]
  return (
    <Glyph
      aria-hidden
      strokeWidth={2.5}
      className="size-(--card-count-icon)"
      style={tone ? { color: TONE_COLOR[tone] } : undefined}
    />
  )
}

/** An emblem: its glyph in the glyph's own colour, said in words on hover. */
export function EmblemMark({ emblem, className }: { emblem: SceneEmblem; className?: string }) {
  const Glyph = GLYPHS[emblem.glyph]
  return (
    <span
      role="img"
      aria-label={emblem.title}
      title={emblem.title}
      data-emblem={emblem.glyph}
      className={cn('inline-flex size-3.5 shrink-0', className)}
      style={{ color: GLYPH_COLOR[emblem.glyph] }}
    >
      <Glyph aria-hidden className="size-full" />
    </span>
  )
}

/**
 * A card's badge: its label in its tone's chip colours, outlined where it is declared only; a
 * state, as a dot in its tone before its word.
 */
function BadgeView({ badge }: { badge: SceneBadge }) {
  const tone = badge.tone ?? 'muted'
  const Glyph = badge.glyph ? GLYPHS[badge.glyph] : undefined
  return (
    <span
      title={badge.title}
      data-badge={badge.label}
      data-badge-tone={badge.tone}
      data-badge-glyph={badge.glyph}
      data-outline={badge.outline || undefined}
      data-dot={badge.dot || undefined}
      className={cn('scene-box-badge', badge.dot ? TONE_TEXT[tone] : TONE_CHIP[tone])}
    >
      {badge.dot && <span aria-hidden className="scene-box-badge-dot" />}
      {Glyph && <Glyph aria-hidden className="scene-box-badge-glyph" />}
      {badge.label}
    </span>
  )
}

const stopPointer = (event: ReactPointerEvent) => event.stopPropagation()

/**
 * A junction: where the ends that accept the same several boxes meet, before fanning out
 * to each. A small, quiet mark; its title names the set and the links through it.
 */
export const JunctionView = memo(function JunctionView({
  junction,
  rect,
  title,
  emphasis,
  hovered,
  leaving,
}: {
  junction: JunctionBox
  rect: Rect
  /** the set it stands for and the links through it, read on hover */
  title: string
  emphasis: Emphasis
  hovered?: boolean
  leaving?: boolean
}) {
  return (
    <button
      type="button"
      data-box-id={junction.id}
      data-box-kind="junction"
      data-junction-id={junction.id}
      data-hover-id={junction.id}
      data-emphasis={emphasis}
      data-hovered={hovered || undefined}
      data-leaving={leaving || undefined}
      aria-label={title}
      title={title}
      className="scene-junction"
      style={{
        transform: `translate(${rect.x}px, ${rect.y}px)`,
        width: rect.width,
        height: rect.height,
      }}
      onPointerDown={stopPointer}
    />
  )
})

/** A band's heading: what its column holds, read quietly above it. */
export const BandHeading = memo(function BandHeading({
  label,
  rect,
}: {
  label: string
  rect: Rect
}) {
  return (
    <div
      className="scene-band"
      style={{
        transform: `translate(${rect.x}px, ${rect.y}px)`,
        width: rect.width,
        height: rect.height,
      }}
    >
      {label}
    </div>
  )
})

/** The room a region's header keeps around its name: padding, the fold toggle, gaps. */
const REGION_HEADER_ROOM = 6 + 8 + 20 + 4 + 4

/**
 * The room a region's header keeps besides its name: `REGION_HEADER_ROOM`, its mark after the
 * toggle, and its caption after the name.
 */
function regionHeaderRoom(group: SceneGroup): number {
  return (
    REGION_HEADER_ROOM +
    (groupMarked(group) ? CARD.icon + 4 : 0) +
    (group.caption ? 6 + measureText(group.caption, 'sublabel') : 0)
  )
}

/** Whether a region's marks fit on its header beside its name, as wide as the frame is. */
function fitsBeside(group: SceneGroup, width: number, zoom = 1): boolean {
  const marks = (group.badges ?? []).reduce(
    (total, badge) => total + badgeWidth(badge, measureText) + CARD.badgeGap,
    0,
  )
  return regionHeaderRoom(group) + measureText(group.label, 'regionName') * zoom + marks <= width
}

/** A frame's name at the map's reading scale (`readingScale`): as large as its frame's width holds it. */
function nameZoom(reading: number, room: number, name: number): number {
  return reading <= 1 ? 1 : Math.min(reading, Math.max(1, room / name))
}

/** An area's header around its name: its padding, its icon and the gap after it (`.scene-area-header`). */
const AREA_NAME_ROOM = 16 * 2 + 20 + 8

/** A module region: a soft frame around its cards, its name on top. */
export const RegionView = memo(function RegionView({
  group,
  rect,
  framed,
  tier,
  reading = 1,
  emphasis,
  selected,
  domainId,
  onToggleGroup,
}: {
  group: SceneGroup
  rect: Rect
  /** drawn as a frame: it holds more than one card, or a group's box */
  framed: boolean
  tier: Tier
  /** how many times its size its name is drawn at the zoom shown (`readingScale`) */
  reading?: number
  emphasis: Emphasis
  selected: boolean
  domainId: string
  onToggleGroup: (group: string) => void
}) {
  const tint = group.hue === undefined ? undefined : moduleTint(group.hue)
  const anchor = group.anchor ?? group.id
  const far = tier === 'far'
  const marked = !far && group.badges !== undefined && group.badges.length > 0
  // The name grows first; its marks move to the frame's edge where they no longer fit beside it.
  const zoom = far
    ? 1
    : nameZoom(
        reading,
        rect.width - regionHeaderRoom(group),
        measureText(group.label, 'regionName'),
      )
  return (
    <div
      data-region-id={group.id}
      data-hover-id={group.id}
      data-emphasis={emphasis}
      data-framed={framed || undefined}
      data-domain={group.domain !== undefined || undefined}
      data-selected={selected || undefined}
      {...commentTarget(anchor, group.label, group.anchorDomain)}
      className="scene-region"
      style={
        {
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.width,
          height: rect.height,
          '--region-surface': tint?.surface ?? 'var(--color-muted)',
          '--region-border': selected
            ? (tint?.mark ?? 'var(--color-primary)')
            : (tint?.border ?? 'var(--color-border)'),
          '--region-text': tint?.text ?? 'var(--color-muted-foreground)',
          '--region-mark': tint?.mark ?? 'var(--color-muted-foreground)',
        } as CSSProperties
      }
    >
      <div
        className="scene-region-header"
        data-region-header={group.id}
        style={{ height: REGION_HEADER }}
      >
        <button
          type="button"
          aria-label={`Collapse ${group.label}`}
          title="Collapse the module"
          className="scene-region-toggle"
          onPointerDown={stopPointer}
          onClick={(event) => {
            event.stopPropagation()
            onToggleGroup(group.id)
          }}
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        <GroupMark group={group} chip="var(--region-mark)" />
        <span
          className={cn('scene-region-label', far && 'scene-region-label-far')}
          style={zoom === 1 ? undefined : { zoom }}
        >
          {group.label}
        </span>
        {group.caption && !far && <span className="scene-region-caption">{group.caption}</span>}
        {marked && (
          <span
            className="scene-region-badges"
            // Beside its name when they fit; else on the frame's edge, never cut.
            data-on-edge={fitsBeside(group, rect.width, zoom) ? undefined : true}
          >
            {group.badges!.map((badge) => (
              <BadgeView key={badge.label} badge={badge} />
            ))}
          </span>
        )}
      </div>
      <Pin domainId={group.anchorDomain ?? domainId} anchor={anchor} excerpt={group.label} />
    </div>
  )
})

/**
 * One Domain's area on a canvas of several: a frame around its parts, its name and version
 * on top. The canvas's own Domain is framed solid and marked as home; the others are framed
 * dashed. Its name drags the whole area, and a comment on it is filed under its Domain.
 */
export const AreaView = memo(function AreaView({
  area,
  rect,
  tier,
  reading = 1,
}: {
  area: SceneArea
  rect: Rect
  tier: Tier
  /** how many times its size its name is drawn at the zoom shown (`readingScale`) */
  reading?: number
}) {
  const far = tier === 'far'
  // Its icon and name grow together, as far as the frame's width holds them; the version
  // after them gives way first.
  const zoom = far
    ? 1
    : nameZoom(reading, rect.width, AREA_NAME_ROOM + measureText(area.label, 'title'))
  // a Domain drawn whole, when a fast-forward just moved its code (a reached one names another's)
  const refreshed = useRefreshed((state) => !area.reached && state.domains.has(area.domainId))
  return (
    <div
      data-area-id={area.id}
      data-home={area.home || undefined}
      data-reached={area.reached || undefined}
      data-refreshed={refreshed || undefined}
      className="scene-area"
      style={
        {
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.width,
          height: rect.height,
          '--area-hue': area.hue,
        } as CSSProperties
      }
    >
      <div
        className={cn('scene-area-header', far && 'scene-area-header-far')}
        data-area-header={area.id}
        {...commentTarget(domainAnchorRef(area.origin), area.label, area.domainId)}
        style={zoom === 1 ? { height: AREA_HEADER } : { height: AREA_HEADER / zoom, zoom }}
      >
        <DomainIcon
          origin={area.origin}
          {...(area.icon ? { svg: area.icon } : {})}
          className="scene-area-icon"
        />
        <span className="scene-area-label">{area.label}</span>
        {area.version && <span className="scene-area-version">{area.version}</span>}
        {/* the threads filed on the Domain, where its name is */}
        <Pin domainId={area.domainId} anchor={domainAnchorRef(area.origin)} excerpt={area.label} />
      </div>
    </div>
  )
})
