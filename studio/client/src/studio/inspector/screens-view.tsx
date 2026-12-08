/**
 * The Inspector's pages for what the Views lens draws inside a View: a screen, a section of
 * screens, a link between two screens. Each says what it is and where it sits, then what the code
 * says of it, each fact with its code a click away; what Studio cannot tell, as a short label with
 * why on hover. Read from the lens's own model (`../views/model`), so the page and the canvas
 * never disagree.
 */
import type { SourceSite, StudioSchemaBundle } from '@shared/contracts/schema'

import { CircleHelp, MoveRight } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'

import { useAnatomy } from '@/lib/hooks'

import { GLYPHS } from '../canvas/glyphs'
import { TONE_COLOR } from '../canvas/tones'
import { VERB_WORDS } from '../lenses/behavior'
import { goesId, pageId, parsePageId, sectionId } from '../lenses/pages'
import { domainName } from '../project/words'
import { StateChip } from '../state-chip'
import { type State } from '../states'
import {
  byDomain,
  linkWords,
  type Screen,
  type ScreenUse,
  type ViewScreens,
  viewsModelOf,
} from '../views/model'
import { CodeButton, useCodeOpener } from './code'
import {
  CallableName,
  ClassName,
  Empty,
  Fact,
  Fold,
  Joined,
  Link,
  Meta,
  Page,
  Section,
  Title,
} from './parts'
import { classLink } from './structure'

/** What a link the reading cannot follow is called, on the canvas and here. */
const LINK_UNKNOWN = 'Link target unknown'

/** A View as the lens reads it, by its slug; none while the Domain's sources are read. */
function useViewScreens(bundle: StudioSchemaBundle, slug: string | undefined) {
  const { data: anatomy } = useAnatomy(bundle.domainId)
  const view = useMemo(
    () =>
      slug === undefined
        ? undefined
        : viewsModelOf(bundle, anatomy).views.find((each) => each.view.slug === slug),
    [anatomy, bundle, slug],
  )
  return { view, reading: anatomy === undefined }
}

const unknown = (label: string, hint: string): State => ({ label, hint, glyph: CircleHelp })

/** A screen by its name, opening it; after it, its path. */
function ScreenName({
  view,
  screen,
  domainId,
  path = true,
}: {
  view: ViewScreens
  screen: Screen
  domainId: string
  path?: boolean
}) {
  const Glyph = screen.frame ? GLYPHS.frame : GLYPHS.view
  return (
    <span data-screen-name={screen.id}>
      <Glyph
        aria-hidden
        className="mr-[0.3em] inline-block h-[1em] w-[1em] align-[-0.15em]"
        style={{ color: screen.frame ? undefined : TONE_COLOR.view }}
      />
      <Link target={pageId(view.view.slug, screen.id)} domainId={domainId}>
        {screen.name}
      </Link>
      {path && screen.path !== undefined && (
        <span className="ml-1.5 font-mono text-label text-muted-foreground">{screen.path}</span>
      )}
    </span>
  )
}

/** Where the code says it: its code at the first place, each other place beside it. */
function Sites({ sites, title }: { sites: readonly SourceSite[]; title?: string }) {
  if (sites.length === 0) return null
  return (
    <span className="ml-1 inline-flex gap-0.5 align-middle">
      {sites.slice(0, 4).map((site, index) => (
        <CodeButton
          key={`${site.file}:${site.line}`}
          small
          place={{ ...site, ...(title === undefined ? {} : { title }) }}
          {...(sites.length > 1
            ? { label: `See the code: place ${index + 1} of ${sites.length}` }
            : {})}
        />
      ))}
    </span>
  )
}

/** How many screens a frame wraps, in words. */
function framesWords(screen: Screen, view: ViewScreens): string {
  const pages = view.screens.filter((each) => !each.frame).length
  return screen.frames.length >= pages
    ? 'Every screen'
    : `${screen.frames.length} of the View’s ${pages} screens`
}

// ── a screen ──

export function ScreenPage({
  bundle,
  slug,
  page,
}: {
  bundle: StudioSchemaBundle
  slug: string
  /** the screen's id among its View's pages */
  page: string
}) {
  const { view, reading } = useViewScreens(bundle, slug)
  const code = useCodeOpener() !== undefined
  const domainId = bundle.domainId
  const screen = view?.screens.find((each) => each.id === page)
  const id = pageId(slug, page)
  const name = screen?.name ?? page
  const pages = view?.screens.filter((each) => !each.frame).length ?? 0
  const section = view?.sections.find((each) => each.id === screen?.section)
  const kicker = [
    screen?.frame ? 'Frame' : 'Screen',
    screen?.start && pages > 1 ? 'opens here' : undefined,
    view?.name ?? slug,
  ]
    .filter((each) => each !== undefined)
    .join(' · ')
  const Glyph = screen?.frame ? GLYPHS.frame : GLYPHS.view
  return (
    <Page
      domainId={domainId}
      data-comment-outline-inset=""
      data-inspector-page={id}
      data-anchor-ref={id}
      data-anchor-excerpt={name}
    >
      <Title
        kicker={kicker}
        name={name}
        icon={<Glyph style={{ color: screen?.frame ? undefined : TONE_COLOR.view }} />}
        domainId={domainId}
        anchor={id}
        {...(screen?.site === undefined ? {} : { file: screen.site.file })}
      />
      {view === undefined || screen === undefined ? (
        <Empty>
          {reading ? 'Reading the Domain’s sources…' : `The View ${slug} has no such screen.`}
        </Empty>
      ) : (
        <>
          <div className="-mt-3 space-y-1.5" data-inspector-page-facts="">
            {screen.frame ? (
              <Fact label="Wraps">
                <span className="text-muted-foreground">{framesWords(screen, view)}</span>
              </Fact>
            ) : (
              screen.path !== undefined && (
                <Fact label="Path">
                  <span className="[overflow-wrap:anywhere] font-mono text-label">
                    {screen.path}
                  </span>
                  {screen.params.length > 0 && (
                    <span className="text-muted-foreground">
                      {' '}
                      · takes {screen.params.join(', ')}
                    </span>
                  )}
                </Fact>
              )
            )}
            {section !== undefined && (
              <Fact label="Section">
                <Link target={sectionId(slug, section.id)} domainId={domainId}>
                  {section.name}
                </Link>
              </Fact>
            )}
            <Fact label="View">
              <Link target={view.view.id} domainId={domainId}>
                {view.name}
              </Link>
            </Fact>
            {code && screen.site !== undefined && (
              <Fact label="Code">
                <CodeButton place={{ ...screen.site, title: name }} />
              </Fact>
            )}
          </div>
          {view.read === 'one' && (
            <StateChip
              state={unknown(
                'Screens · unknown',
                'Its code declares no route Studio reads, so it shows as one screen.',
              )}
            />
          )}
          {screen.frame && screen.frames.length < pages && (
            <Section label="Wraps" kind="views" count={screen.frames.length}>
              <Fold
                items={screen.frames.flatMap((each) => {
                  const framed = view.screens.find((other) => other.id === each)
                  return framed === undefined ? [] : [framed]
                })}
                limit={12}
                render={(framed) => (
                  <p key={framed.id} className="text-body leading-relaxed">
                    <ScreenName view={view} screen={framed} domainId={domainId} />
                  </p>
                )}
              />
            </Section>
          )}
          <GoesTo view={view} screen={screen} domainId={domainId} />
          <ReachedFrom view={view} screen={screen} domainId={domainId} />
          <Uses bundle={bundle} screen={screen} />
          <CantTell screen={screen} />
        </>
      )}
    </Page>
  )
}

/** Where a screen's links lead, by their words; those the reading cannot follow, said so. */
function GoesTo({
  view,
  screen,
  domainId,
}: {
  view: ViewScreens
  screen: Screen
  domainId: string
}) {
  const from = pageId(view.view.slug, screen.id)
  const lost = screen.unknowns.filter((each) => each.label === LINK_UNKNOWN)
  const count = screen.links.length + lost.length
  if (count === 0) return null
  return (
    <Section label="Goes to" kind="views" count={count} data-inspector-page-links="">
      <Fold
        items={screen.links}
        limit={12}
        render={(link) => {
          const target = view.screens.find((each) => each.id === link.to)
          if (target === undefined) return null
          const words = linkWords(link, target)
          return (
            <div key={link.to} className="space-y-0.5" data-page-link={link.to}>
              <p className="text-body leading-relaxed">
                <ScreenName view={view} screen={target} domainId={domainId} path={false} />
                <Sites sites={link.sites} title={`${screen.name} → ${target.name}`} />
              </p>
              {words.length > 0 && (
                <Meta>
                  <Link
                    target={goesId(from, pageId(view.view.slug, target.id))}
                    domainId={domainId}
                  >
                    {words.map((label) => `“${label}”`).join(', ')}
                  </Link>
                </Meta>
              )}
            </div>
          )
        }}
      />
      {lost.map((each, index) => (
        <p
          key={index}
          className="flex items-center gap-1 text-body leading-relaxed"
          data-page-link-unknown=""
        >
          <StateChip state={unknown(each.label, each.hint)} />
          {each.site !== undefined && <Sites sites={[each.site]} />}
        </p>
      ))}
    </Section>
  )
}

/** The screens, and the frames round it, whose links lead to a screen. */
function ReachedFrom({
  view,
  screen,
  domainId,
}: {
  view: ViewScreens
  screen: Screen
  domainId: string
}) {
  const from = screen.from.flatMap((id) => {
    const other = view.screens.find((each) => each.id === id)
    return other === undefined ? [] : [other]
  })
  if (from.length === 0) return null
  return (
    <Section label="Reached from" kind="views" count={from.length} data-inspector-page-from="">
      <Fold
        items={from}
        limit={12}
        render={(other) => (
          <p key={other.id} className="text-body leading-relaxed">
            <ScreenName view={view} screen={other} domainId={domainId} path={false} />
            {other.frame && <span className="ml-1.5 text-label text-muted-foreground">frame</span>}
          </p>
        )}
      />
    </Section>
  )
}

/** What a Mutation changes, in words: `creates Ticket · links Raised by, About account`. */
function changeWords(use: ScreenUse): string | undefined {
  const changes = use.changes ?? []
  if (changes.length === 0) return undefined
  return changes
    .map((change) => `${VERB_WORDS[change.verb]} ${change.names.join(', ')}`)
    .join(' · ')
}

/** One thing a screen uses, by its name, opening it; its code beside it. */
function UseLine({
  bundle,
  use,
  shown = [],
}: {
  bundle: StudioSchemaBundle
  use: ScreenUse
  /** a Query: the Classes the screen reads through it, what it walks between them last */
  shown?: readonly ScreenUse[]
}) {
  const domainId = bundle.domainId
  const name =
    use.kind === 'read' && use.ref !== undefined ? (
      <ClassName link={classLink(bundle, use.ref)} domainId={domainId} />
    ) : (
      <CallableName
        target={use.target?.id}
        name={use.owner === undefined ? use.name : `${use.owner}.${use.name}`}
        glyph={use.kind === 'call' ? 'function' : use.kind === 'read' ? 'query' : use.kind}
        domainId={domainId}
      />
    )
  const changes = changeWords(use)
  const undeclared = use.kind === 'call' && use.target === undefined && use.domain === undefined
  return (
    <div className="space-y-0.5" data-screen-use={use.id}>
      <p className="text-body leading-relaxed">
        {name}
        <Sites sites={use.sites} />
      </p>
      {use.through !== undefined && <Meta>through {use.through.join(', ')}</Meta>}
      {shown.length > 0 && (
        <Meta data-screen-shown="">
          shows{' '}
          <Joined
            limit={6}
            items={[...shown]
              .sort((left, right) => (left.relationship ? 1 : 0) - (right.relationship ? 1 : 0))
              .flatMap((read) =>
                read.ref === undefined
                  ? []
                  : [
                      <ClassName
                        key={read.id}
                        link={classLink(bundle, read.ref)}
                        domainId={domainId}
                        glyph={false}
                      />,
                    ],
              )}
          />
        </Meta>
      )}
      {changes !== undefined && <Meta data-screen-changes="">{changes}</Meta>}
      {use.untold !== undefined && <StateChip state={unknown('Changes · unknown', use.untold)} />}
      {undeclared && (
        <StateChip
          state={{
            label: 'Not declared',
            hint: 'No Schema declares it, so the call fails.',
            glyph: CircleHelp,
            tone: 'warning',
          }}
        />
      )}
    </div>
  )
}

/**
 * What a screen's own code uses, by Domain, this one's first: what it shows (each Query, with the
 * Classes read through it, then each Class read without one), what it changes (each Mutation,
 * with what its build writes), what it calls. A frame's uses are its own, never repeated on the
 * screens it wraps.
 */
function Uses({ bundle, screen }: { bundle: StudioSchemaBundle; screen: Screen }) {
  if (screen.uses.length === 0)
    return (
      <Section label="Uses" kind="calls" data-inspector-screen-uses="none">
        <Empty>Its own code shows, changes and calls nothing of a Domain.</Empty>
      </Section>
    )
  const own = bundle.ir?.domain ?? bundle.domainId
  return (
    <>
      {byDomain(screen.uses).map(({ domain, uses }) => {
        const queries = uses.filter((use) => use.kind === 'query')
        const named = new Set(queries.map((use) => use.name))
        const shownBy = (query: ScreenUse) =>
          uses.filter((use) => use.kind === 'read' && use.through?.includes(query.name))
        // a read the screen makes through a Query it runs is said with that Query
        const alone = uses.filter(
          (use) => use.kind === 'read' && !(use.through ?? []).some((name) => named.has(name)),
        )
        const shows = [...queries, ...alone]
        const changes = uses.filter((use) => use.kind === 'mutation')
        const calls = uses.filter((use) => use.kind === 'call')
        const groups: [string, ScreenUse[]][] = [
          ['Shows', shows],
          ['Changes', changes],
          ['Calls', calls],
        ]
        return (
          <Section
            key={domain?.origin ?? own}
            label={domain?.name ?? domainName(own)}
            data-inspector-screen-domain={domain?.origin ?? own}
          >
            {groups.map(([label, listed]) =>
              listed.length === 0 ? null : (
                <Group key={label} label={label} count={listed.length}>
                  <Fold
                    items={listed}
                    render={(use) => (
                      <UseLine
                        key={use.id}
                        bundle={bundle}
                        use={use}
                        {...(use.kind === 'query' ? { shown: shownBy(use) } : {})}
                      />
                    )}
                  />
                </Group>
              ),
            )}
          </Section>
        )
      })}
    </>
  )
}

/** A labelled run of rows inside a section. */
function Group({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return (
    <div className="space-y-1" data-screen-group={label}>
      <p className="text-label text-muted-foreground">
        {label} <span className="tabular-nums">{count}</span>
      </p>
      {children}
    </div>
  )
}

/** What Studio cannot tell of a screen, links aside: each label once, why on hover, its code. */
function CantTell({ screen }: { screen: Screen }) {
  const untold = screen.unknowns.filter((each) => each.label !== LINK_UNKNOWN)
  if (untold.length === 0) return null
  return (
    <Section label="Can’t tell" kind="untold" count={untold.length} data-inspector-untold="">
      <ul className="space-y-1.5">
        {untold.map((each, index) => (
          <li key={index} className="flex items-center gap-1">
            <StateChip state={unknown(each.label, each.hint)} />
            {each.site !== undefined && <Sites sites={[each.site]} />}
          </li>
        ))}
      </ul>
    </Section>
  )
}

// ── a link ──

export function LinkPage({
  bundle,
  id,
  from,
  to,
}: {
  bundle: StudioSchemaBundle
  id: string
  /** the screen it leaves, by selection id */
  from: string
  /** the screen it leads to, by selection id; `away.<from>` where the reading cannot tell */
  to: string
}) {
  const ends = parsePageId(from)
  const { view, reading } = useViewScreens(bundle, ends?.slug)
  const domainId = bundle.domainId
  const source = view?.screens.find((each) => each.id === ends?.page)
  const away = to.startsWith('away.')
  const target = away
    ? undefined
    : (() => {
        const end = parsePageId(to)
        // a screen of another View is read from that View, once the reading tells such links
        return end?.slug === ends?.slug
          ? view?.screens.find((each) => each.id === end?.page)
          : undefined
      })()
  const link = source?.links.find((each) => each.to === target?.id)
  const lost = away ? (source?.unknowns.filter((each) => each.label === LINK_UNKNOWN) ?? []) : []
  const name = `${source?.name ?? '?'} → ${away ? LINK_UNKNOWN.toLowerCase() : (target?.name ?? '?')}`
  const missing = view === undefined || source === undefined || (!away && link === undefined)
  const code = useCodeOpener() !== undefined
  return (
    <Page
      domainId={domainId}
      data-comment-outline-inset=""
      data-inspector-link-page={id}
      data-anchor-ref={id}
      data-anchor-excerpt={name}
    >
      <Title
        kicker={`Link · ${view?.name ?? ends?.slug ?? ''}`}
        name={name}
        icon={<MoveRight style={{ color: TONE_COLOR.view }} />}
        domainId={domainId}
        anchor={id}
      />
      {missing ? (
        <Empty>
          {reading ? 'Reading the Domain’s sources…' : 'Its code no longer writes this link.'}
        </Empty>
      ) : (
        <>
          <div className="-mt-3 space-y-1.5" data-inspector-link-facts="">
            <Fact label="From">
              <ScreenName view={view} screen={source} domainId={domainId} />
            </Fact>
            {source.frame && (
              <Fact label="On">
                <span className="text-muted-foreground">{framesWords(source, view)}</span>
              </Fact>
            )}
            <Fact label="To">
              {target !== undefined ? (
                <ScreenName view={view} screen={target} domainId={domainId} />
              ) : (
                <StateChip
                  state={unknown(
                    LINK_UNKNOWN,
                    [...new Set(lost.map((each) => each.hint))].join(' '),
                  )}
                />
              )}
            </Fact>
            {code && link !== undefined && link.sites.length > 0 && (
              <Fact label="Code">
                <span className="inline-flex items-center gap-1" data-inspector-link-code="">
                  <CodeButton place={{ ...link.sites[0]!, title: name }} />
                  <Sites sites={link.sites.slice(1)} title={name} />
                </span>
              </Fact>
            )}
          </div>
          {link !== undefined && (
            <Section
              label="Words"
              kind="views"
              count={link.labels.length}
              data-inspector-link-words=""
            >
              {link.labels.length === 0 ? (
                <Empty>The code writes no words on it.</Empty>
              ) : (
                <ul className="space-y-1">
                  {link.labels.map((label) => (
                    <li key={label} className="text-body font-medium leading-relaxed">
                      “{label}”
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}
          {lost.length > 0 && (
            <Section label="Can’t tell" kind="untold" count={lost.length} data-inspector-untold="">
              <ul className="space-y-1.5">
                {lost.map((each, index) => (
                  <li key={index} className="flex items-start gap-1 text-body leading-relaxed">
                    <span className="min-w-0 flex-1">{each.hint}</span>
                    {each.site !== undefined && <Sites sites={[each.site]} title={name} />}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </Page>
  )
}

// ── a section ──

export function SectionPage({
  bundle,
  id,
  slug,
  section: key,
}: {
  bundle: StudioSchemaBundle
  id: string
  slug: string
  /** the section's id among its View's sections */
  section: string
}) {
  const { view, reading } = useViewScreens(bundle, slug)
  const domainId = bundle.domainId
  const section = view?.sections.find((each) => each.id === key)
  const name = section?.name ?? key
  const inside = new Set(section?.screens ?? [])
  const screens = (view?.screens ?? []).filter((each) => inside.has(each.id))
  // the screens outside it whose links lead in: how a person enters it
  const entries = (view?.screens ?? []).filter(
    (each) => !inside.has(each.id) && each.links.some((link) => inside.has(link.to)),
  )
  return (
    <Page
      domainId={domainId}
      data-comment-outline-inset=""
      data-inspector-section={id}
      data-anchor-ref={id}
      data-anchor-excerpt={name}
    >
      <Title
        kicker={`Section · ${view?.name ?? slug}`}
        name={name}
        icon={<GLYPHS.view style={{ color: TONE_COLOR.view }} />}
        domainId={domainId}
        anchor={id}
      />
      {view === undefined || section === undefined ? (
        <Empty>
          {reading ? 'Reading the Domain’s sources…' : `The View ${slug} has no such section.`}
        </Empty>
      ) : (
        <>
          <div className="-mt-3 space-y-1.5">
            <Fact label="Path">
              <span className="font-mono text-label">{section.path}</span>
            </Fact>
            <Fact label="View">
              <Link target={view.view.id} domainId={domainId}>
                {view.name}
              </Link>
            </Fact>
          </div>
          <Section
            label="Screens"
            kind="views"
            count={screens.length}
            data-inspector-section-screens=""
          >
            <Fold
              items={screens}
              limit={12}
              render={(screen) => (
                <p key={screen.id} className="text-body leading-relaxed">
                  <ScreenName view={view} screen={screen} domainId={domainId} />
                </p>
              )}
            />
          </Section>
          {entries.length > 0 && (
            <Section
              label="Entered from"
              kind="views"
              count={entries.length}
              data-inspector-section-from=""
            >
              <Fold
                items={entries}
                limit={12}
                render={(screen) => (
                  <p key={screen.id} className="text-body leading-relaxed">
                    <ScreenName view={view} screen={screen} domainId={domainId} path={false} />
                  </p>
                )}
              />
            </Section>
          )}
        </>
      )}
    </Page>
  )
}
