/**
 * Access's Inspector: the page of whatever the graph is turned around. Someone: whom they act
 * through, and what they reach of the Domain's Data and Calls. A Class, a Method or a function:
 * its ways in, who of those asked reaches it, and, for a Class, its Nodes as the viewer reads
 * them. A Policy: its named inputs, where it is checked and with what, whom it admits, and its
 * code. Each row lights its way on the graph while pointed at; a click turns the graph around it.
 */

import type { LiveReader } from '@shared/contracts/live'

import { Code2, EyeOff, ShieldCheck, X } from 'lucide-react'
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react'

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { highlight, type Token } from '@/lib/highlight'
import { cn } from '@/lib/utils'

import type { SceneBadge } from '../../scene/types'
import type { Member, Reach, Who, WhoAnswer } from './adapter'
import type { AccessModel, Check, Gate, Op, Plan, Site, Thing } from './model'
import type { Pivot } from './scene'

import { TONE_COLOR } from '../../canvas/tones'
import { Disclosure, Empty, Meta, Page, Section } from '../../inspector/parts'
import '../../inspector/code.css'
import { guardedBy, policyVerdict, siteKey } from './adapter'
import { policyCode } from './code'
import { ClassNodes } from './nodes'
import {
  gateName,
  lexiconOf,
  memberWho,
  reachesAny,
  sitesFor,
  verdictBadge,
  viaId,
  whoId,
} from './scene'
import { type Missing, type Verdict, verdictWords } from './verdicts'

const KIND_WORDS: Readonly<Record<Who['kind'], string>> = {
  root: 'Root',
  person: 'Person',
  group: 'Group',
  role: 'Role',
  identity: 'Identity',
}

const OP_WORDS: Readonly<Record<Op, string>> = {
  read: 'Read',
  traverse: 'Traverse',
  create: 'Create',
  update: 'Update',
  delete: 'Delete',
  call: 'Call',
}

const JOINED_WORDS = {
  extends: 'acts as',
  constrained: 'is limited by',
  excluded: 'is excluded from',
}

/** A badge as a chip: its words in its outcome's hue; what is not known, hollow; why on hover. */
export function Chip({
  badge,
  ...data
}: { badge: SceneBadge } & Record<`data-${string}`, string | undefined>) {
  const color = TONE_COLOR[badge.tone ?? 'muted']
  const style: CSSProperties = badge.outline
    ? { color, borderColor: color }
    : { color, backgroundColor: `color-mix(in oklab, ${color} 13%, transparent)` }
  const chip = (
    <span
      tabIndex={badge.title ? 0 : undefined}
      aria-description={badge.title}
      className={cn(
        'inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded px-1.5 text-label font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        badge.outline && 'border border-dashed',
        badge.title && 'cursor-help',
      )}
      style={style}
      {...data}
    >
      {badge.label}
    </span>
  )
  if (!badge.title) return chip
  return (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-80">
        {badge.title}
      </TooltipContent>
    </Tooltip>
  )
}

/** A verdict as its chip. */
export function VerdictChip({
  verdict,
  op,
  thing,
  model,
}: {
  verdict: Verdict
  op: Op
  thing: Thing | undefined
  model: AccessModel
}) {
  return (
    <Chip
      badge={verdictBadge(verdict, op, lexiconOf(thing, model))}
      data-verdict={verdict.state}
      data-op={op}
      data-basis={verdict.basis}
    />
  )
}

/** What is not known yet, as its chip: `can’t tell yet`, and why on hover. */
export function UnknownChip({
  missing,
  label = 'can’t tell yet',
}: {
  missing: Missing
  label?: string
}) {
  return (
    <Chip
      badge={{ label, tone: 'warning', outline: true, title: missing.why }}
      data-verdict="unknown"
      {...(missing.primitive ? { 'data-missing': missing.primitive } : {})}
    />
  )
}

/** A Policy's verdict for someone, as its chip. */
function MatchChip({ verdict }: { verdict: Verdict }) {
  const badge: SceneBadge =
    verdict.state === 'allowed'
      ? { label: 'matches', tone: 'success' }
      : verdict.state === 'refused'
        ? { label: 'not matched', tone: 'delete' }
        : verdict.state === 'if'
          ? { label: 'matches if', tone: 'warning', title: verdictWords(verdict, 'call') }
          : {
              label: 'can’t tell yet',
              tone: 'warning',
              outline: true,
              title: verdict.missing?.why ?? 'Not known yet',
            }
  return <Chip badge={badge} data-verdict={verdict.state} />
}

function Header({
  kind,
  name,
  sub,
  children,
}: {
  kind: string
  name: string
  sub?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="space-y-1">
      <p className="section-label">{kind}</p>
      <h2 className="text-title font-semibold [overflow-wrap:anywhere]" data-access-title="">
        {name}
      </h2>
      {sub && <p className="text-body text-muted-foreground">{sub}</p>}
      {children}
    </header>
  )
}

/** A row that turns the graph around what it names, and lights its way while pointed at. */
function Row({
  onOpen,
  onLight,
  children,
  below,
  ...data
}: {
  onOpen: () => void
  onLight: (on: boolean) => void
  children: ReactNode
  below?: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  return (
    <div
      {...data}
      onMouseEnter={() => onLight(true)}
      onMouseLeave={() => onLight(false)}
      onFocus={() => onLight(true)}
      onBlur={() => onLight(false)}
      // the whole row opens what it names; its own button, or another inside it, opens its own
      onClick={(event) => {
        if (!(event.target as Element).closest('button, a')) onOpen()
      }}
      className="group/row -mx-1.5 cursor-pointer rounded-md px-1.5 py-1 transition-colors hover:bg-accent/50"
    >
      <div className="flex min-h-6 flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 truncate rounded-sm text-left text-body font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {children}
        </button>
      </div>
      {below}
    </div>
  )
}

export interface InspectorProps {
  domainId: string
  model: AccessModel
  pivot: Pivot
  answer: WhoAnswer | undefined
  /** whom the Nodes of a Class are read as: the viewer */
  reader: LiveReader
  onPivot: (pivot: Pivot, who?: Who) => void
  /** lights the way of a scene id while a row is pointed at; none, the pivot's own */
  onLight: (id: string | undefined) => void
}

export function AccessInspector(props: InspectorProps) {
  const { domainId, pivot } = props
  return (
    <Page domainId={domainId} data-access-page={pivot.kind} data-access-pivot={pivot.id}>
      {pivot.kind === 'who' ? (
        <WhoPage {...props} />
      ) : pivot.kind === 'thing' ? (
        <ThingPage {...props} />
      ) : (
        <GatePage {...props} />
      )}
    </Page>
  )
}

function Reading() {
  return <Empty>Reading the instance…</Empty>
}

// ── Someone ────────────────────────────────────────────────────────────────────────────────

function WhoPage({ model, pivot, answer, onPivot, onLight }: InspectorProps) {
  const reach = answer?.reaches.find((each) => each.who.id === pivot.id)
  if (reach === undefined) return <Reading />
  const { who } = reach
  const data = model.things.filter((thing) => thing.kind === 'data' && thing.sites.length > 0)
  const calls = model.things.filter((thing) => thing.kind === 'call' && thing.sites.length > 0)
  return (
    <>
      <Header
        kind={KIND_WORDS[who.kind]}
        name={who.kind === 'root' ? 'You' : who.name}
        {...(who.kind === 'root'
          ? { sub: 'The instance’s root passes every gate.' }
          : who.detail
            ? { sub: who.detail }
            : {})}
      >
        {reach.refused && (
          <Meta data-access-who-refused="">
            <span className="inline-flex items-center gap-1 font-medium text-warning">
              <EyeOff className="size-3.5" aria-hidden />
              The instance can’t be viewed as them
            </span>
          </Meta>
        )}
      </Header>
      {who.kind !== 'root' && (
        <Section
          label="Through"
          count={reach.through.length}
          data-access-section="through"
          {...(reach.partly ? { hint: 'read in part' } : {})}
        >
          {reach.through.length === 0 ? (
            <Empty>No group or Role: they act as themselves.</Empty>
          ) : (
            <div className="space-y-px">
              {reach.through.map((member) => (
                <Row
                  key={member.id}
                  data-access-member={member.id}
                  onOpen={() => onPivot({ kind: 'who', id: member.id }, memberWho(member))}
                  onLight={(on) => onLight(on ? viaId(member.id) : undefined)}
                  below={<Meta>{throughWords(member, reach)}</Meta>}
                >
                  {member.name}
                </Row>
              ))}
            </div>
          )}
        </Section>
      )}
      <ThingRows
        label="Data"
        things={data}
        reach={reach}
        model={model}
        onPivot={onPivot}
        onLight={onLight}
      />
      <ThingRows
        label="Calls"
        things={calls}
        reach={reach}
        model={model}
        onPivot={onPivot}
        onLight={onLight}
      />
    </>
  )
}

function throughWords(member: Member, reach: Reach): string {
  const from =
    member.from === reach.who.id
      ? reach.who.name
      : (reach.through.find((each) => each.id === member.from)?.name ?? 'One of theirs')
  return `${from} ${JOINED_WORDS[member.joined]} ${member.name}`
}

function ThingRows({
  label,
  things,
  reach,
  model,
  onPivot,
  onLight,
}: {
  label: string
  things: readonly Thing[]
  reach: Reach
  model: AccessModel
  onPivot: InspectorProps['onPivot']
  onLight: InspectorProps['onLight']
}) {
  const said = things.filter((thing) => sitesFor(reach, thing).length > 0)
  if (said.length === 0) return null
  const reached = said.filter((thing) => reachesAny(reach, thing))
  const refused = said.filter((thing) => !reachesAny(reach, thing))
  const row = (thing: Thing) => (
    <Row
      key={thing.id}
      data-access-row={thing.id}
      onOpen={() => onPivot({ kind: 'thing', id: thing.id })}
      onLight={(on) => onLight(on ? thing.id : undefined)}
      below={
        <div className="flex flex-wrap gap-1 pt-0.5">
          {sitesFor(reach, thing).map((site) => {
            const verdict = reach.verdicts.get(siteKey(thing.id, site.op))
            return verdict ? (
              <VerdictChip
                key={site.op}
                verdict={verdict}
                op={site.op}
                thing={thing}
                model={model}
              />
            ) : null
          })}
        </div>
      }
    >
      {thing.owner ? (
        <>
          <span className="text-muted-foreground">{thing.owner}.</span>
          {thing.name}
        </>
      ) : (
        thing.name
      )}
    </Row>
  )
  return (
    <Section label={label} count={reached.length} data-access-section={label.toLowerCase()}>
      {reached.length === 0 ? (
        <Empty>None.</Empty>
      ) : (
        <div className="space-y-px">{reached.map(row)}</div>
      )}
      {refused.length > 0 && (
        <Disclosure label={`Can’t reach ${refused.length}`}>
          <div className="space-y-px">{refused.map(row)}</div>
        </Disclosure>
      )}
    </Section>
  )
}

// ── A Class, a Method, a function ─────────────────────────────────────────────────────────

function ThingPage({ domainId, model, pivot, answer, reader, onPivot, onLight }: InspectorProps) {
  const thing = model.things.find((each) => each.id === pivot.id)
  if (thing === undefined) return <Empty>Not in this Domain.</Empty>
  const kind =
    thing.kind === 'data' ? 'Class' : thing.owner ? `Method of ${thing.owner}` : 'Function'
  return (
    <>
      <Header kind={thing.static ? `${kind} · static` : kind} name={thing.name}>
        {thing.description && <Meta>{thing.description}</Meta>}
      </Header>
      <Section label="Ways in" count={thing.sites.length} data-access-section="ways">
        {thing.sites.length === 0 ? (
          <Empty>No rule written.</Empty>
        ) : (
          <div className="space-y-2">
            {thing.sites.map((site) => (
              <WayIn key={site.op} site={site} model={model} onPivot={onPivot} />
            ))}
          </div>
        )}
      </Section>
      <Section
        label="Who"
        {...(answer ? { count: answer.reaches.length } : {})}
        data-access-section="who"
      >
        {answer === undefined ? (
          <Reading />
        ) : (
          <div className="space-y-px">
            {answer.reaches.map((reach) => (
              <WhoRow key={reach.who.id} reach={reach} onPivot={onPivot} onLight={onLight}>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {thing.sites.map((site) => {
                    const verdict = reach.verdicts.get(siteKey(thing.id, site.op))
                    return verdict ? (
                      <VerdictChip
                        key={site.op}
                        verdict={verdict}
                        op={site.op}
                        thing={thing}
                        model={model}
                      />
                    ) : null
                  })}
                </div>
                <Conditions reach={reach} thing={thing} model={model} />
              </WhoRow>
            ))}
            {answer.partial && <Others missing={answer.partial} />}
          </div>
        )}
      </Section>
      {thing.kind === 'data' && thing.classKey && (
        <Section label="Nodes" data-access-section="nodes">
          <ClassNodes
            domainId={domainId}
            classKey={thing.classKey}
            name={thing.name}
            reader={reader}
          />
        </Section>
      )}
    </>
  )
}

/** Each condition a thing's verdicts for someone leave, written out. */
function Conditions({ reach, thing, model }: { reach: Reach; thing: Thing; model: AccessModel }) {
  const lexicon = lexiconOf(thing, model)
  const conditions = thing.sites.flatMap((site) => {
    const verdict = reach.verdicts.get(siteKey(thing.id, site.op))
    return verdict?.state === 'if'
      ? [{ op: site.op, words: verdictWords(verdict, site.op, lexicon) }]
      : []
  })
  if (conditions.length === 0) return null
  return (
    <Meta data-access-conditions="">
      {conditions.map(({ op, words }) => (
        <p key={op} data-access-condition={op}>
          <span className="font-medium text-foreground/80">{OP_WORDS[op]}</span> {words}
        </p>
      ))}
    </Meta>
  )
}

function WhoRow({
  reach,
  onPivot,
  onLight,
  children,
}: {
  reach: Reach
  onPivot: InspectorProps['onPivot']
  onLight: InspectorProps['onLight']
  children: ReactNode
}) {
  const { who } = reach
  return (
    <Row
      data-access-who={who.id}
      onOpen={() => onPivot({ kind: 'who', id: who.id }, who)}
      onLight={(on) => onLight(on ? whoId(who.id) : undefined)}
      below={children}
    >
      {who.kind === 'root' ? (
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-success" aria-hidden />
          You <span className="font-normal text-muted-foreground">Root</span>
        </span>
      ) : (
        <>
          {who.name}
          <span className="ml-1.5 font-normal text-muted-foreground">{KIND_WORDS[who.kind]}</span>
        </>
      )}
    </Row>
  )
}

/** Those not asked: not known, and why. */
function Others({ missing }: { missing: Missing }) {
  return (
    <div className="-mx-1.5 flex items-center gap-1.5 px-1.5 py-1" data-access-who="others">
      <span className="flex-1 text-body font-medium text-muted-foreground">Everyone else</span>
      <UnknownChip missing={missing} />
    </div>
  )
}

/** An operation's way in: its gates, joined as its rule joins them, each with what it binds. */
function WayIn({
  site,
  model,
  onPivot,
}: {
  site: Site
  model: AccessModel
  onPivot: InspectorProps['onPivot']
}) {
  return (
    <div className="space-y-1" data-access-site={site.op}>
      <p className="text-label font-medium text-muted-foreground">{OP_WORDS[site.op]}</p>
      <PlanView plan={site.plan} site={site} model={model} onPivot={onPivot} />
    </div>
  )
}

function PlanView({
  plan,
  site,
  model,
  onPivot,
}: {
  plan: Plan
  site: Site
  model: AccessModel
  onPivot: InspectorProps['onPivot']
}): ReactNode {
  if (plan.kind === 'gate') {
    const gate = model.gates.get(`gate.${plan.gate}`)
    return gate ? <GateLine gate={gate} model={model} onPivot={onPivot} /> : null
  }
  if (plan.kind === 'check') {
    const check = site.checks[plan.check]!
    return <CheckLine check={check} model={model} onPivot={onPivot} />
  }
  return (
    <div className="space-y-1">
      {plan.plans.map((each, index) => (
        <div key={index} className="flex items-start gap-1.5">
          {index > 0 && (
            <span className="w-7 shrink-0 pt-0.5 text-meta font-semibold text-muted-foreground">
              {plan.kind === 'all' ? 'and' : 'or'}
            </span>
          )}
          <div
            className={cn(
              'min-w-0 flex-1',
              index === 0 && plan.plans.length > 1 && 'pl-[2.125rem]',
            )}
          >
            <PlanView plan={each} site={site} model={model} onPivot={onPivot} />
          </div>
        </div>
      ))}
    </div>
  )
}

function GateLine({
  gate,
  model,
  onPivot,
  children,
}: {
  gate: Gate
  model: AccessModel
  onPivot: InspectorProps['onPivot']
  children?: ReactNode
}) {
  return (
    <div data-access-gate={gate.id}>
      <button
        type="button"
        onClick={() => onPivot({ kind: 'gate', id: gate.id })}
        className="rounded-sm text-left text-body font-medium underline decoration-foreground/20 underline-offset-[3px] transition-colors hover:decoration-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        {gateName(gate, model)}
      </button>
      {children}
    </div>
  )
}

function CheckLine({
  check,
  model,
  onPivot,
}: {
  check: Check
  model: AccessModel
  onPivot: InspectorProps['onPivot']
}) {
  const gate = check.gate ? model.gates.get(check.gate) : undefined
  const bindings =
    check.bindings.length > 0 ? (
      <Meta data-access-bindings="">
        {check.bindings.map(({ slot, to }) => (
          <span
            key={slot}
            className="mr-2 inline-flex items-baseline gap-1"
            data-access-binding={slot}
          >
            <span className="font-mono">{slot}</span>
            <span aria-hidden>←</span>
            <span className="text-foreground/80">{to}</span>
          </span>
        ))}
      </Meta>
    ) : null
  if (gate === undefined) return <div className="text-body">The same Node{bindings}</div>
  return (
    <GateLine gate={gate} model={model} onPivot={onPivot}>
      {bindings}
      {check.unread && (
        <span className="mt-0.5 inline-flex">
          <UnknownChip missing={{ why: check.unread }} label="can’t read this rule" />
        </span>
      )}
    </GateLine>
  )
}

// ── A Policy, or a gate the Schema settles ───────────────────────────────────────────────

function GatePage({ model, pivot, answer, onPivot, onLight }: InspectorProps) {
  const gate = model.gates.get(pivot.id)
  const [code, setCode] = useState(false)
  if (gate === undefined) return <Empty>Not in this Domain.</Empty>
  const guarded =
    gate.key !== undefined
      ? guardedBy(model, gate.key)
      : model.things.flatMap((thing) => {
          const ops = thing.sites
            .filter((site) => planHas(site.plan, gate.kind))
            .map((site) => site.op)
          return ops.length > 0 ? [{ thing, ops }] : []
        })
  return (
    <>
      <Header kind={gate.kind === 'policy' ? 'Policy' : 'Gate'} name={gateName(gate, model)}>
        {gate.kind === 'policy' && (
          <p className="font-mono text-label text-muted-foreground">{gate.name}</p>
        )}
        {gate.description && <Meta>{gate.description}</Meta>}
        {gate.definition && (
          <div className="pt-1.5">
            <button
              type="button"
              data-access-code=""
              onClick={() => setCode(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 text-label font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <Code2 aria-hidden className="size-3.5 text-muted-foreground" />
              See the code
            </button>
          </div>
        )}
      </Header>
      {code && gate.definition && (
        <PolicyCode gate={gate} model={model} onClose={() => setCode(false)} />
      )}
      {gate.slots.length > 0 && (
        <Section label="Inputs" count={gate.slots.length} data-access-section="inputs">
          <div className="space-y-1">
            {gate.slots.map((slot) => (
              <div
                key={slot.name}
                className="flex items-baseline gap-2 text-body"
                data-access-slot={slot.name}
              >
                <span className="font-mono font-medium">{slot.name}</span>
                <span className="text-muted-foreground">
                  {slot.className || 'the Node it is checked on'}
                </span>
              </div>
            ))}
          </div>
        </Section>
      )}
      <Section
        label={gate.kind === 'policy' ? 'Checked at' : 'Guards'}
        count={guarded.length}
        data-access-section="guards"
      >
        {guarded.length === 0 ? (
          <Empty>Checked nowhere in this Domain.</Empty>
        ) : (
          <div className="space-y-px">
            {guarded.map(({ thing, ops }) => (
              <Row
                key={thing.id}
                data-access-row={thing.id}
                onOpen={() => onPivot({ kind: 'thing', id: thing.id })}
                onLight={(on) => onLight(on ? thing.id : undefined)}
                below={
                  <Meta>
                    {ops.map((op) => OP_WORDS[op as Op] ?? op).join(', ')}
                    {gate.key !== undefined && <Bound thing={thing} gate={gate} />}
                  </Meta>
                }
              >
                {thing.owner ? (
                  <>
                    <span className="text-muted-foreground">{thing.owner}.</span>
                    {thing.name}
                  </>
                ) : (
                  thing.name
                )}
              </Row>
            ))}
          </div>
        )}
      </Section>
      {gate.key !== undefined && (
        <Section
          label="Who"
          {...(answer ? { count: answer.reaches.length } : {})}
          data-access-section="admits"
        >
          {answer === undefined ? (
            <Reading />
          ) : (
            <div className="space-y-px">
              {answer.reaches.map((reach) => {
                const verdict = policyVerdict(reach, model, gate.key!)
                return (
                  <WhoRow key={reach.who.id} reach={reach} onPivot={onPivot} onLight={onLight}>
                    {verdict && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        <MatchChip verdict={verdict} />
                      </div>
                    )}
                    {verdict?.state === 'if' && <Meta>{verdictWords(verdict, 'call')}</Meta>}
                  </WhoRow>
                )
              })}
              {answer.partial && <Others missing={answer.partial} />}
            </div>
          )}
        </Section>
      )}
    </>
  )
}

function planHas(plan: Plan, kind: string): boolean {
  if (plan.kind === 'gate') return plan.gate === kind
  if (plan.kind === 'check') return false
  return plan.plans.some((each) => planHas(each, kind))
}

/** What a thing's checks of a Policy bind its inputs to. */
function Bound({ thing, gate }: { thing: Thing; gate: Gate }) {
  const bindings = [
    ...new Map(
      thing.sites
        .flatMap((site) => site.checks.filter((check) => check.gate === gate.id))
        .flatMap((check) => check.bindings)
        .map((binding) => [`${binding.slot}\u0000${binding.to}`, binding]),
    ).values(),
  ]
  if (bindings.length === 0) return null
  return (
    <span className="ml-2" data-access-bindings="">
      {bindings.map(({ slot, to }) => (
        <span
          key={`${slot}${to}`}
          className="mr-2 inline-flex items-baseline gap-1"
          data-access-binding={slot}
        >
          <span className="font-mono">{slot}</span>
          <span aria-hidden>←</span>
          <span className="text-foreground/80">{to}</span>
        </span>
      ))}
    </span>
  )
}

/** A Policy's code, as the instance installed it: read-only, in the DSL's own words. */
function PolicyCode({
  gate,
  model,
  onClose,
}: {
  gate: Gate
  model: AccessModel
  onClose: () => void
}) {
  const lines = useMemo(
    () => highlight(policyCode(gate.definition!, (key) => model.names.get(key))),
    [gate.definition, model.names],
  )
  const digits = String(lines.length).length
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-access-code-dialog={gate.key}
        hideClose
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="flex max-h-[88vh] w-[min(94vw,760px)] max-w-none flex-col gap-0 overflow-hidden p-0"
      >
        <header className="flex items-center gap-2.5 border-b px-4 py-3">
          <Code2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-title [overflow-wrap:anywhere]">
              {gateName(gate, model)}
            </DialogTitle>
            <DialogDescription className="text-label text-muted-foreground">
              As the instance installed it
            </DialogDescription>
          </div>
          <DialogClose
            aria-label="Close"
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <X className="size-4" aria-hidden />
          </DialogClose>
        </header>
        <div className="code-view min-h-0 flex-1 overflow-auto py-3">
          <pre className="min-w-max font-mono text-body leading-5" data-code-lines="">
            {lines.map((tokens, index) => (
              <div key={index} data-code-line={index + 1} className="code-line flex pr-4">
                <span
                  aria-hidden
                  className="code-gutter shrink-0 select-none pl-4 pr-4 text-right"
                  style={{ width: `${digits + 4}ch` }}
                >
                  {index + 1}
                </span>
                <code className="whitespace-pre">
                  {tokens.length === 0 ? ' ' : <Tokens tokens={tokens} />}
                </code>
              </div>
            ))}
          </pre>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Tokens({ tokens }: { tokens: readonly Token[] }) {
  return tokens.map((token, at) =>
    token.kind === 'plain' ? (
      token.text
    ) : (
      <span key={at} className={`tok-${token.kind}`}>
        {token.text}
      </span>
    ),
  )
}
