/**
 * A rule's page, for what the Rules map selects that is no Class or function: one rule site
 * (`class.Host#read`, `class.X.method.m#call`) read as a sentence, where it sits and its
 * notation, with its walk step by step beside its Figure on the stage under the canvas, numbered
 * as the map numbers it; a row that holds several rules (`class.X#call`, `class.X#holds`, the
 * Domain functions card) as those rules, each read; a form of constraint (`constraint.no-self`),
 * or a constant the rules are written as (`written.true`), as every place it sits. Where the
 * Schema writes nothing, the page says what the Kernel admits instead.
 */
import type { SourceSpan, StudioSchemaBundle } from '@shared/contracts/schema'

import { Cast, FocusedWordCard, Notation, Reading } from '@astrale-os/visual/react'
import {
  Blocks,
  Crown,
  Globe,
  KeyRound,
  type LucideIcon,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  UserCheck,
} from 'lucide-react'

import type { SceneRule, SceneRuleName } from './scene/types'

import { CodeButton, CodeName, codePlaceOf, useCodeOpener } from './inspector/code'
import { DomainCode } from './inspector/domain-code'
import { Disclosure, Empty, Fact, Link, Meta, Page, Section, Title } from './inspector/parts'
import {
  constraintFormOf,
  constraintSites,
  DOMAIN_FUNCTIONS,
  ruleFoldOf,
  ruleOwnerOf,
  ruleRowOf,
  ruleSiteOf,
  rowSiteOf,
  writtenSites,
} from './lenses/rules'
import { originShort } from './lenses/structure'
import { admissionLabel, markOf, opOf } from './rules/admission'
import {
  classOfTarget,
  defaultConstant,
  kernelDefaultOf,
  type RuleSite,
  rulesOf,
} from './rules/model'
import { Admission, ConstraintMark, RuleMark, RuleMarks } from './rules/rule-mark'
import { RuleHost, RuleNames, UnreadNote } from './rules/rule-view'
import { plainPhrase } from './scene/role-word'
import { Staged } from './stage/staged'
import { RuleStage } from './stage/walk-stage'

/** Whether `id` opens a rule's page rather than a Class's, a function's or a Policy's. */
export function opensRulePage(id: string): boolean {
  return (
    (id.includes('#') && !id.endsWith('#none')) ||
    id.startsWith('constraint.') ||
    id.startsWith('written.') ||
    id === DOMAIN_FUNCTIONS
  )
}

/**
 * What a rule selection opens under a lens that draws no rule: the Class, Method or function
 * it sits on (`class.X.method.m#call` → `function.X.m`), else itself.
 */
export function ruleDetailOf(id: string): string {
  if (!id.includes('#')) return id
  const method = /^class\.([^.]+)\.method\.([^.#]+)#/.exec(id)
  if (method) return `function.${method[1]}.${method[2]}`
  const owner = ruleOwnerOf(id)
  return owner === DOMAIN_FUNCTIONS ? id.replace(/#.*$/, '') : owner
}

export function RulePage({ bundle, selected }: { bundle: StudioSchemaBundle; selected: string }) {
  return (
    <DomainCode bundle={bundle}>
      <RulePageBody bundle={bundle} selected={selected} />
    </DomainCode>
  )
}

function RulePageBody({ bundle, selected }: { bundle: StudioSchemaBundle; selected: string }) {
  const domain = bundle.ir ? originShort(bundle.ir.domain) : ''
  if (selected.startsWith('constraint.'))
    return <ConstraintPage bundle={bundle} id={selected} domain={domain} />
  if (selected.startsWith('written.')) return <WrittenPage bundle={bundle} id={selected} />
  const fold = ruleFoldOf(bundle, selected)
  if (fold) return <FoldPage bundle={bundle} fold={fold} domain={domain} />
  const site = ruleSiteOf(bundle, selected)
  if (site) return <SitePage bundle={bundle} site={site} domain={domain} />
  const row = ruleRowOf(bundle, selected)
  if (row) return <OpenCallPage bundle={bundle} row={row} />
  return (
    <Page domainId={bundle.domainId}>
      <Empty>{selected} is no rule of this Schema.</Empty>
    </Page>
  )
}

/** Slots in a list: `read`, `read or traverse`, `create, update or delete`. */
const listed = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`

/** What a site sits on, as its page names it: `Host`, `Host.restart`, `createIssue`. */
function onName(site: RuleSite): string {
  const { on } = site
  if (on.kind === 'method') return `${on.owner}.${on.name}`
  return 'name' in on ? on.name : site.title
}

function SitePage({
  bundle,
  site,
  domain,
}: {
  bundle: StudioSchemaBundle
  site: RuleSite
  domain: string
}) {
  const slots = [site.slot]
  const who = site.kind === 'who'
  const mark = markOf(site)
  const name = who ? `${onName(site)} · ${site.slot}` : site.title
  const anchor = site.on.target
  const kernel = kernelDefaultOf(site, domain, slots)
  const { reading } = site
  const named = site.policies.filter((policy) => policy.direct)
  const through = site.policies.filter((policy) => !policy.direct)
  // A call rule others read alike guards them all: the map names them in one row.
  const guards = ruleRowOf(bundle, site.id)?.names ?? []
  const inCode = useInCode(bundle, site)
  const sitsOn = (
    <>
      <Fact label={who ? 'Sits on' : 'Declared on'}>
        <Link target={site.on.target} domainId={bundle.domainId}>
          {onName(site)}
        </Link>
      </Fact>
      {guards.length > 1 && (
        <Fact label="Guards">
          <span data-rule-guards="">
            <Names names={guards} domainId={bundle.domainId} />
          </span>
        </Fact>
      )}
      {inCode?.kind === 'written' && (
        <Fact label="Code">
          <CodeButton place={codePlaceOf(inCode.span, name)} />
        </Fact>
      )}
    </>
  )
  return (
    <Page
      domainId={bundle.domainId}
      data-comment-outline-inset=""
      data-rule-page="site"
      data-rule-site={site.id}
      data-anchor-ref={anchor}
      data-anchor-excerpt={name}
      data-commentable=""
    >
      <Title
        kicker={who ? `Rule · ${listed(slots)}` : 'Constraint'}
        name={name}
        icon={who && mark ? <RuleMark mark={mark} /> : who ? <ShieldCheck /> : <ConstraintMark />}
        domainId={bundle.domainId}
        anchor={anchor}
      >
        {sitsOn}
      </Title>
      {kernel !== undefined ? (
        <KernelDefault
          site={site}
          domain={domain}
          domainId={bundle.domainId}
          sentence={kernel}
          inCode={inCode}
        />
      ) : reading.status === 'unread' ? (
        <Section label="Rule">
          {mark && <Admission mark={mark} />}
          <UnreadNote unread={reading} />
        </Section>
      ) : (
        <RuleHost rule={reading.rule} className="block space-y-8">
          <Section label="Rule" data-rule-page-reading="">
            {mark && <Admission mark={mark} />}
            <div className="text-name leading-relaxed">
              <Reading />
            </div>
            <div className="text-label">
              <Cast />
            </div>
            {site.written === 'true' && <Meta>Written true.</Meta>}
            {named.length > 0 && (
              <Meta data-rule-policies="">
                Checks <Policies keys={named.map((each) => each.key)} domainId={bundle.domainId} />
              </Meta>
            )}
            {through.length > 0 && (
              <Meta>
                Through{' '}
                <Policies keys={through.map((each) => each.key)} domainId={bundle.domainId} />
              </Meta>
            )}
          </Section>
          <Staged label="Show the walk and its Figure">
            <RuleStage title={name} tone={who ? (opOf(site.slot) ?? 'who') : 'what'} />
          </Staged>
          <Section label="Notation">
            <RuleNames rule={reading.rule} domainId={bundle.domainId} />
            <div className="overflow-x-auto rounded-md bg-muted/60 px-3 py-2 text-label">
              <Notation />
            </div>
          </Section>
          <FocusedWordCard footer="Click pins its scope · ↑ ↓ widen, narrow · Esc clears" />
        </RuleHost>
      )}
    </Page>
  )
}

/** The functions a rule guards, as chips that wrap and each select their own. */
function Names({ names, domainId }: { names: readonly SceneRuleName[]; domainId: string }) {
  return (
    <ul className="flex min-w-0 flex-wrap gap-1" data-rule-names="">
      {names.map((name) => (
        <li
          key={name.id}
          className="min-w-0 max-w-full truncate rounded border border-border/70 bg-muted/40 px-1.5 text-label leading-[20px]"
        >
          <Link target={name.id} domainId={domainId}>
            {name.label}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Whom the Kernel admits where nothing decides, one mark each: who they are, then why. */
interface Admitted {
  readonly who: 'root' | 'domain' | 'holders' | 'everyone' | 'signed-in'
  readonly glyph: LucideIcon
  readonly tone: string
  readonly label: string
  readonly detail?: string
}

const ROOT: Admitted = {
  who: 'root',
  glyph: Crown,
  tone: 'var(--color-admit-closed)',
  label: 'Root',
}

function admittedOf(
  site: RuleSite | undefined,
  domain: string,
  auth?: 'open' | 'signed-in',
): readonly Admitted[] {
  if (auth === 'open' || (site && markOf(site)?.admits === 'open'))
    return [{ who: 'everyone', glyph: Globe, tone: 'var(--color-admit-open)', label: 'Everyone' }]
  if (auth === 'signed-in')
    return [
      {
        who: 'signed-in',
        glyph: UserCheck,
        tone: 'var(--color-admit-signed-in)',
        label: 'Anyone signed in',
      },
    ]
  const admitted: Admitted[] = [
    ROOT,
    {
      who: 'domain',
      glyph: Blocks,
      tone: 'var(--color-admit-closed)',
      label: domain,
      detail: 'the Domain',
    },
  ]
  if (site && markOf(site)?.admits === 'holders')
    admitted.push({
      who: 'holders',
      glyph: KeyRound,
      tone: 'var(--muted-foreground)',
      label: `Holders of ${site.slot}`,
      detail: `on ${onName(site)}`,
    })
  return admitted
}

/** Whom it admits, as marks; the sentence that says so, under them. */
function AdmittedMarks({ admitted }: { admitted: readonly Admitted[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5" data-rule-admits="">
      {admitted.map(({ who, glyph: Glyph, tone, label, detail }) => (
        <li
          key={who}
          data-rule-admit={who}
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-body"
          style={{
            borderColor: `color-mix(in oklch, ${tone} 35%, transparent)`,
            background: `color-mix(in oklch, ${tone} 8%, transparent)`,
          }}
        >
          <Glyph aria-hidden className="size-3.5 flex-none" style={{ color: tone }} />
          <span className="truncate font-medium">{label}</span>
          {detail && <span className="truncate text-muted-foreground">{detail}</span>}
        </li>
      ))}
    </ul>
  )
}

/**
 * Where the Domain's code writes a site's rule, read from its sources in Build: the entry that
 * writes it, or the declaration that writes none. Unknown in Live, and for another Domain's Class.
 */
type InCode =
  | { readonly kind: 'written'; readonly span: SourceSpan }
  | { readonly kind: 'unwritten'; readonly declaration: SourceSpan }

function useInCode(bundle: StudioSchemaBundle, site: RuleSite): InCode | undefined {
  const readable = useCodeOpener() !== undefined
  if (!readable) return undefined
  const spans = bundle.overlay.sourceSpans
  const span = spans[site.id]
  if (span !== undefined) return { kind: 'written', span }
  const { target } = site.on
  const declaration = spans[target] ?? spans[target.replace(/^class\./, 'edge.')]
  return declaration === undefined ? undefined : { kind: 'unwritten', declaration }
}

/**
 * A rule the Schema stores none of: whom it admits, as one mark (the sentence on hover), whom
 * beside it where the mark says less, and whether the code writes a constant or nothing at all.
 * Only where nothing is written does the mark say it is the Kernel's default: a constant the code
 * writes is the rule, though it compiles to the same Schema. In Live, which reads no code, the
 * mark says whom alone. How to write a rule instead is one click away.
 */
function KernelDefault({
  site,
  domain,
  domainId,
  sentence,
  inCode,
}: {
  site: RuleSite
  domain: string
  domainId: string
  sentence: string
  inCode: InCode | undefined
}) {
  const mark = markOf(site)
  const admitted = admittedOf(site, domain)
  // `false` stays in the compiled Schema where reading is open by default: a written constant,
  // which says it in Live too.
  const constant = site.written === 'false' ? 'false' : defaultConstant(site)
  const writes =
    site.written === 'false' || inCode?.kind === 'written'
      ? constant
      : inCode?.kind === 'unwritten'
        ? null
        : undefined
  return (
    <>
      <Section label="Who is admitted" data-rule-page-kernel="">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {mark && (
              <Admission mark={mark} title={sentence}>
                {writes === null ? '· default' : undefined}
              </Admission>
            )}
            {writes === null ? (
              <span
                data-rule-written="none"
                title="Nothing is written for this rule: the Kernel’s default applies."
                className="rounded border border-dashed border-border px-1.5 text-label leading-[18px] text-muted-foreground"
              >
                not written
              </span>
            ) : writes !== undefined ? (
              <span
                data-rule-written={writes}
                title={
                  site.written === 'false'
                    ? undefined
                    : `${site.slot}: ${writes} is written, and the Schema stores no rule for it.`
                }
                className="text-label text-muted-foreground"
              >
                written{' '}
                {inCode?.kind === 'written' ? (
                  <CodeName place={codePlaceOf(inCode.span, `${onName(site)} · ${site.slot}`)}>
                    <code className="font-mono">{writes}</code>
                  </CodeName>
                ) : (
                  <code className="font-mono font-medium text-foreground">{writes}</code>
                )}
              </span>
            ) : null}
          </div>
          {admitted.length > 1 && <AdmittedMarks admitted={admitted} />}
        </div>
      </Section>
      <div data-rule-page-where="">
        <Disclosure label="How to write a rule">
          <HowToWrite site={site} domainId={domainId} inCode={inCode} />
        </Disclosure>
      </div>
    </>
  )
}

/** Where a rule is written to decide instead of the default, and what it looks like. */
function HowToWrite({
  site,
  domainId,
  inCode,
}: {
  site: RuleSite
  domainId: string
  inCode: InCode | undefined
}) {
  const callable = site.on.kind === 'method' || site.on.kind === 'function'
  // a written constant opens from the page's Code fact; an unwritten rule, at its declaration
  const declaration = inCode?.kind === 'unwritten' ? inCode.declaration : undefined
  return (
    <div className="space-y-1.5 text-body">
      <p className="text-body leading-relaxed">
        In the declaration of{' '}
        <Link target={site.on.target} domainId={domainId}>
          {onName(site)}
        </Link>
        , a Policy decides instead:
      </p>
      <pre className="overflow-x-auto rounded-md bg-muted/60 px-3 py-2 font-mono text-label">
        {callable
          ? 'policy: ({ check, self }) => …'
          : `policies: { ${site.slot}: () => SomePolicy }`}
      </pre>
      {declaration !== undefined && <CodeButton place={codePlaceOf(declaration, onName(site))} />}
    </div>
  )
}

/** A call row no rule decides: the contract opens its functions to anyone, or anyone signed in. */
function OpenCallPage({ bundle, row }: { bundle: StudioSchemaBundle; row: SceneRule }) {
  const owner = ruleOwnerOf(row.id)
  const ownerName = owner === DOMAIN_FUNCTIONS ? 'Domain functions' : classOfTarget(owner).name
  return (
    <Page domainId={bundle.domainId} data-rule-page="open" data-rule-row={row.id}>
      <Title
        kicker="Rule · call"
        name={`${ownerName} · ${plainPhrase(row.text)}`}
        icon={row.marks?.[0] ? <RuleMark mark={row.marks[0]} /> : <ShieldCheck />}
        domainId={bundle.domainId}
        anchor={owner}
      >
        {(row.names?.length ?? 0) > 0 && (
          <Fact label="Guards">
            <span data-rule-guards="">
              <Names names={row.names!} domainId={bundle.domainId} />
            </span>
          </Fact>
        )}
      </Title>
      <Section label="Who is admitted" data-rule-page-contract="">
        <div className="space-y-2.5">
          {row.marks?.[0] && <Admission mark={row.marks[0]}>by its contract</Admission>}
          <AdmittedMarks
            admitted={admittedOf(
              undefined,
              '',
              row.marks?.[0]?.admits === 'open' ? 'open' : 'signed-in',
            )}
          />
          <p className="text-body leading-relaxed text-muted-foreground">{row.title}</p>
        </div>
      </Section>
      <div data-rule-page-where="">
        <Disclosure label="How to write a rule">
          <p className="text-body leading-relaxed">
            On each function, beside its contract, a Policy decides instead:
          </p>
          <pre className="mt-1.5 overflow-x-auto rounded-md bg-muted/60 px-3 py-2 font-mono text-label">
            {"auth: 'authorized',\npolicy: ({ check, self }) => …"}
          </pre>
        </Disclosure>
      </div>
    </Page>
  )
}

/** Policies by key, as links that open them. */
function Policies({ keys, domainId }: { keys: readonly string[]; domainId: string }) {
  return (
    <>
      {keys.map((key, index) => (
        <span key={key}>
          {index > 0 && ', '}
          <Link target={`policy.${key}`} domainId={domainId}>
            {key.slice(key.indexOf(':policy.') + ':policy.'.length)}
          </Link>
        </span>
      ))}
    </>
  )
}

/** One rule as a list reads it: its sentence, what the Kernel admits instead, or why it is not read. */
function SiteSentence({ site, domain }: { site: RuleSite; domain: string }) {
  const kernel = kernelDefaultOf(site, domain)
  if (kernel !== undefined) {
    const mark = markOf(site)
    return (
      <p title={kernel} className="text-body text-muted-foreground">
        {mark ? admissionLabel(mark.admits) : kernel}
      </p>
    )
  }
  if (site.reading.status === 'unread') return <UnreadNote unread={site.reading} />
  return (
    <RuleHost rule={site.reading.rule} className="block">
      <div className="text-body leading-relaxed">
        <Reading />
      </div>
      <FocusedWordCard />
    </RuleHost>
  )
}

function FoldPage({
  bundle,
  fold,
  domain,
}: {
  bundle: StudioSchemaBundle
  fold: SceneRule
  domain: string
}) {
  const owner = ruleOwnerOf(fold.id)
  const functions = owner === DOMAIN_FUNCTIONS
  const ownerName = functions ? 'Domain functions' : classOfTarget(owner).name
  const calls = fold.tone === 'who'
  const rows = fold.rows ?? []
  return (
    <Page
      domainId={bundle.domainId}
      data-comment-outline-inset=""
      data-rule-page="fold"
      data-rule-fold={fold.id}
      data-anchor-ref={functions ? undefined : owner}
      data-anchor-excerpt={ownerName}
      data-commentable={functions ? undefined : ''}
    >
      <Title
        kicker={calls ? 'Calls' : 'Constraints'}
        name={`${ownerName} · ${fold.label}`}
        icon={calls ? <RuleMarks marks={fold.marks ?? []} /> : <ConstraintMark />}
        domainId={bundle.domainId}
        anchor={functions ? DOMAIN_FUNCTIONS : owner}
      >
        <Meta>{plainPhrase(fold.text)}</Meta>
        {!functions && (
          <Fact label="Sits on">
            <Link target={owner} domainId={bundle.domainId}>
              {ownerName}
            </Link>
          </Fact>
        )}
      </Title>
      <Section
        label={calls ? 'Calls' : 'Constraints'}
        kind={calls ? 'calls' : 'constraints'}
        count={rows.length}
      >
        <FoldRows bundle={bundle} rows={rows} domain={domain} />
      </Section>
    </Page>
  )
}

/**
 * The rules a fold holds, one after another: a call rule as the functions it guards, each
 * selecting its own, then its sentence; a constraint as its row, which opens it, then its
 * sentence. A row no rule decides says what its contract admits.
 */
export function FoldRows({
  bundle,
  rows,
  domain,
}: {
  bundle: StudioSchemaBundle
  rows: readonly SceneRule[]
  domain: string
}) {
  return (
    <div className="divide-y divide-border/60">
      {rows.map((row) => {
        const site = rowSiteOf(bundle, row)
        const names = row.names ?? []
        const mark = row.marks?.[0]
        return (
          <div
            key={row.id}
            data-rule-fold-row={row.id}
            className="min-w-0 space-y-1.5 py-2.5 first:pt-0"
          >
            {mark && (
              <Admission mark={mark} className="max-w-full" title={row.title}>
                {site ? undefined : 'by its contract'}
              </Admission>
            )}
            <div className="min-w-0 text-body leading-relaxed" data-rule-guards="">
              {names.length > 0 ? (
                <Names names={names} domainId={bundle.domainId} />
              ) : (
                <Link target={row.id} domainId={bundle.domainId}>
                  {plainPhrase(row.text)}
                </Link>
              )}
            </div>
            {site && (!mark || mark.admits === 'policy' || mark.admits === 'unread') && (
              <SiteSentence site={site} domain={domain} />
            )}
          </div>
        )
      })}
    </div>
  )
}

/** A constant the rules are written as (`written.true`): each place it is written, and whom it admits there. */
function WrittenPage({ bundle, id }: { bundle: StudioSchemaBundle; id: string }) {
  const sites = writtenSites(bundle, id)
  const constant = id.slice('written.'.length)
  return (
    <Page domainId={bundle.domainId} data-rule-page="written" data-rule-written-page={id}>
      <Title
        kicker="Rule"
        name={`written ${constant}`}
        icon={constant === 'true' ? <ToggleRight /> : <ToggleLeft />}
        domainId={bundle.domainId}
        anchor={id}
      />
      <Section label="Sits on" count={sites.length}>
        {sites.length === 0 ? (
          <Empty>No rule of this Schema is written {constant}.</Empty>
        ) : (
          <div className="divide-y divide-border/60">
            {sites.map((site) => {
              const mark = markOf(site)
              return (
                <div
                  key={site.id}
                  data-rule-written-site={site.id}
                  className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 py-2 text-body first:pt-0"
                >
                  <Link target={site.id} domainId={bundle.domainId}>
                    {onName(site)}
                    <span className="text-muted-foreground"> · {site.slot}</span>
                  </Link>
                  {mark && <Admission mark={mark} />}
                </div>
              )
            })}
          </div>
        )}
      </Section>
    </Page>
  )
}

function ConstraintPage({
  bundle,
  id,
  domain,
}: {
  bundle: StudioSchemaBundle
  id: string
  domain: string
}) {
  const sites = constraintSites(rulesOf(bundle), id)
  const label = sites[0] ? constraintFormOf(sites[0]).label : id.slice('constraint.'.length)
  return (
    <Page domainId={bundle.domainId} data-rule-page="constraint" data-rule-constraint={id}>
      <Title
        kicker="Constraint"
        name={label}
        icon={<ConstraintMark />}
        domainId={bundle.domainId}
        anchor={id}
      />
      <Section label="Sits on" count={sites.length}>
        {sites.length === 0 ? (
          <Empty>No declaration of this Schema has this form.</Empty>
        ) : (
          <div className="divide-y divide-border/60">
            {sites.map((site) => (
              <div
                key={site.id}
                data-rule-constraint-site={site.id}
                className="space-y-1.5 py-2.5 first:pt-0"
              >
                <p className="text-body">
                  <Link target={site.id} domainId={bundle.domainId}>
                    {onName(site)}
                  </Link>
                  <span className="font-mono text-label text-muted-foreground"> {site.title}</span>
                </p>
                <SiteSentence site={site} domain={domain} />
              </div>
            ))}
          </div>
        )}
      </Section>
    </Page>
  )
}
