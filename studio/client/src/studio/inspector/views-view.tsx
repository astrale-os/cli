/**
 * The Inspector's page for a View, the same under every lens: what it is, its code where the
 * Schema declares it, what its code reaches as read from source, and the one thing to do with it —
 * open it on the active instance, chosen beside Open — or, on a disabled Open, the one reason it
 * cannot open, on hover.
 */
import type {
  StudioSchemaBundle,
  ViewClassRead,
  ViewPage as ViewPageFacts,
  ViewPages,
  ViewReach,
  ViewReachRead,
} from '@shared/contracts/schema'

import { noCodeOf } from '@shared/contracts/source'
import { Check, Copy } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { activeInstanceWarning, InstanceSwitcher } from '@/components/instance-switcher'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ViewModal } from '@/components/view-modal'
import { useAnatomy, useInstances } from '@/lib/hooks'
import { viewAnchor } from '@/lib/views'

import { GLYPHS } from '../canvas/glyphs'
import { TONE_COLOR } from '../canvas/tones'
import { nameWords, pageId, pagePlace, pageReaches, pagesOf, pageTitle } from '../lenses/pages'
import {
  addressHost,
  classOfRead,
  openBlocker,
  type Reachable,
  VIEW_KIND,
  type ViewFacts,
  viewsOf,
  viewsReaching,
} from '../lenses/views'
import { domainName } from '../project/words'
import { definitionTarget, foreignCallableOf } from '../schema/definitions'
import { resolveClass } from '../schema/inheritance'
import { integrationWords } from '../schema/integrations'
import { moduleLabel } from '../schema/modules'
import { StateChip } from '../state-chip'
import { EFFECTS_NOT_SHOWN, NOT_SHOWN, onePage, routesNotShown, UNKNOWN_VIEW_CODE } from '../states'
import { definitionRef } from './behavior'
import { Untold } from './behavior-view'
import { CodeButton, useCodeOpener, usePlainName } from './code'
import {
  CallableName,
  ClassName,
  DefinitionName,
  Empty,
  Fact,
  Fold,
  Link,
  Meta,
  Page,
  Section,
  Title,
} from './parts'
import { classLink } from './structure'
import { callableTargetOf, type InspectorTarget } from './target'

const SCHEMA_DIR = 'schema'

export function ViewPage({ bundle, slug }: { bundle: StudioSchemaBundle; slug: string }) {
  const noCode = noCodeOf(bundle)
  const { data: anatomy } = useAnatomy(bundle.domainId)
  const view = useMemo(
    () => viewsOf(bundle, anatomy).find((each) => each.slug === slug),
    [anatomy, bundle, slug],
  )
  const anchor = viewAnchor(slug)
  const kicker = [
    'View',
    view?.entrypoint ? 'entrypoint' : undefined,
    view && view.module !== 'root' ? moduleLabel(view.module, SCHEMA_DIR) : undefined,
  ]
    .filter((each) => each !== undefined)
    .join(' · ')
  return (
    <Page
      domainId={bundle.domainId}
      data-comment-outline-inset=""
      data-inspector-view={slug}
      data-anchor-ref={anchor}
      data-anchor-excerpt={slug}
      data-commentable=""
    >
      <Title
        kicker={kicker}
        name={slug}
        icon={<GLYPHS.view style={{ color: TONE_COLOR.view }} />}
        {...(view?.description === undefined ? {} : { description: view.description })}
        domainId={bundle.domainId}
        anchor={anchor}
        {...(view?.declared === undefined ? {} : { file: view.declared.file })}
      />
      {view === undefined ? (
        <Empty>
          {anatomy === undefined && !noCode
            ? 'Reading the Domain’s sources…'
            : `The Schema declares no View ${slug}.`}
        </Empty>
      ) : (
        <>
          <ViewFactsBlock view={view} />
          <OpenView domainId={bundle.domainId} view={view} />
          <Pages view={view} domainId={bundle.domainId} />
          <Reaches bundle={bundle} view={view} />
        </>
      )}
    </Page>
  )
}

/**
 * What the View is, under its title: how it is built, where it opens, and, where its code can be
 * read, its declaration's code and its frontend's when that is another file.
 */
function ViewFactsBlock({ view }: { view: ViewFacts }) {
  const code = useCodeOpener() !== undefined
  const kind = VIEW_KIND[view.kind]
  // without its code, what its release serves says whether it has any; nothing when none was read
  const built =
    kind ?? (view.noCode ? (view.served === false ? 'Declared only' : undefined) : 'Code not found')
  return (
    <div className="-mt-3 space-y-1.5" data-inspector-view-facts="">
      {built !== undefined && (
        <Fact label="Built as">
          <span className={kind === undefined ? 'text-muted-foreground' : undefined}>{built}</span>
        </Fact>
      )}
      {typeof view.served === 'string' && (
        <Fact label="Served at">
          <Address href={view.served} data-view-served="" />
        </Fact>
      )}
      {view.mount !== undefined ? (
        <Fact label="Mounts at">
          <span className="[overflow-wrap:anywhere] font-mono text-body">{view.mount}</span>
        </Fact>
      ) : (
        view.url !== undefined &&
        typeof view.served !== 'string' && (
          <Fact label="Served at">
            <Address href={view.url} />
          </Fact>
        )
      )}
      {view.drift === 'missing-impl' && (
        <Fact label="Route">
          <span className="text-warning">
            It mounts at {view.mount}, which no route of the client serves.
          </span>
        </Fact>
      )}
      {code && view.declared !== undefined && (
        <Fact label="Code">
          <CodeButton place={{ ...view.declared, title: view.slug }} />
        </Fact>
      )}
      {code && view.file !== undefined && view.file !== view.declared?.file && (
        <Fact label="Frontend">
          <CodeButton place={{ file: view.file, title: `${view.slug} · frontend` }} />
        </Fact>
      )}
    </div>
  )
}

/** An address said by its host, shortened; the whole of it on hover, and to copy. */
export function Address({ href, ...data }: { href: string } & Record<`data-${string}`, string>) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(href)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('The address could not be copied')
    }
  }
  const Glyph = copied ? Check : Copy
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span {...data} title={href} className="min-w-0 truncate font-mono text-body">
        {addressHost(href)}
      </span>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copy ${href}`}
        title={copied ? 'Copied' : 'Copy the address'}
        data-action="copy-address"
        className="grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <Glyph aria-hidden className="size-3" />
      </button>
    </span>
  )
}

/**
 * The page's one action: open the View on the active instance, chosen beside it. Where it cannot,
 * Open is disabled and says why on hover. A Publication is not installed: no instance is chosen
 * for it.
 */
export function OpenView({ domainId, view }: { domainId: string; view: ViewFacts }) {
  const [open, setOpen] = useState(false)
  const instances = useInstances()
  const list = instances.data?.instances
  const blocker = instances.isError
    ? 'Couldn’t load instances.'
    : openBlocker(view, list, list === undefined ? null : activeInstanceWarning(list))
  const action = (
    <Button
      size="sm"
      disabled={blocker !== undefined}
      onClick={() => setOpen(true)}
      data-action="open-view"
      aria-describedby={blocker === undefined ? undefined : `open-view-${view.slug}`}
    >
      <GLYPHS.view />
      Open
    </Button>
  )
  return (
    <div data-inspector-open="">
      <div className="flex min-w-0 items-center gap-2">
        {blocker === undefined ? (
          action
        ) : (
          <Tooltip>
            {/* a disabled button takes no hover: what holds it says why */}
            <TooltipTrigger asChild>
              <span
                tabIndex={0}
                data-open-blocked=""
                className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {action}
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" className="px-2.5 py-1.5 text-label leading-relaxed">
              {blocker}
            </TooltipContent>
          </Tooltip>
        )}
        {view.noCode !== 'published' && (
          <span className="flex min-w-0 items-center gap-1.5 text-label text-muted-foreground">
            on
            <InstanceSwitcher />
          </span>
        )}
        {blocker !== undefined && (
          <span id={`open-view-${view.slug}`} data-open-blocker="" className="sr-only">
            {blocker}
          </span>
        )}
      </div>
      {open && <ViewModal domainId={domainId} view={view} open={open} onOpenChange={setOpen} />}
    </div>
  )
}

/**
 * What the View's code reaches, read from its sources; what the reading cannot tell, said. Unknown
 * for an installed View, whose deployment does not publish its code; nothing for a Publication's.
 */
function Reaches({ bundle, view }: { bundle: StudioSchemaBundle; view: ViewFacts }) {
  const reach: ViewReach | undefined = view.reach
  if (view.noCode === 'instance' && view.served !== false)
    return (
      <Section label="Reaches" kind="calls" data-inspector-reach="unknown">
        <StateChip state={UNKNOWN_VIEW_CODE} />
      </Section>
    )
  if (view.noCode) return null
  if (reach === undefined)
    return (
      <Section label="Reaches" kind="calls" data-inspector-reach="unread">
        <StateChip state={NOT_SHOWN} />
      </Section>
    )
  if (reach.status === 'none')
    return (
      <Section label="Reaches" kind="calls" data-inspector-reach="none">
        <Empty>{reach.reason}</Empty>
      </Section>
    )
  if (reach.status === 'unread')
    return (
      <Section label="Reaches" kind="calls" data-inspector-reach="unread">
        <span className="inline-flex items-center gap-1.5">
          <StateChip state={{ ...NOT_SHOWN, hint: reach.reason }} />
          {reach.file !== undefined && (
            <CodeButton
              small
              place={{
                file: reach.file,
                ...(reach.line === undefined ? {} : { line: reach.line }),
              }}
            />
          )}
        </span>
      </Section>
    )
  return <ReachRead bundle={bundle} reach={reach} />
}

function ReachRead({ bundle, reach }: { bundle: StudioSchemaBundle; reach: ViewReachRead }) {
  const nothing =
    reach.calls.length === 0 &&
    reach.definitions.length === 0 &&
    reach.reads.length === 0 &&
    reach.ownDefinitions.length === 0
  return (
    <>
      <div className="-mt-3 space-y-1.5" data-inspector-reach="read">
        <Fact label="Read">
          <span className="text-muted-foreground">
            {reach.files} {reach.files === 1 ? 'module' : 'modules'} followed, never run
          </span>
          {reach.entries.map((entry) => (
            <CodeButton key={entry} small place={{ file: entry }} className="ml-1" />
          ))}
        </Fact>
        {reach.scope === 'frontend' && (
          <Fact label="Shared">
            <span className="text-muted-foreground">
              {reach.sharedWith.join(', ')} {reach.sharedWith.length === 1 ? 'starts' : 'start'}{' '}
              from the same code: what follows is their frontend’s, and which of it this View
              reaches cannot be told from source.
            </span>
          </Fact>
        )}
        {reach.inferred !== undefined && (
          <Fact label="Tied by">
            <span className="text-muted-foreground">{reach.inferred}</span>
          </Fact>
        )}
      </div>
      {nothing && reach.gaps.length === 0 && (
        <Section label="Reaches" kind="calls">
          <Empty>Its code calls and reads nothing of the Domain.</Empty>
        </Section>
      )}
      <ReachFacts bundle={bundle} facts={reach} />
      {reach.ownDefinitions.length > 0 && (
        <Section label="Its own definitions" count={reach.ownDefinitions.length}>
          <ul className="space-y-0.5 text-body leading-relaxed">
            {reach.ownDefinitions.map((definition) => (
              <li key={`${definition.kind}.${definition.id}`}>
                <DefinitionName definition={definitionRef(definition)} domainId={bundle.domainId} />
              </li>
            ))}
          </ul>
          <StateChip state={EFFECTS_NOT_SHOWN} />
        </Section>
      )}
      {reach.gaps.length > 0 && <Untold gaps={reach.gaps} />}
    </>
  )
}

/**
 * What some code reaches, as three lists: the functions it calls, the Classes it reads, the
 * definitions it uses, each where the code names it. A View's whole code and one page's alike.
 */
function ReachFacts({
  bundle,
  facts: reach,
}: {
  bundle: StudioSchemaBundle
  facts: Pick<ViewReachRead, 'calls' | 'reads' | 'definitions'>
}) {
  const domainId = bundle.domainId
  const plain = usePlainName()
  return (
    <>
      {reach.calls.length > 0 && (
        <Section label="Calls" kind="calls" count={reach.calls.length} data-inspector-view-calls="">
          <Fold
            items={reach.calls}
            render={(call) => (
              <div key={call.key} className="space-y-0.5">
                <p className="text-body leading-relaxed">
                  <CallableName
                    target={
                      callableExists(bundle, call.key) ? callableTargetOf(call.key) : undefined
                    }
                    name={calledName(call.key)}
                    glyph="function"
                    domainId={domainId}
                  />
                  <Sites sites={call.sites} />
                </p>
              </div>
            )}
          />
        </Section>
      )}
      {reach.reads.length > 0 && (
        <Section label="Reads" kind="reads" count={reach.reads.length} data-inspector-view-reads="">
          <Fold
            items={reach.reads}
            render={(read) => (
              <div key={read.class} className="space-y-0.5">
                <p className="text-body leading-relaxed">
                  <ClassName
                    link={classLink(bundle, classRefOf(bundle, read))}
                    domainId={domainId}
                  />
                  <Sites sites={read.sites} />
                </p>
                {read.definitions.length > 0 && (
                  <Meta>through {read.definitions.map(plain).join(', ')}</Meta>
                )}
              </div>
            )}
          />
        </Section>
      )}
      {reach.definitions.length > 0 && (
        <Section label="Uses" count={reach.definitions.length} data-inspector-view-uses="">
          <Fold
            items={reach.definitions}
            render={(use) => (
              <div key={`${use.kind}.${use.id}`} className="space-y-0.5">
                <p className="text-body leading-relaxed">
                  <CallableName
                    target={
                      bundle.overlay.definitions.some(
                        (definition) => definition.kind === use.kind && definition.id === use.id,
                      )
                        ? definitionTarget(use)
                        : undefined
                    }
                    name={plain(use.id)}
                    glyph={use.kind === 'query' ? 'query' : 'mutation'}
                    domainId={domainId}
                  />
                  <Sites sites={use.sites} />
                </p>
              </div>
            )}
          />
        </Section>
      )}
    </>
  )
}

/** Where the code names it: its code, opened at the first place; how many more, on hover. */
function Sites({ sites }: { sites: readonly { file: string; line: number }[] }) {
  const [first] = sites
  if (first === undefined) return null
  return (
    <CodeButton
      small
      place={first}
      className="ml-1"
      {...(sites.length > 1
        ? { label: `See the code: the first of ${sites.length} places it is named` }
        : {})}
    />
  )
}

/** Whether a Schema read declares a callable: the Domain's, or a Method of a Class it imports. */
const callableExists = (bundle: StudioSchemaBundle, key: string) => {
  const ir = bundle.ir
  if (ir === null) return false
  const foreign = foreignCallableOf(key)
  if (foreign !== undefined)
    return resolveClass(bundle, foreign.ref)?.methods[foreign.method] !== undefined
  const dot = key.indexOf('.')
  return dot < 0
    ? ir.functions[key] !== undefined
    : ir.classes[key.slice(0, dot)]?.methods[key.slice(dot + 1)] !== undefined
}

/** A callable as a list names it: `Class.method`, another Domain's after its Domain's name. */
function calledName(key: string): string {
  const foreign = foreignCallableOf(key)
  return foreign === undefined
    ? key
    : `${domainName(foreign.ref.origin)} · ${foreign.ref.name}.${foreign.method}`
}

/** The Class a View reads, as a reference the Structure lens opens. */
const classRefOf = (bundle: StudioSchemaBundle, read: ViewClassRead) =>
  classOfRead(read.class, bundle.ir?.domain ?? bundle.domainId)

/** A page by its name, opening it; after it, its path, or for a layout how many pages it frames. */
function PageName({
  view,
  page,
  pages,
  domainId,
}: {
  view: Pick<ViewFacts, 'slug'>
  page: ViewPageFacts
  /** how many pages the View has, layouts aside */
  pages: number
  domainId: string
}) {
  const place = pagePlace(page, pages)
  return (
    <>
      <GLYPHS.view
        aria-hidden
        className="mr-[0.3em] inline-block h-[1em] w-[1em] align-[-0.15em]"
        style={{ color: page.layout ? undefined : TONE_COLOR.view }}
      />
      <Link target={pageId(view.slug, page.id)} domainId={domainId}>
        {pageTitle(page)}
      </Link>
      {place !== undefined && (
        <span
          className={
            page.layout
              ? 'ml-1.5 text-label text-muted-foreground'
              : 'ml-1.5 font-mono text-label text-muted-foreground'
          }
        >
          {place}
        </span>
      )}
    </>
  )
}

const countPages = (read: ViewPages) => read.pages.filter((page) => !page.layout).length

/**
 * A View's pages, as its router declares them; none said for a View read as one page. Unknown for
 * an installed View, whose deployment does not publish its code.
 */
function Pages({ view, domainId }: { view: ViewFacts; domainId: string }) {
  const read = pagesOf(view)
  if (read === undefined && view.noCode === 'instance' && view.served !== false)
    return (
      <Section label="Pages" kind="views" data-inspector-view-pages="unknown">
        <StateChip state={UNKNOWN_VIEW_CODE} />
      </Section>
    )
  if (read === undefined) return null
  if (read.router === 'none')
    return (
      <Section label="Pages" kind="views" data-inspector-view-pages="none">
        <StateChip
          state={onePage(read.gaps.length > 0 ? read.gaps.map((gap) => gap.reason) : undefined)}
        />
      </Section>
    )
  const pages = countPages(read)
  return (
    <Section label="Pages" kind="views" count={pages} data-inspector-view-pages={read.router}>
      {read.gaps.length > 0 && <StateChip state={routesNotShown(read.gaps.length)} />}
      <Fold
        items={read.pages}
        limit={12}
        render={(page) => (
          <p key={page.id} className="text-body leading-relaxed">
            <PageName view={view} page={page} pages={pages} domainId={domainId} />
          </p>
        )}
      />
    </Section>
  )
}

/**
 * The Inspector's page for one page of a View: what its code calls it, its code where its router
 * declares it, where its links lead and which pages lead to it, and what the code it renders reaches.
 */
export function PageDetail({
  bundle,
  slug,
  page: pageKey,
}: {
  bundle: StudioSchemaBundle
  slug: string
  /** the page's id among its View's pages */
  page: string
}) {
  const { data: anatomy } = useAnatomy(bundle.domainId)
  const code = useCodeOpener() !== undefined
  const domainId = bundle.domainId
  const view = useMemo(
    () => viewsOf(bundle, anatomy).find((each) => each.slug === slug),
    [anatomy, bundle, slug],
  )
  const read = view === undefined ? undefined : pagesOf(view)
  const page = read?.pages.find((each) => each.id === pageKey)
  const id = pageId(slug, pageKey)
  const whole = read?.router === 'none'
  const pages = read === undefined ? 0 : countPages(read)
  const name = page === undefined ? pageKey : whole ? nameWords(slug) : pageTitle(page)
  const from =
    read === undefined || page === undefined || page.layout
      ? []
      : read.pages.filter(
          (other) => other !== page && other.links.some((link) => link.to === page.path),
        )
  const framed =
    read === undefined || page?.frames === undefined
      ? []
      : read.pages.filter((other) => !other.layout && page.frames!.includes(other.path))
  return (
    <Page
      domainId={domainId}
      data-comment-outline-inset=""
      data-inspector-page={id}
      data-anchor-ref={id}
      data-anchor-excerpt={name}
      data-commentable=""
    >
      <Title
        kicker={`${page?.layout ? 'Layout' : 'Page'} · ${slug}`}
        name={name}
        icon={<GLYPHS.view style={{ color: TONE_COLOR.view }} />}
        domainId={domainId}
        anchor={id}
        {...(page === undefined ? {} : { file: page.file })}
      />
      {view === undefined || read === undefined || page === undefined ? (
        <Empty>
          {anatomy === undefined
            ? 'Reading the Domain’s sources…'
            : `The View ${slug} has no such page.`}
        </Empty>
      ) : (
        <>
          <div className="-mt-3 space-y-1.5" data-inspector-page-facts="">
            {whole ? (
              <Fact label="Pages">
                <StateChip state={onePage()} />
              </Fact>
            ) : page.layout ? (
              <Fact label="Frames">
                <span className="text-muted-foreground">
                  {framed.length >= pages
                    ? 'Every page: what it reaches is reached on each.'
                    : `${framed.length} of the View’s ${pages} pages: what it reaches is reached on each.`}
                </span>
              </Fact>
            ) : (
              <Fact label="Path">
                <span className="[overflow-wrap:anywhere] font-mono text-label">{page.path}</span>
                {page.params.length > 0 && (
                  <span className="text-muted-foreground"> · takes {page.params.join(', ')}</span>
                )}
              </Fact>
            )}
            {code && (
              <Fact label="Code">
                <CodeButton place={{ file: page.file, line: page.line, title: name }} />
              </Fact>
            )}
            <Fact label="View">
              <Link target={view.id} domainId={domainId}>
                {view.slug}
              </Link>
            </Fact>
          </div>

          {page.layout && framed.length > 0 && framed.length < pages && (
            <Section
              label="Frames"
              kind="views"
              count={framed.length}
              data-inspector-page-frames=""
            >
              <Fold
                items={framed}
                limit={12}
                render={(other) => (
                  <p key={other.id} className="text-body leading-relaxed">
                    <PageName view={view} page={other} pages={pages} domainId={domainId} />
                  </p>
                )}
              />
            </Section>
          )}
          {page.links.length > 0 && (
            <Section
              label="Goes to"
              kind="views"
              count={page.links.length}
              data-inspector-page-links=""
            >
              <Fold
                items={page.links}
                limit={12}
                render={(link) => {
                  const target = read.pages.find((each) => !each.layout && each.path === link.to)
                  return (
                    <div key={link.to} className="space-y-0.5" data-page-link={link.to}>
                      <p className="text-body leading-relaxed">
                        {target ? (
                          <PageName view={view} page={target} pages={pages} domainId={domainId} />
                        ) : (
                          <span className="font-mono text-label">{link.to}</span>
                        )}
                      </p>
                      {link.label !== undefined && <Meta>by “{link.label}”</Meta>}
                      <Sites sites={link.sites} />
                    </div>
                  )
                }}
              />
            </Section>
          )}
          {from.length > 0 && (
            <Section
              label="Reached from"
              kind="views"
              count={from.length}
              data-inspector-page-from=""
            >
              <Fold
                items={from}
                limit={12}
                render={(other) => (
                  <p key={other.id} className="text-body leading-relaxed">
                    <PageName view={view} page={other} pages={pages} domainId={domainId} />
                  </p>
                )}
              />
            </Section>
          )}
          {page.calls.length + page.reads.length + page.definitions.length === 0 ? (
            <Section label="Reaches" kind="calls">
              <Empty>None</Empty>
            </Section>
          ) : (
            <ReachFacts bundle={bundle} facts={page} />
          )}
          {page.unresolved.length > 0 && <Untold gaps={page.unresolved} />}
        </>
      )}
    </Page>
  )
}

/**
 * The Views lens's answer about a Class, a function or a definition: the Views whose code reaches
 * it, as read from source, and the Views whose code could not be read in full, so a View left
 * out of the list is said not to reach it only when every View's code was read.
 */
export function ViewsBody({
  bundle,
  target,
}: {
  bundle: StudioSchemaBundle
  target: Exclude<InspectorTarget, { kind: 'missing' | 'view' | 'page' | 'trigger' | 'constant' }>
}) {
  const noCode = noCodeOf(bundle)
  const { data: anatomy } = useAnatomy(bundle.domainId)
  const views = useMemo(() => viewsOf(bundle, anatomy), [anatomy, bundle])
  const domain = bundle.ir?.domain ?? bundle.domainId
  const what = reachableOf(target)
  const name = target.kind === 'class' ? target.ref.name : nameOf(target)
  if (views.length === 0)
    return (
      <Section label="Views" kind="views">
        <Empty>
          {noCode === 'published'
            ? 'The published Schema declares no View.'
            : noCode === 'instance'
              ? 'The installed Schema declares no View.'
              : 'This Domain declares no View.'}
        </Empty>
      </Section>
    )
  // without its Domain's code, nothing is known of what its Views reach: unknown where installed
  if (noCode === 'instance' && views.some((view) => view.served !== false))
    return (
      <Section label="Views" kind="views" data-inspector-views-reaching="unknown">
        <StateChip state={UNKNOWN_VIEW_CODE} />
      </Section>
    )
  if (noCode) return null
  if (what === undefined)
    return (
      <Section label="Views" kind="views">
        <Empty>Not used directly by Views</Empty>
      </Section>
    )
  const { reaching, untold } = viewsReaching(views, what, domain)
  return (
    <Section label="Views" kind="views" count={reaching.length} data-inspector-views-reaching="">
      {reaching.length > 0 ? (
        <div className="space-y-1.5">
          {reaching.map(({ view, how, shared }) => (
            <p key={view.slug} className="text-body leading-relaxed">
              <GLYPHS.view
                aria-hidden
                className="mr-[0.3em] inline-block h-[1em] w-[1em] align-[-0.15em]"
                style={{ color: TONE_COLOR.view }}
              />
              <Link target={view.id} domainId={bundle.domainId}>
                {view.slug}
              </Link>
              <span className="text-muted-foreground">
                {' '}
                {how === 'calls' ? 'calls it' : how === 'reads' ? 'reads it' : 'uses it'}
                {shared && ', through the frontend it shares'}
              </span>
              <PagesReaching view={view} what={what} domain={domain} domainId={bundle.domainId} />
            </p>
          ))}
        </div>
      ) : untold.length === 0 ? (
        <Empty>No View’s code reaches {name}.</Empty>
      ) : null}
      {untold.length > 0 &&
        (untold.length === views.length ? (
          <StateChip state={NOT_SHOWN} />
        ) : (
          <Meta>{`${untold.map((view) => view.slug).join(', ')} may also use it.`}</Meta>
        ))}
    </Section>
  )
}

/** The pages of a View whose own code reaches `what`, each by its name; none said for one page. */
function PagesReaching({
  view,
  what,
  domain,
  domainId,
}: {
  view: ViewFacts
  what: Reachable
  domain: string
  domainId: string
}) {
  const read = pagesOf(view)
  if (read === undefined || read.router === 'none') return null
  const pages = read.pages.filter((page) => pageReaches(page, what, domain))
  if (pages.length === 0) return null
  return (
    <span className="block pl-[1.3em] text-body" data-inspector-pages-reaching="">
      <span className="text-muted-foreground">on </span>
      {pages.map((page, index) => (
        <span key={page.id}>
          {index > 0 && <span className="text-muted-foreground">, </span>}
          <Link target={pageId(view.slug, page.id)} domainId={domainId}>
            {pageTitle(page)}
          </Link>
        </span>
      ))}
    </span>
  )
}

function reachableOf(
  target: Exclude<InspectorTarget, { kind: 'missing' | 'view' | 'page' | 'trigger' | 'constant' }>,
): Reachable | undefined {
  switch (target.kind) {
    case 'class':
      return { kind: 'class', origin: target.ref.origin, name: target.ref.name }
    case 'function':
      return { kind: 'function', key: target.key }
    case 'definition':
      return { kind: 'definition', definition: target.definition.kind, id: target.definition.id }
    case 'integration':
      return undefined
  }
}

function nameOf(
  target: Exclude<
    InspectorTarget,
    { kind: 'missing' | 'view' | 'page' | 'trigger' | 'constant' | 'class' }
  >,
) {
  return target.kind === 'function'
    ? target.key
    : target.kind === 'definition'
      ? target.definition.id
      : integrationWords(target.integration.key, target.integration).title
}
