/**
 * Views as screens: what people see, first. A View's screens as cards, each with what it shows,
 * runs and changes, and the Domains it reaches beyond this one; one click opens a screen beside
 * everything it uses, grouped by Domain, each a way to the lens that answers it. Above them, how
 * the View is built and served, Open, and what needs fixing; below, what Studio cannot tell.
 * What needs fixing and what is unknown are a few words each: why opens on hover or focus.
 */

import {
  ArrowLeft,
  ChevronRight,
  CircleHelp,
  CircleX,
  House,
  TriangleAlert,
  Unplug,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { Chip, EmptyState, Surface } from '@/components/studio-kit'
import { cn } from '@/lib/utils'

import type {
  Notice,
  Screen,
  ScreenUse,
  Uncalled,
  Untold,
  UseKind,
  ViewScreens,
  ViewsModel,
} from './model'

import { GLYPHS } from '../canvas/glyphs'
import { TONE_COLOR } from '../canvas/tones'
import { CodeButton } from '../inspector/code'
import { Address, OpenView } from '../inspector/views-view'
import { StateChip } from '../state-chip'
import { byDomain } from './model'

/** Something Studio cannot tell, as a state: its few words, and why on intent. */
const unknownState = (item: Untold) => ({ label: item.label, hint: item.hint, glyph: CircleHelp })

/** What a use is, by its glyph and hue, and the word its glyph says on hover. */
const USE_MARK: Record<UseKind, { glyph: typeof GLYPHS.view; color: string; word: string }> = {
  read: { glyph: GLYPHS.class, color: TONE_COLOR.node, word: 'Shows' },
  query: { glyph: GLYPHS.query, color: TONE_COLOR.read, word: 'Runs the Query' },
  call: { glyph: GLYPHS.action, color: TONE_COLOR.call, word: 'Calls' },
  mutation: { glyph: GLYPHS.mutation, color: TONE_COLOR.update, word: 'Runs the Mutation' },
}

const KINDS: readonly UseKind[] = ['read', 'query', 'call', 'mutation']

export interface ScreensPageProps {
  model: ViewsModel
  domainId: string
  /** the View shown, by slug; the first when none */
  view?: string
  /** the screen opened, by its id among the View's pages */
  screen?: string
  onOpen: (view: string, screen?: string) => void
  /** opens a use on the lens that answers it */
  onUse: (target: NonNullable<ScreenUse['target']>) => void
  /** what a Publication's or an installed Schema's empty page says */
  empty: string
}

export function ScreensPage({
  model,
  domainId,
  view: slug,
  screen: screenId,
  onOpen,
  onUse,
  empty,
}: ScreensPageProps) {
  const current = model.views.find((each) => each.view.slug === slug) ?? model.views[0]
  if (current === undefined)
    return (
      <div className="grid h-full place-items-center bg-canvas" data-views-page="empty">
        <EmptyState icon={<GLYPHS.view />} title="No View" hint={empty} />
      </div>
    )
  const screen = current.screens.find((each) => each.id === screenId)
  return (
    <div
      className="h-full overflow-y-auto bg-canvas"
      data-views-page={current.view.slug}
      data-comment-outline-inset=""
    >
      <div className="mx-auto max-w-5xl space-y-5 px-6 pb-24 pt-6">
        {model.views.length > 1 && (
          <ViewSwitch
            views={model.views}
            current={current.view.slug}
            onPick={(next) => onOpen(next)}
          />
        )}
        <ViewHeader screens={current} domainId={domainId} />
        {current.attention.length > 0 && <Attention notices={current.attention} />}
        {screen === undefined ? (
          <Screens screens={current} onOpen={(id) => onOpen(current.view.slug, id)} />
        ) : (
          <ScreenDetail
            screens={current}
            screen={screen}
            onOpen={(id) => onOpen(current.view.slug, id)}
            onBack={() => onOpen(current.view.slug)}
            onUse={onUse}
          />
        )}
        <CantTell items={current.untold} />
        {model.uncalled !== undefined && model.uncalled.length > 0 && screen === undefined && (
          <NoScreenCalls uncalled={model.uncalled} onUse={onUse} />
        )}
      </div>
    </div>
  )
}

/** The Domain's Views, one pill each; the one the Domain opens first wears a house. */
function ViewSwitch({
  views,
  current,
  onPick,
}: {
  views: readonly ViewScreens[]
  current: string
  onPick: (slug: string) => void
}) {
  return (
    <div role="tablist" aria-label="Views" className="flex flex-wrap items-center gap-1.5">
      {views.map(({ view, name }) => {
        const on = view.slug === current
        return (
          <button
            key={view.slug}
            type="button"
            role="tab"
            aria-selected={on}
            data-view-pill={view.slug}
            onClick={() => onPick(view.slug)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-body font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              on
                ? 'border-schema-view/40 bg-schema-view/10 text-foreground'
                : 'bg-card text-muted-foreground hover:text-foreground',
            )}
          >
            <GLYPHS.view aria-hidden className="size-3.5 text-schema-view" />
            {name}
            {view.entrypoint && (
              <House aria-label="Opens first" className="size-3 text-muted-foreground" />
            )}
          </button>
        )
      })}
    </div>
  )
}

const SOURCE_WORDS: Record<ViewScreens['source'], string | undefined> = {
  vite: 'Vite app',
  external: undefined,
  inline: 'Inline HTML',
  none: 'No frontend',
  unknown: undefined,
}

/** The View's name, what it is in one line of facts, and Open. */
function ViewHeader({ screens, domainId }: { screens: ViewScreens; domainId: string }) {
  const { view } = screens
  const source = SOURCE_WORDS[screens.source]
  const facts: ReactNode[] = []
  if (source !== undefined)
    facts.push(
      <span key="source" className={cn(screens.source === 'none' && 'text-muted-foreground')}>
        {source}
      </span>,
    )
  if (view.url !== undefined && typeof view.served !== 'string')
    facts.push(<Address key="url" href={view.url} />)
  if (view.mount !== undefined)
    facts.push(
      <span key="mount" className="font-mono text-label">
        {view.mount}
      </span>,
    )
  if (view.handshake === 'none')
    facts.push(
      <span
        key="handshake"
        title="Its route hands it no Kernel and no identity"
        className="inline-flex items-center gap-1 text-muted-foreground"
        data-view-handshake="none"
      >
        <Unplug aria-hidden className="size-3.5" />
        No Kernel
      </span>,
    )
  if (typeof view.served === 'string')
    facts.push(
      <span key="served" className="inline-flex min-w-0 items-center gap-1.5">
        <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden />
        <Address href={view.served} data-view-served="" />
      </span>,
    )
  else if (view.served === false)
    facts.push(
      <span key="served" className="text-muted-foreground" data-view-served="none">
        Not in its release
      </span>,
    )
  if (view.declared !== undefined)
    facts.push(<CodeButton key="code" small place={{ ...view.declared, title: screens.name }} />)
  return (
    <div
      className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3"
      data-view-header={view.slug}
    >
      <div className="min-w-0 space-y-1">
        <h1 className="flex items-center gap-2 text-title font-semibold leading-tight">
          <GLYPHS.view aria-hidden className="size-5 shrink-0 text-schema-view" />
          {screens.name}
        </h1>
        {view.description !== undefined && (
          <p className="truncate text-body text-muted-foreground" title={view.description}>
            {view.description}
          </p>
        )}
        {facts.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body font-medium"
            data-view-facts=""
          >
            {facts.map((fact, index) => (
              <span key={index} className="inline-flex min-w-0 items-center gap-3">
                {index > 0 && <span aria-hidden className="size-1 rounded-full bg-border" />}
                {fact}
              </span>
            ))}
          </div>
        )}
      </div>
      <OpenView domainId={domainId} view={view} />
    </div>
  )
}

/** What to fix, worst first: a few words each, why on intent, and its code. */
function Attention({ notices }: { notices: readonly Notice[] }) {
  const sorted = [...notices].sort(
    (left, right) => Number(left.tone === 'warning') - Number(right.tone === 'warning'),
  )
  return (
    <Surface className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-3 py-2" data-attention="">
      {sorted.map((notice) => (
        <span
          key={`${notice.label}|${notice.site?.file}:${notice.site?.line}`}
          className="inline-flex min-w-0 items-center gap-1"
          data-notice={notice.tone}
        >
          <StateChip
            state={{
              label: notice.label,
              hint: notice.hint,
              glyph: notice.tone === 'error' ? CircleX : TriangleAlert,
              tone: 'warning',
            }}
            className={cn('font-semibold', notice.tone === 'error' && 'text-destructive')}
          />
          {notice.site !== undefined && (
            <CodeButton small place={{ ...notice.site, title: notice.label }} />
          )}
        </span>
      ))}
    </Surface>
  )
}

/** A screen's path, its parameters in the View's hue. */
function PathText({ path, className }: { path: string; className?: string }) {
  return (
    <span className={cn('font-mono text-label text-muted-foreground', className)}>
      {path.split(/(\$[A-Za-z0-9_]+)/).map((part, index) =>
        part.startsWith('$') ? (
          <span key={index} className="text-schema-view">
            {part.slice(1)}
          </span>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </span>
  )
}

/** Another Domain's name, in the hue Structure draws a line to another Domain. */
function DomainChip({ name }: { name: string }) {
  return (
    <span
      className="inline-flex items-center rounded-full border px-1.5 py-px text-meta font-semibold"
      style={{ color: 'var(--color-edge-cross)', borderColor: 'var(--color-edge-cross)' }}
      data-domain-chip={name}
    >
      {name}
    </span>
  )
}

function UseGlyph({ kind, className }: { kind: UseKind; className?: string }) {
  const { glyph: Glyph, color, word } = USE_MARK[kind]
  return (
    <Glyph
      role="img"
      aria-label={word}
      className={cn('size-3.5 shrink-0', className)}
      style={{ color }}
    />
  )
}

/** The View's screens as cards; a View that shows none says why. */
function Screens({ screens, onOpen }: { screens: ViewScreens; onOpen: (id: string) => void }) {
  if (screens.read === 'none')
    return (
      <Surface className="px-6 py-10 text-center" data-screens="none">
        <p className="text-name font-semibold">No screen to show</p>
        {screens.why !== undefined && (
          <p className="mx-auto mt-1 max-w-md text-body text-muted-foreground">{screens.why}</p>
        )}
      </Surface>
    )
  return (
    <section className="space-y-2.5" data-screens={screens.read}>
      <h2 className="section-label">
        {screens.screens.length === 1 ? '1 screen' : `${screens.screens.length} screens`}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {screens.screens.map((screen) => (
          <ScreenCard key={screen.id} screen={screen} onOpen={() => onOpen(screen.id)} />
        ))}
      </div>
    </section>
  )
}

function ScreenCard({ screen, onOpen }: { screen: Screen; onOpen: () => void }) {
  const counts = KINDS.map((kind) => ({
    kind,
    count: screen.uses.filter((use) => use.kind === kind).length,
  })).filter((each) => each.count > 0)
  return (
    <button
      type="button"
      onClick={onOpen}
      data-screen-card={screen.id}
      className="group flex min-h-[104px] flex-col gap-1.5 rounded-lg border bg-card px-3.5 py-3 text-left transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      <span className="flex items-center gap-1.5">
        <span className="min-w-0 truncate text-name font-semibold">{screen.name}</span>
        {screen.start && (
          <House aria-label="Opens here" className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <ChevronRight
          aria-hidden
          className="ml-auto size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
        />
      </span>
      {screen.path !== undefined && <PathText path={screen.path} className="truncate" />}
      <span className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
        {counts.length === 0 ? (
          <span className="text-label text-muted-foreground">Uses nothing of a Domain</span>
        ) : (
          counts.map(({ kind, count }) => (
            <span
              key={kind}
              className="inline-flex items-center gap-1 text-label font-semibold"
              data-screen-count={kind}
            >
              <UseGlyph kind={kind} />
              {count}
            </span>
          ))
        )}
        {screen.reaches.map((name) => (
          <DomainChip key={name} name={name} />
        ))}
        {screen.unknowns.map((unknown) => (
          <span
            key={unknown.label}
            className="inline-flex items-center gap-1 text-label text-muted-foreground"
            data-screen-unknown={unknown.label}
          >
            <CircleHelp aria-hidden className="size-3.5" />
            {unknown.label}
          </span>
        ))}
      </span>
    </button>
  )
}

/** One screen opened: its place among the others, where it leads, and everything it uses. */
function ScreenDetail({
  screens,
  screen,
  onOpen,
  onBack,
  onUse,
}: {
  screens: ViewScreens
  screen: Screen
  onOpen: (id: string) => void
  onBack: () => void
  onUse: ScreensPageProps['onUse']
}) {
  const named = (id: string) => screens.screens.find((each) => each.id === id)?.name ?? id
  return (
    <section className="space-y-4" data-screen={screen.id}>
      {screens.screens.length > 1 && (
        <nav className="flex flex-wrap items-center gap-1" aria-label="Screens">
          <button
            type="button"
            onClick={onBack}
            data-action="all-screens"
            className="mr-1 inline-flex items-center gap-1 rounded-md px-2 py-1 text-body font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft aria-hidden className="size-4" />
            All screens
          </button>
          {screens.screens.map((each) => (
            <button
              key={each.id}
              type="button"
              onClick={() => onOpen(each.id)}
              aria-current={each.id === screen.id ? 'page' : undefined}
              data-screen-tab={each.id}
              className={cn(
                'rounded-md px-2 py-1 text-body font-medium transition-colors',
                each.id === screen.id
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {each.name}
            </button>
          ))}
        </nav>
      )}
      <Surface className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3.5">
          <div className="min-w-0 space-y-1">
            <h2 className="flex items-center gap-1.5 text-title font-semibold leading-tight">
              {screen.name}
              {screen.start && (
                <House aria-label="Opens here" className="size-4 text-muted-foreground" />
              )}
            </h2>
            {screen.path !== undefined && <PathText path={screen.path} />}
          </div>
          {screen.site !== undefined && (
            <CodeButton className="text-label" place={{ ...screen.site, title: screen.name }} />
          )}
        </div>
        {(screen.goesTo.length > 0 || screen.from.length > 0 || screen.unknowns.length > 0) && (
          <div className="space-y-1.5 border-b px-4 py-3" data-screen-links="">
            {screen.goesTo.length > 0 && (
              <Links label="Goes to">
                {screen.goesTo.map((link) => (
                  <ScreenLink
                    key={link.id}
                    name={named(link.id)}
                    onOpen={() => onOpen(link.id)}
                    data-goes-to={link.id}
                    {...(link.label === undefined ? {} : { title: `by “${link.label}”` })}
                  />
                ))}
              </Links>
            )}
            {screen.from.length > 0 && (
              <Links label="From">
                {screen.from.map((id) => (
                  <ScreenLink key={id} name={named(id)} onOpen={() => onOpen(id)} data-from={id} />
                ))}
              </Links>
            )}
            {screen.unknowns.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-[4.375rem]">
                {screen.unknowns.map((unknown) => (
                  <UnknownItem key={unknown.label} item={unknown} />
                ))}
              </div>
            )}
          </div>
        )}
        <div className="space-y-4 px-2 py-3" data-on-screen="">
          {screen.uses.length === 0 ? (
            <p className="px-2 text-body text-muted-foreground">Uses nothing of a Domain.</p>
          ) : (
            byDomain(screen.uses).map((group) => (
              <section
                key={group.domain?.origin ?? ''}
                data-use-group={group.domain?.origin ?? 'own'}
              >
                <h3 className="flex items-center gap-1.5 px-2 pb-1 section-label">
                  {group.domain === undefined ? (
                    'This Domain'
                  ) : (
                    <DomainChip name={group.domain.name} />
                  )}
                </h3>
                {group.uses.map((use) => (
                  <UseRow key={use.id} use={use} onUse={onUse} />
                ))}
              </section>
            ))
          )}
        </div>
      </Surface>
    </section>
  )
}

function Links({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-16 shrink-0 text-label font-semibold text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function ScreenLink({
  name,
  onOpen,
  title,
  ...data
}: { name: string; onOpen: () => void; title?: string } & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={title}
      {...data}
      className="inline-flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-label font-semibold transition-colors hover:bg-accent"
    >
      <GLYPHS.view aria-hidden className="size-3 text-schema-view" />
      {name}
    </button>
  )
}

/** One thing a screen uses: its kind, its name, and a way to it and to its code. */
function UseRow({ use, onUse }: { use: ScreenUse; onUse: ScreensPageProps['onUse'] }) {
  const label = (
    <>
      <UseGlyph kind={use.kind} />
      <span className="min-w-0 flex-1 truncate text-body">
        {use.owner !== undefined && <span className="text-muted-foreground">{use.owner} · </span>}
        <span className="font-semibold">{use.name}</span>
      </span>
    </>
  )
  const first = use.sites[0]
  return (
    <div
      className="group flex items-center gap-1 rounded-md pr-1 transition-colors hover:bg-accent"
      data-use={use.id}
    >
      {use.target === undefined ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5">{label}</span>
      ) : (
        <button
          type="button"
          onClick={() => onUse(use.target!)}
          data-use-open={use.target.id}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {label}
        </button>
      )}
      {first !== undefined && (
        <CodeButton
          small
          place={first}
          {...(use.sites.length > 1
            ? { label: `See the code: the first of ${use.sites.length} places it is named` }
            : {})}
        />
      )}
    </div>
  )
}

const UNTOLD_SHOWN = 6

/** One thing Studio cannot tell: its few words, why on intent, how many places, and its code. */
function UnknownItem({ item }: { item: Untold }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1" data-unknown={item.label}>
      <StateChip state={unknownState(item)} className="font-medium" />
      {item.places !== undefined && (
        <span
          className="shrink-0 text-label font-semibold tabular-nums text-muted-foreground"
          data-untold-places=""
        >
          ×{item.places}
        </span>
      )}
      {item.site !== undefined && <CodeButton small place={{ ...item.site, title: item.label }} />}
    </span>
  )
}

/** What Studio cannot tell about the View: a few words each, why on intent, and its code. */
function CantTell({ items }: { items: readonly Untold[] }) {
  const [all, setAll] = useState(false)
  if (items.length === 0) return null
  const shown = all ? items : items.slice(0, UNTOLD_SHOWN)
  return (
    <div
      className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-lg border border-dashed px-3 py-2"
      data-untold=""
    >
      {shown.map((item) => (
        <UnknownItem key={`${item.label}|${item.hint}`} item={item} />
      ))}
      {items.length > UNTOLD_SHOWN && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="text-label font-semibold text-muted-foreground hover:text-foreground"
        >
          {all ? 'Fewer' : `${items.length - UNTOLD_SHOWN} more`}
        </button>
      )}
    </div>
  )
}

/** The Domain's callables no screen calls, folded until asked for. */
function NoScreenCalls({
  uncalled,
  onUse,
}: {
  uncalled: readonly Uncalled[]
  onUse: ScreensPageProps['onUse']
}) {
  const [open, setOpen] = useState(false)
  return (
    <section data-uncalled="">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-label font-semibold text-muted-foreground hover:text-foreground"
      >
        <ChevronRight
          aria-hidden
          className={cn('size-3.5 transition-transform', open && 'rotate-90')}
        />
        No screen calls
        <Chip>{uncalled.length}</Chip>
      </button>
      {open && (
        <div className="mt-1.5 grid gap-x-4 sm:grid-cols-2 xl:grid-cols-3">
          {uncalled.map((each) => (
            <button
              key={each.key}
              type="button"
              onClick={() => onUse({ lens: 'behavior', id: each.target })}
              data-uncalled-open={each.target}
              className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-body transition-colors hover:bg-accent"
            >
              <UseGlyph kind="call" />
              <span className="min-w-0 truncate">
                {each.owner !== undefined && (
                  <span className="text-muted-foreground">{each.owner} · </span>
                )}
                {each.name}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
