/**
 * One Domain read through the current lens: the Index, the Scene canvas and the Inspector.
 *
 * The lens projects the Domain's bundle into a Scene; the canvas and the Index both draw
 * that Scene and nothing else. The selection is the Studio's — ⌘K, reveal, comments and
 * the Inspector read and write the same `selectedClass` — so a lens never needs a
 * selection model of its own.
 *
 * Structure draws the other Domains as the reader chose on its canvas (`DomainsControl`): each
 * hidden, reached or whole, the choice kept in the lens's arrangement. A Domain drawn whole is
 * read as its own canvas reads it, and what it declares opens on its own page. Every other lens
 * reads the open Domain alone and lets go of a selection only a Domain drawn whole declares.
 * Structure also draws the open Domain's constants, in a module of their own, unless the reader
 * hides them (`ConstantsControl`). Views is a page in place of the canvas and the Index
 * (`./views`): the selection of a View or of one of its screens is its address.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'
import type { ProjectRead } from '@shared/contracts/versions'

import { domainAddressOf } from '@shared/contracts/project'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import { ErrorBanner } from '@/components/error-banner'
import { api, qk } from '@/lib/api'
import { bundleQueryOptions, projectQueryOptions } from '@/lib/domain-queries'
import { useDomainSource, useSchemaDomains } from '@/lib/hooks'
import { introspectionPhaseLabel } from '@/lib/introspection'
import { toggled } from '@/lib/set'
import { useUI } from '@/lib/store'
import { isModuleRef } from '@/lib/targets'
import { DependencyBar } from '@/studio/dependencies/bar'
import { DependencySetup } from '@/studio/dependencies/setup'

import type { Frame } from './canvas/frame'
import type { Pins } from './canvas/pins'

import { ConstantsControl } from './canvas/constants-control'
import { DomainsControl, type DrawnAs } from './canvas/domains-control'
import { OPTION_GLYPHS } from './canvas/glyphs'
import { DOCK_CLEARANCE, TOOLBAR_CLEARANCE } from './canvas/palette'
import { RolesControl } from './canvas/roles-control'
import { type CanvasOption, SceneCanvas } from './canvas/scene-canvas'
import { useCanvas } from './canvas/store'
import { useLensPins } from './canvas/use-lens-pins'
import { DomainsPanel } from './domains-panel'
import { IndexRail } from './index-rail/index-rail'
import { BesidePage } from './inspector/beside'
import { Inspector } from './inspector/inspector'
import { lensOf, optionsOf, sceneOf } from './lenses'
import {
  domainChoices,
  namedOnlyBeside,
  type ReadableDomains,
  redraws,
  wholeDomainIds,
} from './lenses/composition'
import { pageOfConstant, withConstants } from './lenses/constants'
import { projectRoles, withRequirements } from './lenses/roles'
import { NO_COMPOSITION, type StructureComposition } from './lenses/structure'
import { spotlit, standIns } from './lenses/thread'
import { PanelShell } from './panel-shell'
import { SchemaPolicyDetail } from './policy-page'
import { factOfReading } from './project/use-facts'
import { domainName, versionWords } from './project/words'
import { RolePage } from './role-page'
import { opensRulePage, ruleDetailOf, RulePage } from './rule-page'
import { isPolicyGroup } from './rules/policy-names'
import { arrange, arrangementKey, defaultCollapsed, shutUnlessOpened } from './scene/arrange'
import { isolateScene, openedBy } from './scene/focus'
import { withFoldsOpen } from './scene/rules'
import { constantsOf } from './schema/constants'
import { opensRolePanel, requirementsOf, roleGraphOf } from './schema/requirements'
import { StateChip } from './state-chip'
import { instanceState, type State } from './states'
import { useDomainInputs } from './use-domain-inputs'
import { isViewsAddress, ViewsLens } from './views'

const NOTHING: ReadonlySet<string> = new Set()
const NO_PINS: Pins = new Map()
const NO_PAGES: ReadonlyMap<string, number> = new Map()

/**
 * What reading the Domains drawn whole gave, in their order: the bundles read, and whether each
 * read failed. Kept whole while nothing it holds changes, so a Domain still being read redraws
 * nothing.
 */
const readWhole = (results: readonly { data?: StudioSchemaBundle; isError: boolean }[]) => ({
  bundles: results.flatMap((result) => (result.data?.ir ? [result.data] : [])),
  failed: results.map(
    (result) => result.isError || (result.data !== undefined && result.data.ir === null),
  ),
})

/** `origin=share,…`: the shares a Structure draws, as a key that changes only when they do. */
const sharesKey = (shares: Readonly<Record<string, string>>, keep: (origin: string) => boolean) =>
  Object.entries(shares)
    .filter(([origin]) => keep(origin))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([origin, share]) => `${origin}=${share}`)
    .join(',')

const sharesOf = (key: string): Record<string, 'hidden' | 'whole'> =>
  Object.fromEntries(
    key
      .split(',')
      .filter(Boolean)
      .map((entry) => {
        const at = entry.lastIndexOf('=')
        return [entry.slice(0, at), entry.slice(at + 1) as 'hidden' | 'whole']
      }),
  )

/** Each Project Domain's version by its id, as its area on the canvas names it. */
const versionsOf = (read: ProjectRead): Record<string, string | undefined> =>
  Object.fromEntries(
    read.domains.map((domain) => [
      domain.domainId,
      versionWords(factOfReading(domain.local), factOfReading(domain.standing)),
    ]),
  )

/**
 * A Studio ref as the Scene names it. A relationship is selected and revealed as its Class
 * (`edge.X` and `class.X` are one thing); every other ref is already a Scene id.
 */
const sceneIdOf = (ref: string) =>
  ref.startsWith('edge.') ? `class.${ref.slice('edge.'.length)}` : ref

export function SchemaLevel({ domainId }: { domainId: string }) {
  const { data: domains } = useSchemaDomains()
  const ids = useMemo(() => [domainId], [domainId])
  const { inputs, pending, errors } = useDomainInputs(ids, domains)
  const input = inputs[0]

  const lensKey = useUI((state) => state.lens)
  const selectedClass = useUI((state) => state.selectedClass)
  const selectionDomainId = useUI((state) => state.selectionDomainId)
  const revealTarget = useUI((state) => state.revealTarget)
  const select = useUI((state) => state.selectClass)
  const clearSelection = useUI((state) => state.clearSelection)
  const setFocus = useUI((state) => state.setFocus)
  const panelOverlay = useUI((state) => state.panelOverlay)
  const setPanelOverlay = useUI((state) => state.setPanelOverlay)
  const revealOnCanvas = useUI((state) => state.revealOnCanvas)
  const panelSide = useUI((state) => state.panelSide)

  const lens = lensOf(lensKey)
  // Views is a page, not a canvas: it lists its own Views and screens, so the Index steps aside
  const viewsPage = lens.id === 'views'
  const setOptions = useCanvas((state) => state.options[lens.id])
  // Structure draws the Domain's constants beside its Classes unless the reader hides them.
  const constantCount = input?.bundle?.ir ? constantsOf(input.bundle).constants.length : 0
  const constantsShown =
    lens.id === 'structure' && constantCount > 0 && setOptions?.constants !== false
  // Rules draws the Roles the Domain binds in a mode of its own, offered where it binds any or
  // where Studio cannot tell: then its count is unknown. The canvas keeps an arrangement for it.
  const requirements =
    lens.id === 'rules' && input?.bundle?.ir ? requirementsOf(input.bundle) : undefined
  const roleCount =
    requirements?.status === 'declared' && input?.bundle
      ? roleGraphOf(input.bundle).nodes.filter((role) => role.bound).length
      : undefined
  const rolesOffered = requirements?.status === 'unknown' || (roleCount ?? 0) > 0
  const rolesShown = rolesOffered && setOptions?.roles === true
  const canvasLens = rolesShown ? 'roles' : lens.id
  const scope = `${domainId}:${canvasLens}`
  const setOption = useCanvas((state) => state.setOption)
  const isolatedId = useCanvas((state) => state.isolated[scope])
  const setIsolated = useCanvas((state) => state.setIsolated)
  const {
    ready: arrangementRead,
    pins: lensPins,
    place,
    reset,
    collapsed: storedCollapsed,
    collapse,
    opened: openFolds,
    toggleFold,
    shares,
    share,
  } = useLensPins(domainId, canvasLens)
  // An isolated neighbourhood is laid out for the moment: what is placed in it lasts until
  // it is left, and the lens's own arrangement is never written.
  const [momentary, setMomentary] = useState<{ scope: string; id: string; pins: Pins }>()
  const shownFrame = useRef<Frame | null>(null)
  // The boxes as the scene at rest last stood, automatic or placed, and the reader's pins
  // that laid them: a focus lays its few new boxes in among them and moves none.
  const restPins = useRef<{ key: string; pins: Pins; laidWith: Pins } | null>(null)
  // The modules the reader shut while a selection had opened them: shut for that selection.
  const [shut, setShut] = useState<{ selection: string; groups: ReadonlySet<string> }>()

  // The selection belongs to one Domain; on another Domain's canvas nothing is selected.
  const ownSelection = selectionDomainId === domainId
  const selected = ownSelection && selectedClass ? sceneIdOf(selectedClass) : undefined
  const reveal =
    revealTarget && (ownSelection || !selectionDomainId) ? sceneIdOf(revealTarget) : null

  const options = useMemo(() => optionsOf(lens, setOptions), [lens, setOptions])
  const bundle = input?.bundle
  const anatomy = input?.anatomy

  // The other Domains, as this lens draws them: only a lens that composes draws any.
  const composes = lens.compose !== undefined
  const readable = useMemo<ReadableDomains>(() => {
    const workspace = new Map<string, string>()
    const outside = new Map<string, string>()
    for (const domain of domains ?? []) {
      if (!domain.origin) continue
      const kind = domainAddressOf(domain.id).kind
      if (kind === 'workspace') workspace.set(domain.origin, domain.id)
      else if (kind === 'kernel') outside.set(domain.origin, domain.id)
    }
    return { workspace, outside }
  }, [domains])
  const wholeIds = useMemo(
    () =>
      composes && bundle
        ? wholeDomainIds(domainChoices(bundle, readable, shares, NOTHING), readable)
        : [],
    [bundle, composes, readable, shares],
  )
  const source = useDomainSource()
  const whole = useQueries({
    queries: wholeIds.map((id) => bundleQueryOptions(id, source)),
    combine: readWhole,
  })
  const { data: versions } = useQuery({
    ...projectQueryOptions,
    select: versionsOf,
    enabled: composes,
  })
  // in Live, an area names no version: its package's is not what the instance runs, and what it
  // runs is named on its card and in the bar
  const live = source.kind === 'live'
  const readOrigins = useMemo(
    () => new Set(whole.bundles.map((each) => each.ir!.domain)),
    [whole.bundles],
  )
  const failedOrigins = useMemo(() => {
    const originOf = new Map(
      [...readable.workspace, ...readable.outside].map(([origin, id]) => [id, origin]),
    )
    return new Set(
      wholeIds.flatMap((id, index) => (whole.failed[index] ? (originOf.get(id) ?? []) : [])),
    )
  }, [readable, whole.failed, wholeIds])
  const choices = useMemo(
    () =>
      composes && bundle ? domainChoices(bundle, readable, shares, readOrigins, failedOrigins) : [],
    [bundle, composes, failedOrigins, readOrigins, readable, shares],
  )
  // What is drawn changes only once a Domain drawn whole has been read: meanwhile it is reached.
  const drawnKey = sharesKey(shares, (origin) =>
    shares[origin] === 'hidden' ? true : readOrigins.has(origin),
  )
  const drawnShares = useMemo(() => sharesOf(drawnKey), [drawnKey])
  const composition = useMemo<StructureComposition>(() => {
    if (!bundle?.ir) return NO_COMPOSITION
    const named = (origin: string, id: string) => {
      const version = live ? undefined : versions?.[id]
      return { label: domainName(origin), ...(version ? { version } : {}) }
    }
    // every lens frames the open Domain by its name, and its version in Build; only one that
    // composes draws others
    const home = named(bundle.ir.domain, domainId)
    if (!composes) return { ...NO_COMPOSITION, home }
    return {
      shares: drawnShares,
      whole: whole.bundles.map((each) => ({
        bundle: each,
        ...named(each.ir!.domain, each.domainId),
      })),
      home,
    }
  }, [bundle, composes, domainId, drawnShares, live, versions, whole.bundles])

  // The folds the reader opened are laid out open, at rest and under a focus alike.
  const drawn = useCallback(
    (focused?: string) => {
      if (!bundle?.ir) return undefined
      if (rolesShown) return projectRoles(bundle)
      const projected = sceneOf(lens, bundle, options, focused, anatomy, composition)
      if (!projected) return undefined
      const listed = lens.id === 'rules' ? withRequirements(projected, bundle) : projected
      return withFoldsOpen(constantsShown ? withConstants(listed, bundle) : listed, openFolds)
    },
    [anatomy, bundle, composition, constantsShown, lens, openFolds, options, rolesShown],
  )
  const atRest = useMemo(() => drawn(), [drawn])
  // What of the selection the lens draws more of: a function's mutations, in Behavior.
  const focus =
    bundle && lens.focus && !rolesShown ? lens.focus(bundle, options, selected) : undefined
  const scene = useMemo(() => (focus ? (drawn(focus) ?? atRest) : atRest), [atRest, drawn, focus])
  // Modules open or collapse as the reader leaves them, at rest; a focus never changes that. A
  // group shut until opened is opened by the reader alone, and stays so (`opened`).
  const collapsed = useMemo(() => {
    if (!atRest) return NOTHING
    const left = storedCollapsed ? new Set(storedCollapsed) : defaultCollapsed(atRest)
    return shutUnlessOpened(atRest, left, openFolds)
  }, [atRest, openFolds, storedCollapsed])
  const shutGroups = useMemo(
    () => new Set(atRest?.groups.flatMap((group) => (group.shut ? [group.id] : [])) ?? []),
    [atRest],
  )
  // The page each group read a page at a time is turned to, on this canvas; a constant selected
  // turns its group to the page that holds it.
  const [paged, setPaged] = useState<{ scope: string; pages: ReadonlyMap<string, number> }>()
  const pages = paged?.scope === scope ? paged.pages : NO_PAGES
  const turn = useCallback(
    (group: string, page: number) =>
      setPaged((current) => {
        const before = current?.scope === scope ? current.pages : NO_PAGES
        if ((before.get(group) ?? 0) === page) return current
        return { scope, pages: new Map(before).set(group, Math.max(0, page)) }
      }),
    [scope],
  )
  useEffect(() => {
    const at = atRest && selected ? pageOfConstant(atRest, selected) : undefined
    if (at) turn(at.group, at.page)
  }, [atRest, selected, turn])
  const isolated = useMemo(
    () => (scene && isolatedId ? isolateScene(scene, isolatedId) : null),
    [isolatedId, scene],
  )
  const shown = isolated ?? scene
  const isolatedKey = isolated ? isolatedId : undefined
  // A selection opens, while it lasts, the collapsed modules holding what its lines reach, so
  // every line it lights leaves a row that shows. One the reader shuts stays shut for it.
  const selection = `${scope}|${selected ?? ''}`
  const opening = useMemo(() => {
    if (!scene || isolated || !selected) return NOTHING
    const closed = shut?.selection === selection ? shut.groups : NOTHING
    const opened = [...openedBy(scene, selected)].filter(
      (group) => collapsed.has(group) && !closed.has(group),
    )
    return opened.length > 0 ? new Set(opened) : NOTHING
  }, [collapsed, isolated, scene, selected, selection, shut])
  const restArrangementKey = atRest ? arrangementKey(atRest, collapsed, pages) : undefined
  const focusPins = useMemo(() => {
    const rest = restPins.current
    // Once the reader places or rearranges anything, their pins say where everything is.
    return (focus || opening.size > 0) &&
      rest &&
      rest.key === restArrangementKey &&
      rest.laidWith === lensPins
      ? rest.pins
      : lensPins
  }, [focus, lensPins, opening, restArrangementKey])
  const pins = isolatedKey
    ? momentary?.scope === scope && momentary.id === isolatedKey
      ? momentary.pins
      : NO_PINS
    : focusPins
  // An isolated neighbourhood is small by construction: every module in it is open.
  const arrangement = useMemo(() => {
    if (!shown) return undefined
    if (isolated) return arrange(shown, { collapsed: NOTHING, pages })
    const open =
      opening.size > 0 ? new Set([...collapsed].filter((id) => !opening.has(id))) : collapsed
    return arrange(shown, { collapsed: open, pages })
  }, [collapsed, isolated, opening, pages, shown])

  const lights = useMemo(
    () => (bundle && shown ? standIns(bundle, shown, selected) : undefined),
    [bundle, selected, shown],
  )
  // What a panel points at (`useCanvas.spotlight`), read through this lens.
  const spotlight = useCanvas((state) => state.spotlight)
  const spotlightIds = useMemo(
    () =>
      bundle && shown && spotlight?.domainId === domainId
        ? spotlit(bundle, shown, spotlight.ids)
        : undefined,
    [bundle, domainId, shown, spotlight],
  )

  const onSelect = useCallback(
    (id: string | undefined) => (id ? select(id, domainId) : clearSelection()),
    [clearSelection, domainId, select],
  )
  const onRevealed = useCallback(() => revealOnCanvas(null), [revealOnCanvas])
  const onToggleGroup = useCallback(
    (group: string) => {
      // A module the selection opened shuts for the selection and leaves the reader's own.
      if (opening.has(group)) {
        const closed = shut?.selection === selection ? shut.groups : NOTHING
        setShut({ selection, groups: new Set([...closed, group]) })
        return
      }
      // Opening or closing a module keeps every other box where the reader sees it.
      const frame = shownFrame.current
      if (!isolated && frame && frame.arrangement.key === arrangement?.key) place(frame.pins)
      // a group shut until opened is kept open by the reader's hand, as a fold is
      if (shutGroups.has(group)) return toggleFold(group)
      const left = (ids: Iterable<string>) => [...ids].filter((id) => !shutGroups.has(id))
      collapse(left(toggled(collapsed, group)), left(collapsed))
    },
    [
      arrangement,
      collapse,
      collapsed,
      isolated,
      opening,
      place,
      selection,
      shut,
      shutGroups,
      toggleFold,
    ],
  )
  const onToggleFold = useCallback(
    (fold: string) => {
      // Opening or shutting a fold keeps every other box where the reader sees it; the boxes
      // below the card make room for it.
      const frame = shownFrame.current
      if (!isolated && frame && frame.arrangement.key === arrangement?.key) place(frame.pins)
      toggleFold(fold)
    },
    [arrangement, isolated, place, toggleFold],
  )
  const onFrame = useCallback(
    (frame: Frame) => {
      shownFrame.current = frame
      if (frame.arrangement.key === restArrangementKey)
        restPins.current = {
          key: frame.arrangement.key,
          pins: frame.pins,
          laidWith: frame.laidWith,
        }
    },
    [restArrangementKey],
  )
  const onPlace = useCallback(
    (next: Pins) => {
      if (!isolatedKey) return place(next)
      setMomentary((current) => ({
        scope,
        id: isolatedKey,
        pins: new Map([
          ...(current?.scope === scope && current.id === isolatedKey ? current.pins : []),
          ...next,
        ]),
      }))
    },
    [isolatedKey, place, scope],
  )
  const onAutoArrange = useCallback(() => {
    if (isolatedKey) return setMomentary(undefined)
    const before = reset()
    toast(`${lens.label} is arranged automatically again`, {
      action: { label: 'Undo', onClick: () => place(before) },
    })
  }, [isolatedKey, lens.label, place, reset])
  const onIsolate = useCallback((id: string | null) => setIsolated(scope, id), [scope, setIsolated])
  // Groups the Index lists but the canvas never draws (`Scene.index`) open and shut in the
  // Index alone: the lens's stored modules are the canvas's.
  const [turnedIndex, setTurnedIndex] = useState<ReadonlySet<string>>(NOTHING)
  const listsOwn = atRest?.index !== undefined
  const shutIndex = useMemo(() => {
    const shut = new Set(atRest?.index?.shut)
    for (const group of turnedIndex) if (!shut.delete(group)) shut.add(group)
    return shut
  }, [atRest, turnedIndex])
  const onIndexToggle = useCallback(
    (group: string) => {
      if (!listsOwn) return onToggleGroup(group)
      setTurnedIndex((turned) => toggled(turned, group))
    },
    [listsOwn, onToggleGroup],
  )
  const onIndexSelect = useCallback(
    (id: string) => {
      // A family of Policies is a heading, nothing the Inspector reads: it folds.
      if (isPolicyGroup(id)) return onIndexToggle(id)
      select(id, domainId)
      revealOnCanvas(id)
    },
    [domainId, onIndexToggle, revealOnCanvas, select],
  )

  const canvasOptions = useMemo<CanvasOption[]>(
    () =>
      (rolesShown ? [] : lens.options).map((option) => {
        const Icon = OPTION_GLYPHS[option.icon]
        return {
          id: option.id,
          label: option.label,
          description: option.description,
          value: options[option.id] === true,
          icon: <Icon />,
        }
      }),
    [lens, options, rolesShown],
  )
  const onOption = useCallback(
    (id: string, value: boolean) => setOption(lens.id, id, value),
    [lens.id, setOption],
  )
  // The width a floating panel lies over the canvas: fit and reveal frame what it leaves, so a
  // selection is never drawn under the panel that describes it.
  const [covered, setCovered] = useState(0)
  const insets = useMemo(
    () => ({
      top: TOOLBAR_CLEARANCE,
      right: covered,
      bottom: panelSide === 'bottom' ? DOCK_CLEARANCE : 0,
      left: 0,
    }),
    [covered, panelSide],
  )

  // Esc backs out: the canvas leaves an isolated neighbourhood first (and claims the key);
  // otherwise the selection and any open panel close.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      setFocus(null)
      select(undefined)
      setPanelOverlay(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [select, setFocus, setPanelOverlay])

  // Leaving Structure lets go of a selection only a Domain drawn whole declares: every other
  // lens reads the open Domain alone, which names nothing for it.
  useEffect(() => {
    if (composes || !ownSelection || !selectedClass || !bundle?.ir) return
    if (namedOnlyBeside(bundle, selectedClass)) clearSelection()
  }, [bundle, clearSelection, composes, ownSelection, selectedClass])

  const homeOrigin = bundle?.ir?.domain ?? ''
  const homeLabel = homeOrigin ? domainName(homeOrigin) : ''
  const onChoose = useCallback(
    (origin: string, drawn: DrawnAs, redrawn: () => void) => {
      const before = choices.find((choice) => choice.origin === origin)?.drawn ?? 'reached'
      // A choice that changes what is drawn frames the new canvas whole, as an option does.
      if (bundle && redraws(bundle, origin, before, drawn)) redrawn()
      share(origin, drawn)
    },
    [bundle, choices, share],
  )
  const lensControls = useMemo(
    () =>
      rolesOffered
        ? (redrawn: () => void) => (
            <RolesControl
              count={roleCount}
              on={rolesShown}
              onChange={(on) => {
                redrawn()
                setOption('rules', 'roles', on)
              }}
            />
          )
        : composes && bundle?.ir
          ? (redrawn: () => void) => (
              <>
                {constantCount > 0 && (
                  <ConstantsControl
                    count={constantCount}
                    shown={constantsShown}
                    onChange={(shown) => {
                      redrawn()
                      setOption('structure', 'constants', shown)
                    }}
                  />
                )}
                <DomainsControl
                  home={{ label: homeLabel, origin: homeOrigin, domainId }}
                  choices={choices}
                  onChoose={(origin, drawn) => onChoose(origin, drawn, redrawn)}
                />
              </>
            )
          : undefined,
    [
      bundle,
      choices,
      composes,
      constantCount,
      constantsShown,
      domainId,
      homeLabel,
      homeOrigin,
      onChoose,
      roleCount,
      rolesOffered,
      rolesShown,
      setOption,
    ],
  )

  const { data: introspection } = useQuery({
    queryKey: qk.introspection,
    queryFn: api.introspection,
    enabled: pending,
    staleTime: 0,
    refetchInterval: pending ? 500 : false,
  })
  const summary = domains?.find((domain) => domain.id === domainId)
  const timing = introspection?.domains.find((entry) => entry.domainId === domainId)

  const overlayInput = inputs.find((candidate) => candidate.summary.id === panelOverlay?.domainId)
  const selectionInput = ownSelection ? input : undefined
  // A module groups members; selecting one lights its region, and there is nothing to inspect.
  const detail =
    ownSelection && selectedClass && !isModuleRef(selectedClass) ? selectedClass : undefined
  // A rule opens its own page under Rules; under a lens that draws none, what it sits on. A
  // form of constraint and the Domain functions card sit on nothing: they keep their page.
  const rulePage =
    detail !== undefined && opensRulePage(detail) && (lens.id === 'rules' || !detail.includes('#'))
  // What a Domain drawn whole declares opens on that Domain's own page, read as it reads it.
  const beside = useMemo(() => {
    if (!composes || !detail || !atRest?.areas || !bundle?.ir) return undefined
    const id = sceneIdOf(detail)
    const item =
      atRest.nodes.find((node) => node.id === id) ?? atRest.links.find((link) => link.id === id)
    if (!item?.anchor || !item.anchorDomain || item.anchorDomain === domainId) return undefined
    const read = whole.bundles.find((each) => each.domainId === item.anchorDomain)
    const area = atRest.areas.find((each) => each.domainId === item.anchorDomain)
    if (!read || !area) return undefined
    return {
      bundle: read,
      anchor: item.anchor,
      label: area.label,
      canvas: { domainId, origin: bundle.ir.domain, label: homeLabel, scene: atRest },
    }
  }, [atRest, bundle, composes, detail, domainId, homeLabel, whole.bundles])

  return (
    <div className="flex h-full flex-col" data-testid="schema-level" data-lens={lens.id}>
      {/* a dependency failure has its own page, in place of the canvas: never the raw text */}
      <ErrorBanner
        messages={[
          ...errors,
          ...(bundle?.error &&
          bundle.error.kind !== 'dependencies' &&
          bundle.error.kind !== 'instance'
            ? [bundle.error.message]
            : []),
        ]}
      />
      {/* the code's dependencies: Live reads none of the code */}
      {bundle?.ir && !bundle.installed && (
        <DependencyBar domainId={domainId} lead="Showing the Schema as last read" />
      )}
      <div className="flex min-h-0 flex-1">
        {!viewsPage && (
          <IndexRail
            // The Index lists what the lens draws at rest: the boxes a focus adds come and go
            // with the selection and never reflow it.
            scene={isolated ?? atRest}
            domainId={domainId}
            selected={selected}
            collapsed={listsOwn ? shutIndex : isolated ? NOTHING : collapsed}
            onToggleGroup={onIndexToggle}
            onSelect={onIndexSelect}
            onClearSelection={clearSelection}
          />
        )}

        <div className="relative min-w-0 flex-1">
          {!lens.project && !viewsPage ? (
            <LensComing label={lens.label} question={lens.question} />
          ) : !input || !bundle ? (
            errors.length > 0 ? null : (
              <CanvasStatus
                title="Introspecting schema…"
                detail={
                  summary ? `${summary.origin} · ${introspectionPhaseLabel(timing)}` : undefined
                }
              />
            )
          ) : !bundle.ir && bundle.error?.kind === 'dependencies' ? (
            <DependencySetup domainId={domainId} failure={bundle.error} />
          ) : !bundle.ir && bundle.error?.kind === 'instance' ? (
            <CanvasState
              state={instanceState(
                bundle.error.reason,
                bundle.installed?.instance ?? '',
                bundle.error.message,
              )}
            />
          ) : !bundle.ir ? (
            <CanvasStatus title="No compiled schema available." />
          ) : viewsPage ? (
            <ViewsLens
              bundle={bundle}
              domainId={domainId}
              {...(detail ? { selected: detail } : {})}
            />
          ) : !arrangementRead ? null : scene && arrangement && shown ? (
            // The canvas waits for the lens's arrangement: its first frame shows what the
            // reader placed where they placed it, and its first fit frames that.
            <SceneCanvas
              key={domainId}
              scene={shown}
              arrangement={arrangement}
              domainId={domainId}
              selected={selected}
              lights={lights}
              spotlight={spotlightIds}
              revealTarget={reveal}
              isolated={isolated ? isolatedId : undefined}
              insets={insets}
              options={canvasOptions}
              onOption={onOption}
              lensControls={lensControls}
              pins={pins}
              onPlace={onPlace}
              onAutoArrange={pins.size > 0 ? onAutoArrange : undefined}
              onFrame={onFrame}
              onSelect={onSelect}
              onRevealed={onRevealed}
              onToggleGroup={onToggleGroup}
              onToggleFold={onToggleFold}
              onPage={turn}
              onIsolate={onIsolate}
              frameToken={`${canvasLens}|${selected ?? ''}`}
              lens={canvasLens}
            />
          ) : null}
        </div>

        {panelOverlay?.kind === 'domains' && overlayInput ? (
          <PanelShell onCover={setCovered} onClose={() => setPanelOverlay(null)}>
            <DomainsPanel domainId={overlayInput.summary.id} />
          </PanelShell>
        ) : detail?.startsWith('policy.') ? (
          <PanelShell onCover={setCovered} onClose={() => select(undefined)}>
            <SchemaPolicyDetail domainId={domainId} policyKey={detail.slice('policy.'.length)} />
          </PanelShell>
        ) : beside ? (
          <PanelShell onCover={setCovered} onClose={() => select(undefined)}>
            <BesidePage {...beside} />
          </PanelShell>
        ) : detail && opensRolePanel(detail) && lens.id === 'rules' && selectionInput ? (
          <PanelShell onCover={setCovered} onClose={() => select(undefined)}>
            <RolePage bundle={selectionInput.bundle} selected={detail} />
          </PanelShell>
        ) : rulePage && detail && selectionInput ? (
          <PanelShell onCover={setCovered} onClose={() => select(undefined)}>
            <RulePage bundle={selectionInput.bundle} selected={detail} />
          </PanelShell>
        ) : detail && selectionInput && !(viewsPage && isViewsAddress(detail)) ? (
          <PanelShell onCover={setCovered} onClose={() => select(undefined)}>
            <Inspector bundle={selectionInput.bundle} selected={ruleDetailOf(detail)} />
          </PanelShell>
        ) : null}
      </div>
    </div>
  )
}

/** Loading and empty states belong to the canvas: the Index and the Studio stay usable. */
/** A short state in place of the canvas: what stands where the Domain would be drawn. */
function CanvasState({ state }: { state: State }) {
  return (
    <div
      role="status"
      data-testid="scene-canvas-status"
      data-canvas-state={state.label}
      className="flex h-full items-center justify-center bg-canvas"
    >
      <StateChip state={state} className="text-body" />
    </div>
  )
}

function CanvasStatus({ title, detail }: { title: string; detail?: string }) {
  return (
    <div
      role="status"
      data-testid="scene-canvas-status"
      className="flex h-full flex-col items-center justify-center gap-1.5 bg-canvas text-muted-foreground"
    >
      <span>{title}</span>
      {detail && <span className="text-label">{detail}</span>}
    </div>
  )
}

/** A lens named in the switch whose projector is not written yet. */
function LensComing({ label, question }: { label: string; question: string }) {
  return (
    <div
      data-testid="lens-coming"
      className="flex h-full flex-col items-center justify-center gap-1 bg-canvas px-6 text-center"
    >
      <p className="text-name font-medium">{label}</p>
      <p className="text-body text-muted-foreground">{question} — this lens is coming.</p>
    </div>
  )
}
