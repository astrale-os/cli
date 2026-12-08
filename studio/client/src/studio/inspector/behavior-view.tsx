/**
 * The Behavior lens of the Inspector: what happens. What changes a Class and how its state
 * moves; what a function takes, changes, reaches and calls; what a mutation or query does; what
 * an Integration offers and who reaches it. Where the source reading cannot follow, the page
 * says so instead of leaving it out.
 */
import type {
  CallAuthority,
  CallSite,
  IntegrationProviderLink,
  SourceGap,
} from '@shared/contracts/schema'

import { Badge } from '@astrale-os/ui/badge'
import { domainAddressOf } from '@shared/contracts/project'
import { ArrowUpRight, TextSearch } from 'lucide-react'
import { Fragment, type ReactNode, useMemo, useState } from 'react'

import { AnchorButton } from '@/components/anchor'
import { useSchemaDomains } from '@/lib/hooks'
import { useUI } from '@/lib/store'
import { cn } from '@/lib/utils'

import type { DeletionOutcome } from '../lenses/deletion'
import type { Lifetime } from '../lenses/lifetimes'
import type {
  CallableLink,
  ChangeBy,
  ChangeVerb,
  ClassWrites,
  ChangeGroup,
  ClassBehavior,
  DefinitionBehavior,
  DefinitionRef,
  DefinitionStep,
  EffectLine,
  FieldLine,
  FunctionBehavior,
  IntegrationBehavior,
  Lifecycle,
  CallerLine,
  MethodLine,
  PreconditionLine,
  ProviderCall,
} from './behavior'
import type { ClassLink } from './structure'

import { TONE_COLOR, TONE_TEXT } from '../canvas/tones'
import { routeWords } from '../lenses/behavior'
import { ProviderMark } from '../provider-mark'
import { StateChip } from '../state-chip'
import {
  cantTell,
  ONLY_IN_USE,
  PROVIDER_CALLS_UNREAD,
  someCallsUnknown,
  UNKNOWN_ON_INSTANCE,
} from '../states'
import { authoritiesOf } from './authority'
import { arrangeWrites, saidByFields, writesByClass } from './behavior'
import { type CallRow, callRowsOf } from './calls'
import { CodeButton, useCodeOpener, usePlainName } from './code'
import {
  EffectSaid,
  type EffectRow,
  Effects,
  Meets,
  MEETS_WORDS,
  meetsKey,
  Preconditions,
  UNLINKS_WORDS,
} from './effects'
import { Needs } from './environment-view'
import {
  IntegrationCallLine,
  OPERATION_GLYPH,
  PROVIDER_GLYPH,
  RetryBadge,
} from './integration-call'
import { AuthorityMark, DeletionMark, KernelGlyph } from './marks'
import {
  CallableChip,
  CallableName,
  ClassChip,
  ClassName,
  DefinitionName,
  Disclosure,
  Empty,
  Fact,
  Fold,
  Joined,
  Meta,
  OpenRow,
  openTarget,
  Section,
  sentenceText,
  Sublabel,
  useAnchorReveal,
  ValueHead,
  ValueLine,
} from './parts'
import { TriggerName } from './trigger-view'
import { leadSentence, opening, withArticle } from './words'

const plural = (count: number, one: string, other = `${one}s`) =>
  `${count} ${count === 1 ? one : other}`

/** Callables named in a sentence, joined as a sentence lists them. */
function Callables({
  items,
  from = [],
  domainId,
}: {
  items: readonly CallableLink[]
  /** the Providers and Views among them, after the functions */
  from?: readonly CallerLine[]
  domainId: string
}) {
  return (
    <Joined
      limit={8}
      items={[
        ...items.map((each) => (
          <span key={each.key} data-callable-domain={each.foreign?.origin}>
            <CallableName
              target={each.target}
              name={each.foreign?.name ?? each.key}
              glyph={each.kind ?? 'function'}
              domainId={domainId}
            />
            {each.foreign && (
              <span className="text-muted-foreground"> of {each.foreign.domain}</span>
            )}
          </span>
        )),
        ...from.map((each) => (
          <CallableName
            key={each.target}
            target={each.target}
            name={each.name}
            glyph={each.glyph}
            domainId={domainId}
          />
        )),
      ]}
    />
  )
}

/**
 * Where another Domain's Method is read whole: in its own Domain, when the folder holds it. The
 * button opens it there, on the Behavior lens.
 */
function ReadThere({ foreign }: { foreign: NonNullable<FunctionBehavior['foreign']> }) {
  const { data: domains } = useSchemaDomains()
  const there = domains?.find(
    (domain) => domain.origin === foreign.origin && domainAddressOf(domain.id).kind === 'workspace',
  )
  return (
    <Fact label="Declared by">
      <span data-function-domain={foreign.origin}>{foreign.domain}</span>
      {there && (
        <button
          type="button"
          data-open-function-domain={there.id}
          onClick={() => {
            const ui = useUI.getState()
            ui.openDomain(there.id)
            ui.setLens('behavior')
            openTarget(`function.${foreign.name}`, there.id)
          }}
          className="mt-1 flex items-center gap-1 rounded-md border px-2 py-0.5 text-label font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          Open in {foreign.domain}
          <ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
        </button>
      )}
    </Fact>
  )
}

/**
 * Whose rights a line's calls act with, one glyph each, said on hover; nothing where the behavior
 * data places no call. Above the line's toggle, so hovering it says it.
 */
function Authorities({
  list,
  className,
}: {
  list: readonly CallAuthority[] | undefined
  className?: string
}) {
  if (list === undefined || list.length === 0) return null
  return (
    <span
      data-authorities={list.join(' ')}
      className={cn('relative inline-flex shrink-0 items-center gap-1', className)}
    >
      {list.map((as) => (
        <AuthorityMark key={as} as={as} />
      ))}
    </span>
  )
}

function Definitions({ items, domainId }: { items: readonly DefinitionRef[]; domainId: string }) {
  return (
    <Joined
      limit={8}
      items={items.map((each) => (
        <DefinitionName key={each.id} definition={each} domainId={domainId} />
      ))}
    />
  )
}

/** Callables a section lists on their own: one a line, as the Index names them. Long lists fold. */
function CallableList({
  items,
  domainId,
  limit = 8,
}: {
  items: readonly CallableLink[]
  domainId: string
  limit?: number
}) {
  const [open, setOpen] = useState(false)
  // a fold that would hide a single name hides nothing worth a click
  const shown = open || items.length <= limit + 1 ? items : items.slice(0, limit)
  const place = items.some((each) => each.kind !== undefined)
  return (
    <div className="flex flex-col items-start gap-y-0.5 text-body leading-relaxed">
      {shown.map((each) => (
        <CallableName
          key={each.key}
          target={each.target}
          name={each.key}
          glyph={each.kind ?? 'function'}
          domainId={domainId}
          place={place}
        />
      ))}
      {shown.length < items.length && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-sm text-label text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {items.length - shown.length} more
        </button>
      )}
    </div>
  )
}

/** A source location: `file:line`, quiet and selectable. */

const where = (file: string, line?: number) => `${file}${line === undefined ? '' : `:${line}`}`

// ── a Class ──

export function ClassBehaviorView({
  behavior,
  domainId,
}: {
  behavior: ClassBehavior
  domainId: string
}) {
  return (
    <>
      {behavior.scopes !== undefined && (
        <Section label="Scopes" data-inspector-scopes="">
          <p className="text-body font-medium">{behavior.scopes.join(' · ')}</p>
        </Section>
      )}
      {/* what writes it is unknown where its deployment does not say; a Publication's says nothing */}
      {behavior.noCode === 'instance' && (
        <Section
          label={behavior.relationship ? 'What makes and removes it' : 'What writes it'}
          kind="writes"
          data-inspector-changes="unknown"
        >
          <StateChip state={UNKNOWN_ON_INSTANCE} />
        </Section>
      )}
      {!behavior.noCode && (
        <Section
          label={behavior.relationship ? 'What makes and removes it' : 'What writes it'}
          kind="writes"
          tally={behavior.groups.map((group) => group.verb)}
          data-inspector-changes=""
        >
          {behavior.groups.length === 0 ? (
            <Empty>No function writes it.</Empty>
          ) : (
            <div className="space-y-5">
              {behavior.groups.map((group) => (
                <Group key={group.verb} group={group} domainId={domainId} />
              ))}
            </div>
          )}
        </Section>
      )}
      {behavior.lifecycles.map((lifecycle) => (
        <LifecycleView key={lifecycle.property} lifecycle={lifecycle} domainId={domainId} />
      ))}
      {behavior.methods.length > 0 && (
        <Section label="Methods" count={behavior.methods.length} data-inspector-methods="">
          <Fold
            items={behavior.methods}
            limit={8}
            rows
            render={(method) => (
              <Method
                key={method.fn.key}
                method={method}
                domainId={domainId}
                place={behavior.methods.some((each) => each.fn.kind !== undefined)}
              />
            )}
          />
        </Section>
      )}
      {behavior.functions.length > 0 && (
        <Section label="Functions that take it" count={behavior.functions.length}>
          <CallableList items={behavior.functions} domainId={domainId} />
        </Section>
      )}
      {behavior.readers.length > 0 ? (
        <Section label="Read without changing it" kind="reads" count={behavior.readers.length}>
          <CallableList items={behavior.readers} domainId={domainId} />
        </Section>
      ) : (
        behavior.noCode === 'instance' && (
          <Section label="Read without changing it" kind="reads" data-inspector-readers="unknown">
            <StateChip state={UNKNOWN_ON_INSTANCE} />
          </Section>
        )
      )}
      {(behavior.unreached.length > 0 || behavior.untold.length > 0) && (
        <Section label="Can’t tell" kind="untold" data-inspector-untold="">
          <div className="space-y-2 text-body leading-relaxed">
            {behavior.unreached.length > 0 && (
              <p>
                <Definitions items={behavior.unreached} domainId={domainId} />{' '}
                <span className="text-muted-foreground">
                  {behavior.unreached.length === 1 ? 'writes' : 'write'} it, but no function calls{' '}
                  {behavior.unreached.length === 1 ? 'it' : 'them'}.
                </span>
              </p>
            )}
            {behavior.untold.length > 0 && (
              <Disclosure label={`${plural(behavior.untold.length, 'mutation')} may also write it`}>
                <p className="text-body leading-relaxed">
                  <Definitions items={behavior.untold} domainId={domainId} />
                </p>
              </Disclosure>
            )}
          </div>
        </Section>
      )}
    </>
  )
}

/** One verb: the functions sure to make the change, then those that may. */
function Group({ group, domainId }: { group: ChangeGroup; domainId: string }) {
  const place = [...group.by, ...group.may].some((by) => by.fn.kind !== undefined)
  return (
    <div data-inspector-change={group.verb} className="space-y-1.5">
      <Sublabel>
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: TONE_COLOR[group.verb] }}
          />
          {group.label}
        </span>
      </Sublabel>
      {group.by.length > 0 && (
        <Fold
          items={group.by}
          limit={5}
          render={(by) => <Changer key={by.fn.key} by={by} domainId={domainId} place={place} />}
        />
      )}
      {group.may.length > 0 && (
        <Disclosure
          label={`${group.by.length > 0 ? `${group.may.length} more` : plural(group.may.length, 'function')} may: ${group.may.length === 1 ? 'its' : 'their'} mutations name it through a base or a shared end`}
        >
          <div className="space-y-2">
            {group.may.map((by) => (
              <Changer key={by.fn.key} by={by} domainId={domainId} place={place} />
            ))}
          </div>
        </Disclosure>
      )}
    </div>
  )
}

/**
 * A function that makes a change, on one line, with a mark for each way a deletion of it may be
 * stopped. The line opens what it makes it with: its mutations by name, each opening its code,
 * the relationships it writes, the ancestor it names, and what stops a deletion.
 */
function Changer({ by, domainId, place }: { by: ChangeBy; domainId: string; place: boolean }) {
  return (
    <OpenRow
      data-changer={by.fn.key}
      label={`${by.fn.key}: how it makes the change`}
      detailsClassName="space-y-0.5 pl-2"
      details={
        <>
          <p data-changer-with="">
            {'With '}
            <Definitions items={by.definitions} domainId={domainId} />
            <Authorities list={by.authority} className="ml-1.5 align-[-0.15em]" />
          </p>
          {by.relationships.length > 0 && (
            <p>
              {'Writes '}
              <Joined
                items={by.relationships.map((link) => (
                  <ClassName key={link.target} link={link} domainId={domainId} />
                ))}
              />
            </p>
          )}
          {by.through !== undefined && (
            <p>
              {'Names '}
              <ClassName link={by.through} domainId={domainId} />
            </p>
          )}
          {by.blocked?.map((meets) => (
            <Meets key={meetsKey(meets)} meets={meets} domainId={domainId} />
          ))}
        </>
      }
    >
      <CallableName
        target={by.fn.target}
        name={by.fn.key}
        glyph={by.fn.kind ?? 'function'}
        domainId={domainId}
        place={place}
      />
      {by.blocked?.map((meets) => (
        <span
          key={meetsKey(meets)}
          data-changer-meets={meets.outcome}
          title={
            meets.outcome === 'unlinked'
              ? UNLINKS_WORDS[meets.lifetime].title
              : MEETS_WORDS[meets.outcome].title
          }
          className="relative inline-flex"
        >
          <DeletionMark outcome={meets.outcome} />
        </span>
      ))}
    </OpenRow>
  )
}

/** The ways a state Property moves: each state it leaves, the steps out of it, and who makes each. */
function LifecycleView({ lifecycle, domainId }: { lifecycle: Lifecycle; domainId: string }) {
  const leaving = [
    ...new Set([...lifecycle.states, ...lifecycle.steps.map((step) => step.from)]),
  ].flatMap((state) => {
    const steps = lifecycle.steps.filter((step) => step.from === state)
    return steps.length === 0 ? [] : [{ state, steps }]
  })
  const quiet = (step: Lifecycle['steps'][number]) =>
    step.by.length === 0 && step.base.length === 0 && step.may.length === 0
  const silent = lifecycle.steps.filter(quiet).length
  return (
    <Section label="Lifecycle" kind="lifecycle" data-inspector-lifecycle={lifecycle.property}>
      <p className="text-body leading-relaxed">
        <span className="font-medium">{lifecycle.property}</span>
        {lifecycle.initial !== undefined && (
          <>
            {' starts at '}
            <span className="font-medium">{lifecycle.initial}</span>
            {' and'}
          </>
        )}{' '}
        transitions through {plural(lifecycle.states.length, 'state')}
        {lifecycle.steps.length > 0 && <> by {plural(lifecycle.steps.length, 'declared step')}</>}.
      </p>
      {lifecycle.steps.length === 0 ? (
        <Empty>The Schema declares no step between its states.</Empty>
      ) : (
        <div className="divide-y divide-border/60">
          {leaving.map(({ state, steps }) => (
            <div key={state} data-lifecycle-state={state} className="flex gap-3 py-2 first:pt-0">
              <span
                className="w-[6.5rem] shrink-0 truncate text-body font-medium leading-5"
                title={state}
              >
                {state}
              </span>
              <ul className="min-w-0 flex-1 space-y-1 text-body leading-5">
                {steps.map((step) => {
                  const none = quiet(step)
                  return (
                    <li
                      key={`${step.event}:${step.to}`}
                      data-lifecycle-step={`${step.from}:${step.event}`}
                      className={none ? 'text-muted-foreground' : undefined}
                    >
                      <span className="text-muted-foreground">→ </span>
                      <span className="font-medium">{step.to}</span>
                      <span className="text-muted-foreground"> on </span>
                      <span className="font-medium">{step.event}</span>
                      {step.by.length > 0 && (
                        <>
                          <span className="text-muted-foreground"> · </span>
                          <Callables items={step.by} domainId={domainId} />
                        </>
                      )}
                      {step.base.map(({ fn, through }) => (
                        <span key={fn.key} className="text-muted-foreground">
                          {' · perhaps '}
                          <CallableName
                            target={fn.target}
                            name={fn.key}
                            glyph={fn.kind ?? 'function'}
                            domainId={domainId}
                          />
                          {', which names '}
                          <ClassName link={through} domainId={domainId} />
                        </span>
                      ))}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
      {(lifecycle.loose.length > 0 || lifecycle.untold.length > 0 || silent > 0) && (
        <div className="space-y-1">
          {lifecycle.loose.map((loose) => (
            <Meta
              key={`${loose.reason}:${loose.by.map((each) => each.key).join()}`}
              data-lifecycle-loose=""
            >
              <Callables items={loose.by} domainId={domainId} /> may make any step on{' '}
              <Joined
                last="or"
                items={loose.events.map((event) => (
                  <span key={event} className="font-medium">
                    {event}
                  </span>
                ))}
              />
              {loose.reason === 'event'
                ? `: ${loose.by.length === 1 ? 'its mutations write' : 'their mutations write'} the event, not the state it leaves.`
                : `: ${loose.by.length === 1 ? 'its mutations write' : 'their mutations write'} the event, not the state it leaves, and name it only through a base.`}
            </Meta>
          ))}
          {lifecycle.untold.length > 0 && (
            <Meta>
              <Callables items={lifecycle.untold} domainId={domainId} /> may also transition it.
            </Meta>
          )}
          {silent > 0 && (
            <Meta>
              {silent === lifecycle.steps.length
                ? 'No function makes these steps.'
                : `No function makes the ${plural(silent, 'greyed step')}.`}
            </Meta>
          )}
        </div>
      )}
    </Section>
  )
}

function Method({
  method,
  domainId,
  place,
}: {
  method: MethodLine
  domainId: string
  place: boolean
}) {
  // an inherited contract is commented under the Class that declares it
  const anchor = `${method.from?.target ?? `class.${method.fn.key.slice(0, method.fn.key.indexOf('.'))}`}.method.${method.name}`
  const reveal = useAnchorReveal(anchor, method.fn.key)
  const marks = [
    method.static ? 'static' : undefined,
    method.abstract ? 'contract' : undefined,
  ].filter((mark) => mark !== undefined)
  return (
    <div
      {...reveal}
      data-method-row=""
      className="flex items-baseline gap-2.5 py-1.5 text-body first:pt-0"
    >
      <CallableName
        target={method.open ? method.fn.target : undefined}
        name={method.name}
        glyph={method.fn.kind ?? 'function'}
        domainId={domainId}
        place={place}
      />
      {method.from !== undefined && (
        <span className="text-label text-muted-foreground">
          from <ClassName link={method.from} domainId={domainId} />
        </span>
      )}
      <span className="ml-auto text-meta text-muted-foreground">{marks.join(' · ')}</span>
      <AnchorButton
        domainId={domainId}
        anchorRef={{ ref: anchor, kind: 'schema' }}
        excerpt={method.fn.key}
        className="self-center"
      />
    </div>
  )
}

// ── a function ──

export function FunctionFacts({
  behavior,
  domainId,
}: {
  behavior: FunctionBehavior
  domainId: string
}) {
  // without its code, what its release binds says whether it has any; nothing when none was read
  const handler = behavior.noCode
    ? behavior.abstract
      ? 'Set by each implementation'
      : behavior.bound === undefined
        ? undefined
        : behavior.bound
          ? 'Implemented'
          : 'Declared only'
    : behavior.flavor === undefined
      ? behavior.abstract
        ? 'Set by each implementation'
        : 'None yet'
      : behavior.unlinked === true
        ? 'File not found'
        : behavior.implemented === false
          ? 'Stub: still todo()'
          : undefined
  const code = useCodeOpener() !== undefined && behavior.source !== undefined
  // the title's kicker already says what it runs as: the handler's own word only when it differs,
  // or when no code button follows to fill the row
  const flavor =
    behavior.flavor !== undefined && (behavior.flavor !== behavior.runsAs || !code)
      ? opening(withArticle(behavior.flavor))
      : undefined
  return (
    <div className="-mt-3 space-y-1.5">
      {behavior.on.length > 0 && (
        <Fact
          label={
            behavior.static && behavior.on.length === 1 && behavior.key.includes('.')
              ? 'On'
              : 'Works on'
          }
        >
          <Joined
            items={behavior.on.map((link) => (
              <ClassName key={link.target} link={link} domainId={domainId} />
            ))}
          />
          {behavior.static && behavior.key.includes('.') && (
            <span className="text-muted-foreground"> · static</span>
          )}
        </Fact>
      )}
      {behavior.foreign !== undefined && <ReadThere foreign={behavior.foreign} />}
      {behavior.foreign === undefined &&
        (handler !== undefined || flavor !== undefined || code) && (
          <Fact label="Handler">
            {handler !== undefined ? (
              <span
                data-function-handler={
                  behavior.bound === undefined ? undefined : behavior.bound ? 'bound' : 'unbound'
                }
                className={
                  !behavior.noCode && behavior.flavor === undefined && !behavior.abstract
                    ? 'text-warning'
                    : behavior.bound === true
                      ? undefined
                      : 'text-muted-foreground'
                }
              >
                {handler}
              </span>
            ) : (
              flavor !== undefined && <span className="text-muted-foreground">{flavor}</span>
            )}
            {behavior.source !== undefined && (
              <CodeButton
                place={{ ...behavior.source, title: behavior.key }}
                className={handler !== undefined || flavor !== undefined ? 'ml-2' : undefined}
              />
            )}
          </Fact>
        )}
      {behavior.routes !== undefined && (
        <Fact label="HTTP">
          <span data-function-routes="" className="block space-y-0.5">
            {behavior.routes.map((route) => (
              <span
                key={route.name}
                title={route.href}
                className="block [overflow-wrap:anywhere] font-mono text-label"
              >
                {routeWords(route)}
              </span>
            ))}
          </span>
        </Fact>
      )}
      {behavior.scoped && (
        <Fact label="Scope">
          <span data-function-scope="">call</span>
        </Fact>
      )}
      {behavior.triggers.length > 0 && (
        <Fact label="Started by">
          <span data-function-triggers="" className="block space-y-0.5">
            {behavior.triggers.map((trigger) => (
              <TriggerName key={trigger.target} trigger={trigger} domainId={domainId} />
            ))}
          </span>
        </Fact>
      )}
    </div>
  )
}

export function FunctionBehaviorView({
  behavior,
  domainId,
}: {
  behavior: FunctionBehavior
  domainId: string
}) {
  return (
    <>
      <Section
        label="Input"
        kind="input"
        count={behavior.input.length || undefined}
        data-method-input=""
      >
        {behavior.input.length === 0 ? (
          <Empty>Nothing.</Empty>
        ) : (
          <Fields fields={behavior.input} domainId={domainId} />
        )}
      </Section>
      <Section
        label="Output"
        kind="output"
        count={behavior.output.fields.length || undefined}
        data-method-returns=""
      >
        {behavior.output.fields.length > 0 ? (
          <>
            {!saidByFields(behavior.output) && <Meta>{behavior.output.type}</Meta>}
            <Fields fields={behavior.output.fields} limit={5} domainId={domainId} />
          </>
        ) : behavior.output.nothing ? (
          <Empty>Nothing.</Empty>
        ) : (
          <ValueLine value={behavior.output} domainId={domainId} />
        )}
      </Section>
      {/* what it writes is unknown where its deployment does not say; a Publication's says nothing */}
      {behavior.foreign === undefined && behavior.noCode === 'instance' && (
        <Section label="Writes" kind="writes" data-inspector-function-changes="unknown">
          <StateChip state={UNKNOWN_ON_INSTANCE} />
        </Section>
      )}
      {behavior.foreign === undefined && !behavior.noCode && (
        <Section
          label="Writes"
          kind="writes"
          count={writesByClass(behavior.changes).length || undefined}
          tally={[
            ...new Set(
              behavior.changes.flatMap((step) =>
                step.effects.flatMap((effect) => (effect.verb ? [effect.verb] : [])),
              ),
            ),
          ]}
          data-inspector-function-changes=""
        >
          {behavior.changes.length === 0 ? (
            <Empty>{behavior.flavor === undefined ? 'No handler yet' : 'None'}</Empty>
          ) : (
            <Writes steps={behavior.changes} sites={behavior.sites} domainId={domainId} />
          )}
        </Section>
      )}
      {behavior.preconditions.length > 0 && (
        <PreconditionsSection
          preconditions={behavior.preconditions}
          mutations={behavior.changes.length > 1}
          domainId={domainId}
        />
      )}
      {behavior.reads.length > 0 ? (
        <Section
          label="Reads"
          kind="reads"
          count={behavior.reads.length}
          data-inspector-function-reads=""
        >
          <div className="space-y-px">
            <Fold
              items={behavior.reads}
              limit={3}
              render={(step) => (
                <Read
                  key={step.definition.id}
                  step={step}
                  sites={behavior.sites}
                  domainId={domainId}
                />
              )}
            />
          </div>
          <Gaps steps={behavior.reads} />
        </Section>
      ) : (
        behavior.foreign === undefined &&
        behavior.noCode === 'instance' && (
          <Section label="Reads" kind="reads" data-inspector-function-reads="unknown">
            <StateChip state={UNKNOWN_ON_INSTANCE} />
          </Section>
        )
      )}
      <CallsSection behavior={behavior} domainId={domainId} />
      {behavior.untold.length > 0 && <Untold gaps={behavior.untold} />}
    </>
  )
}

function CallsSection({ behavior, domainId }: { behavior: FunctionBehavior; domainId: string }) {
  const rows = useMemo(() => callRowsOf(behavior), [behavior])
  // what it calls is unknown where its deployment does not say, never nothing
  if (rows.length === 0 && behavior.foreign === undefined && behavior.noCode === 'instance')
    return (
      <Section label="Calls" kind="calls" data-inspector-calls="unknown">
        <StateChip state={UNKNOWN_ON_INSTANCE} />
      </Section>
    )
  const callers = behavior.calledBy.length + behavior.calledFrom.length
  if (rows.length === 0 && callers === 0) return null
  return (
    <Section label="Calls" kind="calls" count={rows.length || undefined} data-inspector-calls="">
      <div className="space-y-2 text-body leading-relaxed">
        {rows.length > 0 ? (
          <ul className="space-y-1">
            {rows.map((row) => (
              <li key={`${row.kind}|${row.key}`} data-call={row.kind} data-call-key={row.key}>
                <CallLine row={row} sites={behavior.sites} domainId={domainId} />
              </li>
            ))}
          </ul>
        ) : (
          behavior.foreign === undefined && <Empty>It calls nothing.</Empty>
        )}
        {callers > 0 && (
          <p data-called-by="">
            <span className="text-muted-foreground">Called by </span>
            <Callables items={behavior.calledBy} from={behavior.calledFrom} domainId={domainId} />
          </p>
        )}
      </div>
    </Section>
  )
}

/**
 * One call, as the Index marks what it names: an Integration's operation with its Provider,
 * another function with its kind's glyph and, when another Domain declares it, that Domain; a
 * Kernel operation in words, its code on hover.
 */
function CallLine({
  row,
  sites,
  domainId,
}: {
  row: CallRow
  sites: readonly CallSite[] | undefined
  domainId: string
}) {
  switch (row.kind) {
    case 'integration':
      return <IntegrationCallLine call={row.call} title={row.call.meaning} domainId={domainId} />
    case 'function':
      return (
        <p className="text-body leading-relaxed">
          <CallableName
            target={row.call.target}
            name={row.call.foreign?.name ?? row.call.key}
            glyph={row.call.kind ?? 'function'}
            domainId={domainId}
            place
          />
          {row.call.foreign !== undefined && (
            <span className="text-muted-foreground"> · {row.call.foreign.domain} Domain</span>
          )}
        </p>
      )
    case 'kernel':
      return (
        <p
          className="flex items-center gap-1.5 text-body leading-relaxed"
          title={`Kernel: ${row.key}`}
        >
          <span>
            <KernelGlyph />
            <span className="font-medium">{opening(row.words)}</span>
            <span className="text-muted-foreground"> · Kernel</span>
          </span>
          <Authorities list={authoritiesOf(sites, 'kernel', [row.key])} className="ml-auto" />
        </p>
      )
  }
}

/** Fields as rows, as a Class's Properties read: kind, name, required, type, what it says. Long lists fold. */
function Fields({
  fields,
  limit = 8,
  domainId,
}: {
  fields: readonly FieldLine[]
  limit?: number
  domainId: string
}) {
  return (
    <Fold
      items={fields}
      limit={limit}
      rows
      render={(field) => (
        <div
          key={field.name}
          data-field={field.name}
          data-required={field.required || undefined}
          className="space-y-0.5 py-1.5 first:pt-0"
        >
          <ValueHead
            name={field.name}
            value={field}
            required={field.required}
            {...(field.description === undefined ? {} : { description: field.description })}
            domainId={domainId}
          />
        </div>
      )}
    />
  )
}

/**
 * What a function's mutations write, a line per Class: its chip, then its verbs in their tones,
 * a link verb counting the relationships it writes, and the links a deletion leaves to the
 * Kernel. A line opens what it stands for: each write's own words, the links by name, and the
 * mutations that write them.
 */
function Writes({
  steps,
  sites,
  domainId,
}: {
  steps: readonly DefinitionStep[]
  sites: readonly CallSite[] | undefined
  domainId: string
}) {
  const writes = writesByClass(steps)
  return (
    <>
      {writes.length > 0 ? (
        <div className="space-y-px">
          <Fold
            items={writes}
            limit={WRITES_SHOWN}
            render={(each) => (
              <ClassWritesRow
                key={each.subject.target}
                writes={each}
                sites={sites}
                domainId={domainId}
              />
            )}
          />
        </div>
      ) : (
        steps.every((step) => step.gaps.length === 0) && <Empty>None</Empty>
      )}
      <Gaps steps={steps} />
    </>
  )
}

/** What the reading cannot tell of some steps, said once. */
function Gaps({ steps }: { steps: readonly DefinitionStep[] }) {
  const gaps = [...new Set(steps.flatMap((step) => reasons(step.gaps)))]
  return gaps.length === 0 ? null : <StateChip state={cantTell(gaps)} />
}

/** A verb's word at rest, said of the Class the line opens with. */
const VERB_WORDS: Record<ChangeVerb, string> = {
  create: 'creates',
  update: 'updates',
  delete: 'deletes',
  transition: 'transitions',
  link: 'links',
  unlink: 'unlinks',
}

/** What a deletion leaves to the Kernel, at rest: its mark, its word, how many relationships. */
const MEETS_AT_REST: Record<
  Exclude<DeletionOutcome, 'unlinked'>,
  { word: string; tone: string }
> = {
  refused: { word: 'refused while linked', tone: TONE_TEXT.delete },
  untold: { word: 'may be refused', tone: TONE_TEXT.warning },
  detached: { word: 'detaches', tone: 'text-muted-foreground' },
}

function ClassWritesRow({
  writes,
  sites,
  domainId,
}: {
  writes: ClassWrites
  sites: readonly CallSite[] | undefined
  domainId: string
}) {
  const { subject, verbs, meets } = writes
  const authority = authoritiesOf(sites, 'mutation', [
    ...new Set(writes.rows.map(({ by }) => by.id)),
  ])
  const counted = (verb: ChangeVerb, relationships: readonly ClassLink[]) =>
    verb === 'link' || verb === 'unlink' ? relationships.length : undefined
  const label = [
    subject.name,
    [
      ...verbs.map(({ verb, relationships }) =>
        [VERB_WORDS[verb], counted(verb, relationships)]
          .filter((part) => part !== undefined)
          .join(' '),
      ),
      ...meets.map((each) => `${MEETS_AT_REST[each.outcome].word} ${each.relationships.length}`),
    ].join(', '),
  ].join(': ')
  return (
    <OpenRow
      data-writes-class={subject.target}
      label={label}
      detailsClassName="space-y-0.5 pl-2"
      details={<WritesDetails writes={writes} domainId={domainId} />}
    >
      <ClassChip link={subject} domainId={domainId} />
      {[
        ...verbs.map(({ verb, relationships }) => {
          const count = counted(verb, relationships)
          return (
            <span key={verb} data-write-verb={verb} className="inline-flex items-baseline gap-1">
              <span className={cn('font-medium', TONE_TEXT[verb])}>{VERB_WORDS[verb]}</span>
              {count !== undefined && (
                <span className="tabular-nums text-muted-foreground">{count}</span>
              )}
            </span>
          )
        }),
        ...meets.map((each) => {
          const { word, tone } = MEETS_AT_REST[each.outcome]
          return (
            <span
              key={each.outcome}
              data-write-meets={each.outcome}
              className="inline-flex items-center gap-1 text-label"
            >
              <DeletionMark outcome={each.outcome} />
              <span className={tone}>{word}</span>
              <span className="tabular-nums text-muted-foreground">
                {each.relationships.length}
              </span>
            </span>
          )
        }),
      ].map((mark, index) => (
        <Fragment key={mark.key}>
          {index > 0 && (
            <span aria-hidden className="text-muted-foreground/50">
              ·
            </span>
          )}
          {mark}
        </Fragment>
      ))}
      <Authorities list={authority} className="ml-auto" />
    </OpenRow>
  )
}

/**
 * What a Class's line stands for: the writes its words alone say all of (`creates`, `updates`,
 * `deletes`) are not said again; a link's or a move's words are, each with its source on hover;
 * then a deletion's links by what becomes of them, by name; then the mutations that write it.
 */
function WritesDetails({ writes, domainId }: { writes: ClassWrites; domainId: string }) {
  // a write said alike twice (a move whose event the reading cannot tell, in two places) is said once
  const said = [
    ...new Map(
      writes.rows
        .filter(({ effect }) => effect.relationship !== undefined || effect.kind === 'transition')
        .map((row) => {
          const { words, aside } = rowOf(row.effect)
          const key = [sentenceText(words), aside, row.effect.relationship?.target].join('|')
          return [key, row] as const
        }),
    ).values(),
  ]
  const unlinked = new Map<Lifetime, ClassLink[]>()
  for (const { effect } of writes.rows)
    for (const meets of effect.deletion ?? [])
      if (meets.outcome === 'unlinked')
        unlinked.set(meets.lifetime, [
          ...(unlinked.get(meets.lifetime) ?? []),
          ...meets.relationships,
        ])
  const by = [...new Map(writes.rows.map(({ by }) => [by.id, by])).values()]
  const names = (links: readonly ClassLink[]) => (
    <Joined
      items={links.map((link) => (
        <ClassName key={link.target} link={link} domainId={domainId} glyph={false} />
      ))}
    />
  )
  return (
    <>
      {said.map(({ effect }, index) => (
        <p key={index} data-effect={effect.kind} title={where(effect.file, effect.line)}>
          <EffectSaid effect={rowOf(effect)} domainId={domainId} />
        </p>
      ))}
      {[...unlinked].map(([lifetime, links]) => (
        <p
          key={lifetime}
          data-deletion-outcome="unlinked"
          data-deletion-lifetime={lifetime}
          title={UNLINKS_WORDS[lifetime].title}
          className="flex items-baseline gap-1.5"
        >
          <DeletionMark outcome="unlinked" className="translate-y-[2px]" />
          <span>
            <span className={cn('font-medium', TONE_TEXT.unlink)}>unlinks</span> {names(links)}
            {' · '}
            {UNLINKS_WORDS[lifetime].said}
          </span>
        </p>
      ))}
      {writes.meets.map((meets) => (
        <p
          key={meets.outcome}
          data-deletion-outcome={meets.outcome}
          title={MEETS_WORDS[meets.outcome].title}
          className="flex items-baseline gap-1.5"
        >
          <DeletionMark outcome={meets.outcome} className="translate-y-[2px]" />
          <span>
            {MEETS_WORDS[meets.outcome].lead} {names(meets.relationships)}
          </span>
        </p>
      ))}
      <p data-writes-by="">
        In{' '}
        <Joined
          items={by.map((each) => (
            <DefinitionName key={each.id} definition={each} domainId={domainId} />
          ))}
        />
      </p>
    </>
  )
}

/**
 * A query a handler reaches, on one line: the Classes it reads, as chips, in the order it walks
 * to them. The line opens its walk, step by step, and the query's name.
 */
function Read({
  step,
  sites,
  domainId,
}: {
  step: DefinitionStep
  sites: readonly CallSite[] | undefined
  domainId: string
}) {
  const classes = [
    ...new Map(
      step.effects
        .flatMap((effect) =>
          effect.ends === undefined
            ? [effect.subject]
            : effect.ends.flatMap((accepted) => (accepted.length === 1 ? accepted : [])),
        )
        .map((link) => [link.target, link]),
    ).values(),
  ]
  return (
    <OpenRow
      data-reads={step.definition.id}
      label={`Reads ${classes.map((link) => link.name).join(', ')}`}
      detailsClassName="space-y-1 pl-2"
      details={
        <>
          <Effects
            effects={step.effects.map(rowOf)}
            gaps={[]}
            domainId={domainId}
            limit={WRITES_SHOWN}
            more={(count) => `${count} more`}
          />
          <p>
            In <DefinitionName definition={step.definition} domainId={domainId} />
          </p>
        </>
      }
    >
      <TextSearch aria-hidden className="size-3.5 shrink-0 text-schema-function" />
      {classes.map((link) => (
        <ClassChip key={link.target} link={link} domainId={domainId} />
      ))}
      <Authorities list={authoritiesOf(sites, 'query', [step.definition.id])} className="ml-auto" />
    </OpenRow>
  )
}

/** What mutations require before they write, read from their source and checked against nothing. */
function PreconditionsSection({
  preconditions,
  mutations = false,
  domainId,
}: {
  preconditions: readonly PreconditionLine[]
  mutations?: boolean
  domainId: string
}) {
  return (
    <Section
      label="Preconditions"
      kind="preconditions"
      count={preconditions.length}
      hint="read from source, not checked"
      data-inspector-preconditions=""
    >
      <Preconditions preconditions={preconditions} mutations={mutations} domainId={domainId} />
    </Section>
  )
}

/** The rows a mutation's writes show before a fold that counts the rest. */
const WRITES_SHOWN = 8

/** An effect line as the shared rows read it. */
const rowOf = (effect: EffectLine): EffectRow => ({
  kind: effect.kind,
  ...(effect.verb ? { verb: effect.verb } : {}),
  words: effect.words,
  // two relationships between the same ends read alike: the name tells them apart
  ...(effect.relationship ? { names: [effect.relationship] } : {}),
  ...asideOf(effect),
  where: where(effect.file, effect.line),
  ...(effect.deletion ? { deletion: effect.deletion } : {}),
})

/** A link row standing for several effects: a self relationship's two roles, or how many. */
function asideOf({ kind, selfRoles, times }: EffectLine): Pick<EffectRow, 'aside'> {
  if (selfRoles && times !== undefined)
    return { aside: `as ${selfRoles[0]} and as ${selfRoles[1]}` }
  if (selfRoles) return { aside: `as ${selfRoles[0]} or ${selfRoles[1]}` }
  return times === undefined ? {} : { aside: `${times} ${kind === 'read' ? 'reads' : 'writes'}` }
}

const reasons = (gaps: readonly SourceGap[]) => gaps.map((gap) => gap.reason)

export function Untold({ gaps }: { gaps: readonly SourceGap[] }) {
  return (
    <Section label="Can’t tell" kind="untold" count={gaps.length} data-inspector-untold="">
      <ul className="space-y-1.5">
        {gaps.map((gap, index) => (
          <li key={index} className="flex items-start gap-1.5 text-body leading-relaxed">
            <span className="min-w-0 flex-1">{gap.reason}</span>
            <CodeButton small place={{ file: gap.file, line: gap.line }} />
          </li>
        ))}
      </ul>
    </Section>
  )
}

// ── a mutation or query ──

export function DefinitionFacts({
  behavior,
  domainId,
}: {
  behavior: DefinitionBehavior
  domainId: string
}) {
  const code = useCodeOpener()
  const plain = usePlainName()
  if (behavior.name === undefined && behavior.names.length === 0 && code === undefined) return null
  return (
    <div className="-mt-3 space-y-1.5">
      {behavior.name !== undefined && (
        <Fact label="Bound as">
          <span className="font-medium">{behavior.name}</span>
        </Fact>
      )}
      {behavior.names.length > 0 && (
        <Fact label="Names">
          <Joined
            items={behavior.names.map((link) => (
              <ClassName key={link.target} link={link} domainId={domainId} />
            ))}
          />
        </Fact>
      )}
      {code !== undefined && (
        <Fact label="Code">
          <CodeButton place={{ ...behavior.source, title: plain(behavior.definition.id) }} />
        </Fact>
      )}
    </div>
  )
}

export function DefinitionBehaviorView({
  behavior,
  domainId,
}: {
  behavior: DefinitionBehavior
  domainId: string
}) {
  return (
    <>
      <Section
        label={behavior.definition.kind === 'query' ? 'What it reads' : 'What it does'}
        kind={behavior.definition.kind === 'query' ? 'reads' : 'writes'}
        count={behavior.effects.length || undefined}
        data-inspector-effects=""
      >
        <Effects
          effects={(behavior.definition.kind === 'query'
            ? behavior.effects
            : arrangeWrites(behavior.effects)
          ).map(rowOf)}
          gaps={reasons(behavior.gaps)}
          domainId={domainId}
        />
      </Section>
      {behavior.preconditions.length > 0 && (
        <PreconditionsSection preconditions={behavior.preconditions} domainId={domainId} />
      )}
      <Section label="Used by" count={behavior.usedBy.length || undefined}>
        {behavior.usedBy.length === 0 ? (
          <Empty>None</Empty>
        ) : (
          <CallableList items={behavior.usedBy} domainId={domainId} />
        )}
      </Section>
    </>
  )
}

// ── an Integration ──

/** An Integration's code, under its title on every lens, as a function's handler is. */
export function IntegrationFacts({ behavior }: { behavior: IntegrationBehavior }) {
  const code = useCodeOpener() !== undefined && behavior.source !== undefined
  if (!code || behavior.source === undefined) return null
  return (
    <div className="-mt-3 space-y-1.5" data-integration-facts="">
      <Fact label="Code">
        <CodeButton place={{ ...behavior.source, title: behavior.contract }} />
      </Fact>
    </div>
  )
}

/**
 * An Integration at a glance: its operations as rows, each with what another attempt may do and
 * the functions that call it as chips; the Provider that serves it, by name and what it is; then,
 * folded, what names it in code — its key, its id, its binding, the files that declare it and its
 * Provider: read on intent, never at first glance.
 */
export function IntegrationBehaviorView({
  behavior,
  domainId,
}: {
  behavior: IntegrationBehavior
  domainId: string
}) {
  const callers = new Set(
    behavior.operations.flatMap((operation) => operation.users.map((user) => user.key)),
  ).size
  return (
    <>
      <Section
        label="Operations"
        kind="integrations"
        count={behavior.operations.length || undefined}
        {...(callers === 0 ? {} : { hint: plural(callers, 'caller') })}
        data-integration-operations=""
      >
        {behavior.operations.length === 0 ? (
          <Empty>None found</Empty>
        ) : (
          <Fold
            items={behavior.operations}
            limit={6}
            rows
            render={(operation) => (
              <Operation key={operation.name} operation={operation} domainId={domainId} />
            )}
          />
        )}
        {!behavior.declared && behavior.operations.length > 0 && <StateChip state={ONLY_IN_USE} />}
      </Section>
      <ProviderBlock behavior={behavior} domainId={domainId} />
      {behavior.untold.length > 0 && (
        <Section label="Can’t tell" kind="untold" count={behavior.untold.length}>
          <Meta>These may use it too.</Meta>
          <CallerChips items={behavior.untold} domainId={domainId} />
        </Section>
      )}
      <IntegrationDetails behavior={behavior} />
    </>
  )
}

/** One operation: its glyph and name, what another attempt may do at the edge, its callers under. */
function Operation({
  operation,
  domainId,
}: {
  operation: IntegrationBehavior['operations'][number]
  domainId: string
}) {
  return (
    <div data-integration-operation={operation.name} className="space-y-2 py-2.5 first:pt-0">
      <div className="flex min-w-0 items-center gap-2">
        <OPERATION_GLYPH
          aria-hidden
          className="size-3.5 shrink-0"
          style={{ color: TONE_COLOR.call }}
        />
        <span className="min-w-0 truncate text-name font-semibold leading-5">{operation.name}</span>
        <span className="ml-auto flex shrink-0 items-center">
          <RetryBadge retry={operation.retry} title={operation.meaning} />
        </span>
      </div>
      <div className="pl-[22px]">
        {operation.users.length === 0 ? (
          <Meta>No function calls it</Meta>
        ) : (
          <CallerChips items={operation.users} domainId={domainId} />
        )}
      </div>
    </div>
  )
}

/** Functions as chips that wrap, each opening its own page; past `limit` the rest fold. */
function CallerChips({
  items,
  domainId,
  limit = 6,
}: {
  items: readonly CallableLink[]
  domainId: string
  limit?: number
}) {
  const [open, setOpen] = useState(false)
  // a fold that would hide a single name hides nothing worth a click
  const shown = open || items.length <= limit + 1 ? items : items.slice(0, limit)
  return (
    <div data-integration-callers="" className="flex flex-wrap items-center gap-1.5">
      {shown.map((each) => (
        <CallableChip
          key={each.key}
          target={each.target}
          name={each.foreign?.name ?? each.key}
          glyph={each.kind ?? 'function'}
          domainId={domainId}
          {...(each.foreign === undefined ? {} : { domain: each.foreign.domain })}
        />
      ))}
      {shown.length < items.length && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-md px-1.5 text-label font-medium leading-[22px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          +{items.length - shown.length} more
        </button>
      )}
    </div>
  )
}

/**
 * What serves an Integration, as a block: its Provider by name, and what it is in the first
 * sentence of its doc; each one it may run on, by its mark and name, the one deployed marked
 * active where its deployment says which; or that none is known, and why. Each one's code a click
 * away, and what its code calls under it. One Provider's mark stands on the page's title, which it
 * leads: it is not drawn twice.
 */
function ProviderBlock({
  behavior,
  domainId,
}: {
  behavior: IntegrationBehavior
  domainId: string
}) {
  const { provider } = behavior
  const [only] = provider.providers
  const several = provider.providers.length > 1
  const callsOf = (each: IntegrationProviderLink) => (
    <ProviderCalls provider={each} calls={behavior.providerCalls[each.id]} domainId={domainId} />
  )
  return (
    <Section
      label={several ? 'Providers' : 'Provider'}
      kind={{ glyph: PROVIDER_GLYPH, tone: 'muted' }}
      {...(several ? { count: provider.providers.length } : {})}
      data-integration-provider={provider.known ? provider.name : ''}
    >
      {several ? (
        <ul className="space-y-2.5" data-provider-candidates="">
          {provider.providers.map((each) => (
            <ProviderLine key={each.id} provider={each} marked>
              {callsOf(each)}
            </ProviderLine>
          ))}
        </ul>
      ) : only !== undefined ? (
        <ProviderLine provider={only}>{callsOf(only)}</ProviderLine>
      ) : (
        <div className="min-w-0">
          <p className="truncate text-name font-semibold leading-5 text-muted-foreground">
            {opening(provider.name)}
          </p>
          <p className="line-clamp-2 text-label leading-relaxed text-muted-foreground">
            {provider.title}
          </p>
        </div>
      )}
      {behavior.environment !== undefined && <Needs needs={behavior.environment} />}
    </Section>
  )
}

/**
 * What a Provider's code calls: a line per function, with the Domain that declares it when another
 * one does, and where the code calls it a click away. Where the reading cannot tell all of it, a
 * short state says so, why on hover; where its calls were not read, that they are not known.
 */
function ProviderCalls({
  provider,
  calls,
  domainId,
}: {
  provider: IntegrationProviderLink
  calls: readonly ProviderCall[] | undefined
  domainId: string
}) {
  if (calls === undefined)
    return (
      <div data-provider-calls="unread">
        <StateChip state={PROVIDER_CALLS_UNREAD} />
      </div>
    )
  const gaps = provider.gaps ?? []
  if (calls.length === 0 && gaps.length === 0) return null
  return (
    <div data-provider-calls="" className="space-y-1">
      {calls.length > 0 && (
        <ul className="space-y-1">
          {calls.map(({ call, sites }) => (
            <li
              key={call.key}
              data-provider-call={call.key}
              className="flex items-center gap-1.5 text-body leading-relaxed"
            >
              <span className="min-w-0 flex-1 truncate">
                <CallableName
                  target={call.target}
                  name={call.foreign?.name ?? call.key}
                  glyph={call.kind ?? 'function'}
                  domainId={domainId}
                  place
                />
                {call.foreign !== undefined && (
                  <span className="text-muted-foreground"> · {call.foreign.domain} Domain</span>
                )}
              </span>
              {sites.map((site) => (
                <CodeButton
                  key={`${site.file}:${site.line}:${site.column}`}
                  small
                  label={`See where ${provider.name} calls it`}
                  place={{
                    file: site.file,
                    line: site.line,
                    endLine: site.endLine,
                    title: provider.name,
                  }}
                />
              ))}
            </li>
          ))}
        </ul>
      )}
      {gaps.length > 0 && (
        <div data-provider-calls-untold="">
          <StateChip state={someCallsUnknown(reasons(gaps))} />
        </div>
      )}
    </div>
  )
}

/**
 * One Provider an Integration runs on: its name, `active` where the deployed runtime binds it, the
 * first sentence of its doc under it, its code at the edge; its mark before it where several are
 * listed.
 */
function ProviderLine({
  provider,
  marked = false,
  children,
}: {
  provider: IntegrationProviderLink
  marked?: boolean
  /** what stands under it: what its code calls */
  children?: ReactNode
}) {
  const code = useCodeOpener() !== undefined
  const Line = marked ? 'li' : 'div'
  return (
    <Line
      {...(marked ? { 'data-provider-candidate': provider.id } : {})}
      {...(marked && provider.active ? { 'data-provider-active': '' } : {})}
      className="space-y-1.5"
    >
      <div className="flex items-center gap-3">
        {marked && <ProviderMark name={provider.name} icon={provider.icon} size={24} />}
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-name font-semibold leading-5">{provider.name}</span>
            {marked && provider.active && (
              <Badge variant="success" title="The Provider its deployment runs on">
                active
              </Badge>
            )}
          </p>
          {provider.doc !== undefined && (
            <p
              title={provider.doc}
              className={cn(
                'text-label leading-relaxed text-muted-foreground',
                marked ? 'line-clamp-1' : 'line-clamp-2',
              )}
            >
              {leadSentence(provider.doc)}
            </p>
          )}
        </div>
        {code && (
          <CodeButton
            small
            label={marked ? `See ${provider.name}’s code` : 'See the Provider’s code'}
            place={{ file: provider.file, line: provider.line, title: provider.name }}
          />
        )}
      </div>
      {children}
    </Line>
  )
}

/**
 * What names an Integration in code — its key, its id, the binding it is declared as, where, and
 * each Provider's id and declaration — folded: read on intent, never at first glance.
 */
function IntegrationDetails({ behavior }: { behavior: IntegrationBehavior }) {
  const { providers } = behavior.provider
  return (
    <div data-integration-details="">
      <Disclosure label="Details">
        <div className="space-y-1.5">
          <Fact label="Key">
            <span className="font-mono text-label">{behavior.key}</span>
          </Fact>
          {behavior.id !== undefined && (
            <Fact label="Id">
              <span className="font-mono text-label">{behavior.id}</span>
            </Fact>
          )}
          {behavior.binding !== undefined && (
            <Fact label="Bound as">
              <span className="font-mono text-label">{behavior.binding}</span>
            </Fact>
          )}
          {behavior.source !== undefined && (
            <Fact label="Declared">
              <span className="[overflow-wrap:anywhere] font-mono text-label text-muted-foreground">
                {where(behavior.source.file, behavior.source.line)}
              </span>
            </Fact>
          )}
          {providers.length > 0 && (
            <Fact label={providers.length > 1 ? 'Providers' : 'Provider'}>
              {providers.map((provider) => (
                <span key={provider.id} className="block">
                  <span className="block font-mono text-label">{provider.id}</span>
                  <span className="block [overflow-wrap:anywhere] font-mono text-label text-muted-foreground">
                    {where(provider.file, provider.line)}
                  </span>
                </span>
              ))}
            </Fact>
          )}
        </div>
      </Disclosure>
    </div>
  )
}
