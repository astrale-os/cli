/**
 * The Views lens: each View a frame of its screens, as a person walks them. Each screen is a card
 * that says what it is for (what it shows, what it changes, what it calls), each frame its router
 * wraps round screens (a menu) a pill, each link the code writes an arrow named by its words.
 * Screens whose routes nest together share a section, beside their View's frame; the screen the
 * View opens on wears a house. A link whose target the reading cannot tell leads to a dashed pill
 * that says so, why on hover.
 *
 * A link is one kind of thing whatever it joins: its ends are selection ids, so a link to a screen
 * of another View, or of another Domain, is drawn the same way once the reading tells it.
 *
 * Read from the model (`./model`); the Inspector opens a View, a section, a screen and a link.
 */

import type { DomainAnatomy, StudioSchemaBundle } from '@shared/contracts/schema'

import { noCodeOf } from '@shared/contracts/source'

import type {
  Scene,
  SceneBadge,
  SceneGroup,
  SceneLink,
  SceneNode,
  SceneRow,
  SceneTally,
  SceneTone,
} from '../scene/types'

import { VERB_WORDS } from '../lenses/behavior'
import { awayId, goesId, pageId, sectionId } from '../lenses/pages'
import {
  type Intent,
  intentsOf,
  linkWords,
  type Screen,
  type ScreenUse,
  type Untold,
  type ViewScreens,
  viewsModelOf,
} from './model'

/** What a Domain with no View says, by where its Schema comes from. */
const EMPTY = {
  published: 'The published Schema declares no View.',
  instance: 'The installed Schema declares no View.',
  none: 'This Domain declares no View: nothing here is shown to people.',
} as const

/** The hue of a View's frame and its sections: the View tone's. */
const VIEW_HUE = 205

/** What each intent reads as on a card, and its tone. */
const INTENT_WORDS: Record<Intent, string> = { show: 'shows', ...VERB_WORDS, call: 'calls' }
const INTENT_TONE: Record<Intent, SceneTone> = {
  show: 'read',
  create: 'create',
  update: 'update',
  delete: 'delete',
  transition: 'transition',
  link: 'link',
  unlink: 'unlink',
  call: 'call',
}

/** A path as a screen's card says it: its parameters as words, without the code's sigil. */
export function pathWords(path: string): string {
  return path.replace(/[$:](\w+)/g, '$1')
}

/** What a screen is for, counted by verb: `shows 3`, `creates 1`, `calls 2`. */
function talliesOf(uses: readonly ScreenUse[]): SceneTally[] {
  return intentsOf(uses).map(({ verb, names }) => ({
    label: `${INTENT_WORDS[verb]} ${names.length}`,
    value: names.length,
    tone: INTENT_TONE[verb],
    title: `${INTENT_WORDS[verb].charAt(0).toUpperCase()}${INTENT_WORDS[verb].slice(1)} ${names.join(', ')}`,
  }))
}

/** What Studio cannot tell, as a card's marks: each label once, every reason on hover. */
function unknownBadges(untold: readonly Untold[]): SceneBadge[] {
  const byLabel = new Map<string, string[]>()
  for (const item of untold) {
    const hints = byLabel.get(item.label) ?? []
    if (!hints.includes(item.hint)) hints.push(item.hint)
    byLabel.set(item.label, hints)
  }
  return [...byLabel].map(([label, hints]) => ({
    label,
    tone: 'muted',
    outline: true,
    title: hints.join('\n'),
  }))
}

/**
 * A screen's marks: the other Domains that set it apart, the calls no Schema declares, what its
 * Mutations change that the reading cannot tell. Its unresolved links are drawn as links.
 */
function screenBadges(screen: Screen): SceneBadge[] {
  const undeclared = screen.uses.filter(
    (use) => use.kind === 'call' && use.target === undefined && use.domain === undefined,
  )
  const untold = screen.uses.flatMap((use) =>
    use.untold === undefined ? [] : [{ label: 'Changes · unknown', hint: use.untold }],
  )
  return [
    ...screen.reaches.map((name): SceneBadge => ({
      label: name,
      tone: 'muted',
      outline: true,
      title: `Uses ${name}`,
    })),
    ...undeclared.map((use): SceneBadge => ({
      label: `${use.owner ? `${use.owner} · ` : ''}${use.name} · not declared`,
      tone: 'warning',
      title: 'No Schema declares it, so the call fails.',
    })),
    ...unknownBadges([
      ...untold,
      ...screen.unknowns.filter((unknown) => unknown.label !== LINK_UNKNOWN),
    ]),
  ]
}

/** What a link the reading cannot follow says: the label `unknownOf` gives it. */
const LINK_UNKNOWN = 'Link target unknown'

/** The rows of a View read as one screen: everything it uses, as its card lists it. */
function useRows(node: string, uses: readonly ScreenUse[]): SceneRow[] {
  return uses.map((use) => ({
    id: `${node}#${use.id}`,
    label: use.owner ? `${use.owner} · ${use.name}` : use.name,
    ...(use.domain ? { detail: use.domain.name } : {}),
    icon: {
      glyph:
        use.kind === 'read'
          ? 'class'
          : use.kind === 'query'
            ? 'query'
            : use.kind === 'mutation'
              ? 'mutation'
              : 'action',
    },
  }))
}

/**
 * A View whose screens are not read: one card that says why. What the reading cannot tell is a
 * mark, why on hover; that no code serves it is a fact, said under its name.
 */
function unreadView(view: ViewScreens): SceneNode {
  const said = view.why === undefined || view.untold.some((each) => each.hint === view.why)
  return {
    id: view.view.id,
    kind: 'view',
    shape: 'card',
    label: view.name,
    ...(view.view.mount === undefined ? {} : { sublabel: view.view.mount }),
    ...(said ? {} : { subtitle: view.why }),
    icon: { glyph: 'view' },
    tone: 'view',
    badges: viewBadges(view),
  }
}

/** What a View says on its frame: what needs fixing, then what Studio cannot tell. */
function viewBadges(view: ViewScreens): SceneBadge[] {
  return [
    ...view.attention.map((notice): SceneBadge => ({
      label: notice.label,
      tone: 'warning',
      title: notice.hint,
    })),
    ...unknownBadges(view.untold),
  ]
}

/** One View drawn: its frame, its sections, its screens and frames, its links. */
function drawView(
  view: ViewScreens,
  several: boolean,
): { nodes: SceneNode[]; links: SceneLink[]; groups: SceneGroup[] } {
  const slug = view.view.slug
  const home = view.view.id
  const nodes: SceneNode[] = []
  const links: SceneLink[] = []
  const groups: SceneGroup[] = [
    {
      id: home,
      label: view.name,
      hue: VIEW_HUE,
      ...(view.view.mount === undefined ? {} : { caption: view.view.mount }),
      badges: viewBadges(view),
    },
  ]
  for (const section of view.sections)
    groups.push({
      id: sectionId(slug, section.id),
      label: section.name,
      hue: VIEW_HUE,
      caption: several ? `${pathWords(section.path)} · ${view.name}` : pathWords(section.path),
    })
  const groupOf = (screen: Screen) =>
    screen.section === undefined ? home : sectionId(slug, screen.section)
  const byId = new Map(view.screens.map((screen) => [screen.id, screen]))
  const pages = view.screens.filter((screen) => !screen.frame)
  // a frame that links nowhere and uses nothing adds nothing to the map
  const drawn = view.screens.filter(
    (screen) =>
      !screen.frame ||
      screen.links.length > 0 ||
      screen.uses.length > 0 ||
      screen.unknowns.length > 0,
  )
  const one = pages.length === 1

  for (const screen of drawn) {
    const id = pageId(slug, screen.id)
    if (screen.frame) {
      const every = screen.frames.length >= pages.length
      nodes.push({
        id,
        kind: 'frame',
        shape: 'pill',
        label: screen.name,
        icon: { glyph: 'frame' },
        tone: 'muted',
        group: groupOf(screen),
        hint: every
          ? 'On every screen'
          : `On ${screen.frames.length} ${screen.frames.length === 1 ? 'screen' : 'screens'}`,
        tallies: talliesOf(screen.uses),
        badges: screenBadges(screen),
      })
    } else
      nodes.push({
        id,
        kind: 'page',
        shape: 'card',
        label: screen.name,
        ...(screen.path === undefined || screen.path === '/'
          ? {}
          : { sublabel: pathWords(screen.path) }),
        icon: { glyph: 'view' },
        tone: 'view',
        group: groupOf(screen),
        ...(screen.start && !one ? { emblem: { glyph: 'start', title: 'Opens here' } } : {}),
        tallies: talliesOf(screen.uses),
        badges: screenBadges(screen),
        ...(one ? { rows: useRows(id, screen.uses), rowsAlways: true as const } : {}),
      })

    for (const link of screen.links) {
      const target = byId.get(link.to)
      if (target === undefined) continue
      const to = pageId(slug, target.id)
      links.push({
        id: goesId(id, to),
        kind: 'goes',
        label: linkWords(link, target).join(' · '),
        name: `${screen.name} → ${target.name}`,
        group: groupOf(screen),
        from: { nodes: [id] },
        to: { nodes: [to] },
        directed: true,
        ...(screen.frame
          ? { tone: 'muted' as const, dashed: true, ambient: true }
          : { tone: 'view' as const }),
      })
    }

    // the links whose target the reading cannot tell, to one pill that says so
    const lost = screen.unknowns.filter((unknown) => unknown.label === LINK_UNKNOWN)
    if (lost.length > 0) {
      const away = awayId(id)
      nodes.push({
        id: away,
        kind: 'away',
        shape: 'pill',
        label: LINK_UNKNOWN,
        tone: 'muted',
        absent: true,
        group: groupOf(screen),
        hint: [...new Set(lost.map((unknown) => unknown.hint))].join('\n'),
      })
      links.push({
        id: goesId(id, away),
        opens: away,
        kind: 'goes',
        label: lost.length === 1 ? '' : `${lost.length} links`,
        name: `${screen.name} → ${LINK_UNKNOWN.toLowerCase()}`,
        group: groupOf(screen),
        from: { nodes: [id] },
        to: { nodes: [away] },
        directed: true,
        tone: 'muted',
        dashed: true,
      })
    }
  }
  return { nodes, links, groups }
}

/** A short digest of what the server read of the Views: equal readings, equal keys. */
function digest(text: string): string {
  let hash = 0x811c9dc5
  for (let at = 0; at < text.length; at++) {
    hash ^= text.charCodeAt(at)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

export function projectViews(
  bundle: StudioSchemaBundle,
  _options?: unknown,
  _focus?: string,
  anatomy?: DomainAnatomy,
): Scene {
  const model = viewsModelOf(bundle, anatomy)
  const nodes: SceneNode[] = []
  const links: SceneLink[] = []
  const groups: SceneGroup[] = []
  const several = model.views.length > 1
  for (const view of model.views) {
    if (view.screens.length === 0) {
      nodes.push(unreadView(view))
      continue
    }
    const drawn = drawView(view, several)
    nodes.push(...drawn.nodes)
    links.push(...drawn.links)
    groups.push(...drawn.groups)
  }
  return {
    key: `views:${bundle.domainId}:${bundle.renderFingerprint}:${digest(JSON.stringify(anatomy?.views ?? null))}`,
    nodes,
    links,
    groups,
    folded: [],
    flow: 'either',
    trunkLabel: 'labels',
    ...(nodes.length === 0 ? { empty: EMPTY[noCodeOf(bundle) ?? 'none'] } : {}),
  }
}
