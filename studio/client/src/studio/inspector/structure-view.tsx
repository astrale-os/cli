import { KERNEL_ORIGIN } from '@shared/contracts/project'
/**
 * The Structure lens of the Inspector: what exists. A Class's place in the Schema, its
 * Properties, then the relationships it stands in; a relationship's two ends, then its Properties. Methods, call rules
 * and Policies are other questions and never appear here.
 */
import { ChevronRight } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'

import { AnchorButton } from '@/components/anchor'
import { cn } from '@/lib/utils'

import type { Lifetime } from '../lenses/lifetimes'
import type { Constant } from '../schema/constants'

import { TONE_COLOR } from '../canvas/tones'
import { DomainIcon } from '../domain-icon'
import { StateChip } from '../state-chip'
import { StateDiagram } from '../state-diagram/state-diagram'
import { NOT_SHOWN } from '../states'
import './lineage.css'
import { ClassGlyph, ConstantGlyph, CountMark, LifetimeMark } from './marks'
import {
  ClassChip,
  ConstantChip,
  ClassName,
  Empty,
  Fold,
  Link,
  Meta,
  OpenRow,
  Phrases,
  Section,
  sentenceText,
  Sublabel,
  useAnchorReveal,
  ValueHead,
} from './parts'
import {
  type ClassLink,
  type ClassStructure,
  type DeletionLine,
  type EndLine,
  type LineageNode,
  type Predicate,
  type PropertyLine,
  type RelationshipLine,
  type RelationshipStructure,
  type Structure,
} from './structure'

/** What a Class or relationship is made of, after the title block. */
export function StructureView({
  structure,
  holds,
  constants = [],
  domainId,
}: {
  structure: Structure
  /** its constraints beyond its ends and marks, in the reader's words */
  holds: readonly string[]
  /** the Nodes of it the Domain ships with its Schema */
  constants?: readonly Constant[]
  domainId: string
}) {
  return (
    <>
      <Lineage structure={structure} domainId={domainId} />
      {structure.kind === 'relationship' && (
        <RelationshipBody structure={structure} worded={holds.length > 0} domainId={domainId} />
      )}
      <Properties structure={structure} domainId={domainId} />
      {structure.kind === 'class' && <ClassBody structure={structure} domainId={domainId} />}
      {holds.length > 0 && (
        <Section label="Constraints" kind="constraints" count={holds.length}>
          <ul data-inspector-holds="" className="space-y-2 text-body leading-relaxed">
            {holds.map((sentence) => (
              <li key={sentence}>{sentence}</li>
            ))}
          </ul>
        </Section>
      )}
      {structure.kind === 'class' && <WhenDeleted structure={structure} domainId={domainId} />}
      {constants.length > 0 && <Constants constants={constants} domainId={domainId} />}
    </>
  )
}

/**
 * The Class's constants: the Nodes of it the Domain ships with its Schema. One line at rest, its
 * count; it opens them as chips, each opening its constant.
 */
function Constants({ constants, domainId }: { constants: readonly Constant[]; domainId: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <section data-inspector-constants="">
      <h3 className="section-label">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          title="Nodes the Domain ships with its Schema"
          onClick={() => setOpen((value) => !value)}
          className="-mx-1.5 flex min-h-7 w-[calc(100%+0.75rem)] items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <ConstantGlyph className="size-3.5" />
          Constants
          <span className="font-normal tabular-nums">{constants.length}</span>
          <ChevronRight
            aria-hidden
            className={cn(
              'ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90',
            )}
          />
        </button>
      </h3>
      {open && (
        <div id={id} className="flex flex-wrap gap-1.5 pt-1.5">
          {constants.map((constant) => (
            <ConstantChip
              key={constant.id}
              id={constant.id}
              label={constant.label}
              domainId={domainId}
            />
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * What it extends and what extends it. The Classes it extends are drawn above it, each over its
 * own, joined by "is a" lines; those that extend it stand under it. The Kernel bases nearly every
 * Class carries are said apart, in one quiet line: they would crowd the drawing and tell little.
 */
function Lineage({ structure, domainId }: { structure: Structure; domainId: string }) {
  const { traits, parents, children } = structure.lineage
  if (traits.length === 0 && parents.length === 0 && children.length === 0) return null
  const drawn = parents.length > 0 || children.length > 0
  return (
    <div data-class-lineage="" className="-mt-3 space-y-2.5">
      {drawn && (
        <div className="lineage" data-lineage-graph="">
          <div className="lineage-node">
            <Above nodes={parents} domainId={domainId} />
            <span
              data-lineage-self=""
              className="inline-flex max-w-full items-center rounded-md border border-foreground/35 bg-card px-2 text-body font-semibold leading-[22px]"
            >
              <span className="truncate">{structure.name}</span>
            </span>
            {children.length > 0 && (
              <>
                <span aria-hidden className="lineage-head" />
                <span aria-hidden className="lineage-stem" />
                <div
                  data-lineage-children=""
                  className="flex max-w-full flex-wrap justify-center gap-1"
                >
                  {children.slice(0, CHILDREN_SHOWN).map((child) => (
                    <ClassChip key={child.target} link={child} domainId={domainId} />
                  ))}
                  {children.length > CHILDREN_SHOWN && (
                    <span className="self-center text-label text-muted-foreground">
                      +{children.length - CHILDREN_SHOWN} more
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {traits.length > 0 && (
        <div
          data-lineage-traits=""
          title={`Kernel bases it carries: ${traits.map((trait) => trait.name).join(', ')}`}
          className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-label text-muted-foreground"
        >
          <DomainIcon origin={KERNEL_ORIGIN} className="h-3.5 w-3.5" />
          {traits.map((trait) => (
            <span
              key={trait.target}
              data-lineage-trait={trait.name}
              className="rounded-full border border-border/80 px-1.5 leading-[17px]"
            >
              <Link
                target={trait.open ? trait.target : undefined}
                domainId={domainId}
                className="font-normal decoration-transparent hover:decoration-foreground/50"
              >
                {trait.name}
              </Link>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** How many of the Classes that extend it are drawn under it; the rest are counted. */
const CHILDREN_SHOWN = 8

/** The Classes a Class extends, side by side over it, each over its own; then the line down to it. */
function Above({ nodes, domainId }: { nodes: readonly LineageNode[]; domainId: string }) {
  if (nodes.length === 0) return null
  return (
    <>
      <div className="lineage-parents">
        {nodes.map((node) => (
          <div
            key={node.link.target}
            className="lineage-branch"
            data-lineage-parent={node.link.name}
          >
            <div className="lineage-node">
              <Above nodes={node.parents} domainId={domainId} />
              <ClassChip link={node.link} domainId={domainId} />
              <span aria-hidden className="lineage-head" />
            </div>
          </div>
        ))}
      </div>
      <span aria-hidden className="lineage-stem" />
    </>
  )
}

// ── a Class ──

function ClassBody({ structure, domainId }: { structure: ClassStructure; domainId: string }) {
  const own = structure.relationships.filter((line) => line.through === undefined)
  const inherited = structure.relationships.filter((line) => line.through !== undefined)
  const through = [
    ...new Map(inherited.map((line) => [line.through!.target, line.through!])).values(),
  ]
  const lifetimes = lifetimesAt(structure)
  return (
    <Section
      label="Relationships"
      kind="relationships"
      count={structure.relationships.length || undefined}
      data-inspector-relationships=""
    >
      {structure.relationships.length === 0 ? (
        <Empty>None.</Empty>
      ) : (
        <div className="space-y-4">
          {own.length > 0 && (
            <Fold
              items={own}
              tight
              render={(line) => (
                <Relationship
                  key={`${line.relationship.target}:${line.end}`}
                  line={line}
                  names={[structure.name]}
                  lifetime={lifetimes.get(endKey(line))}
                  domainId={domainId}
                />
              )}
            />
          )}
          {through.map((base) => {
            const lines = inherited.filter((line) => line.through!.target === base.target)
            return (
              <div key={base.target} className="space-y-2">
                <Sublabel>
                  As a <ClassName link={base} domainId={domainId} />
                </Sublabel>
                <Fold
                  items={lines}
                  limit={3}
                  tight
                  render={(line) => (
                    <Relationship
                      key={`${line.relationship.target}:${line.end}`}
                      line={line}
                      names={[structure.name, base.name]}
                      lifetime={lifetimes.get(endKey(line))}
                      domainId={domainId}
                    />
                  )}
                />
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}

/** A role that only repeats the Class's name (`host` on Host) says nothing the sentence does not. */
const repeats = (role: string, names: readonly string[]) =>
  names.some((name) => role.replace(/_/g, '').toLowerCase() === name.toLowerCase())

/** An end of a relationship, by the relationship and the end: where a relationship row and a deletion row meet. */
const endKey = (line: { relationship: ClassLink; end: 'source' | 'target' }) =>
  `${line.relationship.target}:${line.end}`

/** What deleting one of the Class's Nodes does to the link at each end it stands at. */
function lifetimesAt(structure: ClassStructure): ReadonlyMap<string, Lifetime> {
  const { deletion } = structure
  if (deletion === undefined) return new Map()
  return new Map([
    ...deletion.restricts.map((line) => [endKey(line), 'restrict' as const] as const),
    ...deletion.detaches.map((line) => [endKey(line), 'detach' as const] as const),
  ])
}

/**
 * One relationship said from an end, on one line: the relationship's glyph, what it says
 * (`is assigned to`), how many as the Schema writes it, the other end's Classes as chips. The
 * line opens what is technical about it — the relationship's name, the end's role, its
 * constraints — under it; its sentence is its name for assistive technology and on hover.
 */
function SaysRow({
  relationship,
  says,
  sentence,
  details,
  domainId,
  ...data
}: {
  relationship: ClassLink
  says: Predicate
  sentence: string
  details: ReactNode
  domainId: string
} & Record<`data-${string}`, string | undefined>) {
  return (
    <OpenRow label={sentence} details={details} detailsClassName="pl-[20px]" {...data}>
      <ClassGlyph link={relationship} className="size-3.5" />
      <span data-relationship-verb="" className="font-medium">
        {says.verb}
      </span>
      <CountMark count={says.count} />
      {says.role !== undefined && <span className="font-medium">{says.role}</span>}
      {says.others.map((other) => (
        <ClassChip key={other.target} link={other} domainId={domainId} />
      ))}
    </OpenRow>
  )
}

/** What deleting one of the Class's Nodes does to a link, in words, after its other details. */
const LIFETIME_SAID: Record<Lifetime, string> = {
  restrict: 'deleting one is refused while linked',
  detach: 'deleting one unlinks it',
}

/**
 * One relationship from the Class's end, on one line (`SaysRow`); it opens the relationship's
 * name, the end's role when it says more than the Class's name, its constraints, and what
 * deleting one of the Class's Nodes does to the link.
 */
function Relationship({
  line,
  names,
  lifetime,
  domainId,
}: {
  line: RelationshipLine
  /** the Class and the base it is reached through: a role equal to one of them is not repeated */
  names: readonly string[]
  lifetime: Lifetime | undefined
  domainId: string
}) {
  const notes = [
    ...(repeats(line.role, names) ? [] : [`as ${line.role.replaceAll('_', ' ')}`]),
    ...(line.endAccepts === undefined ? [] : [`its end accepts ${line.endAccepts} Classes`]),
    ...line.constraints,
    ...(lifetime === undefined ? [] : [LIFETIME_SAID[lifetime]]),
  ]
  return (
    <SaysRow
      data-inspector-relationship={line.relationship.target}
      data-inspector-end-at={line.end}
      relationship={line.relationship}
      says={line.says}
      sentence={sentenceText(line.sentence)}
      domainId={domainId}
      details={
        <>
          <ClassName link={line.relationship} domainId={domainId} glyph={false} />
          {notes.map((note) => (
            <span key={note}> · {note}</span>
          ))}
        </>
      }
    />
  )
}

// ── when one is deleted ──

/** Each way a deletion meets a link, in a few words and in full. */
const DELETION_GROUPS: Record<Lifetime, { label: string; title: (name: string) => string }> = {
  restrict: {
    label: 'Refused while linked',
    title: (name) =>
      `Deleting a ${name} is refused while it has one of these links, unless the same change deletes the link`,
  },
  detach: {
    label: 'Unlinks',
    title: (name) => `Deleting a ${name} removes these links with it`,
  },
}

/**
 * What deleting one of the Class's Nodes does to the links it stands in, as the Kernel's
 * lifetimes say, over the relationships of the Domain on screen: at rest, one line for the
 * links that refuse the deletion and one for those that go with it, each with its count and
 * mark; each opens its links.
 */
function WhenDeleted({ structure, domainId }: { structure: ClassStructure; domainId: string }) {
  const { deletion, name } = structure
  const count = deletion ? deletion.restricts.length + deletion.detaches.length : 0
  // a link a relationship row says is read in the same sentence here
  const sentences = new Map(
    structure.relationships.map((line) => [endKey(line), sentenceText(line.sentence)]),
  )
  return (
    <Section
      label="When deleted"
      kind="deletion"
      count={count || undefined}
      data-inspector-deletion={deletion === undefined ? 'unread' : ''}
    >
      {deletion === undefined ? (
        <StateChip state={NOT_SHOWN} />
      ) : count === 0 ? (
        <Empty>Deleting one unlinks nothing.</Empty>
      ) : (
        <div className="space-y-px">
          {deletion.restricts.length > 0 && (
            <DeletionGroup
              lifetime="restrict"
              lines={deletion.restricts}
              name={name}
              sentences={sentences}
              domainId={domainId}
            />
          )}
          {deletion.detaches.length > 0 && (
            <DeletionGroup
              lifetime="detach"
              lines={deletion.detaches}
              name={name}
              sentences={sentences}
              domainId={domainId}
            />
          )}
        </div>
      )}
    </Section>
  )
}

/** One way a deletion meets links: its mark, its words and its count; it opens the links. */
function DeletionGroup({
  lifetime,
  lines,
  name,
  sentences,
  domainId,
}: {
  lifetime: Lifetime
  lines: readonly DeletionLine[]
  name: string
  /** the sentences of the Class's relationship rows, by end */
  sentences: ReadonlyMap<string, string>
  domainId: string
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const { label, title } = DELETION_GROUPS[lifetime]
  return (
    <div data-inspector-deletion-group={lifetime}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        title={title(name)}
        onClick={() => setOpen((value) => !value)}
        className="group/deleted -mx-1.5 flex min-h-7 w-[calc(100%+0.75rem)] items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-body leading-5 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <LifetimeMark lifetime={lifetime} className="size-3.5" />
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-muted-foreground">{lines.length}</span>
        <ChevronRight
          aria-hidden
          className={cn(
            'ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
        />
      </button>
      {open && (
        <div id={id} className="space-y-px pb-1 pl-5">
          {lines.map((line) => (
            <DeletionRow
              key={`${line.relationship.target}:${line.role}`}
              line={line}
              name={name}
              sentence={sentences.get(endKey(line))}
              domainId={domainId}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** One link a deletion meets, on one line as its relationship row is (`SaysRow`); it opens how. */
function DeletionRow({
  line,
  name,
  sentence,
  domainId,
}: {
  line: DeletionLine
  name: string
  /** its relationship row's sentence, where the Class has one for this end */
  sentence: string | undefined
  domainId: string
}) {
  const notes = [
    ...(line.through ? [`as a ${line.through.name}`] : []),
    ...(repeats(line.role, line.through ? [name, line.through.name] : [name])
      ? []
      : [`at its ${line.role.replaceAll('_', ' ')} end`]),
    ...(line.any ? ['which accepts any Node'] : []),
    ...(line.always ? [`every ${name} has one`] : []),
    ...(line.declared ? ['declared'] : []),
  ]
  return (
    <SaysRow
      data-inspector-deletion-row={line.relationship.target}
      data-inspector-deletion-role={line.role}
      relationship={line.relationship}
      says={line.says}
      sentence={
        sentence ??
        [
          line.relationship.name,
          line.says.verb,
          line.says.count.words,
          ...line.says.others.map((other) => other.name),
        ].join(' ')
      }
      domainId={domainId}
      details={
        <>
          <ClassName link={line.relationship} domainId={domainId} glyph={false} />
          {notes.map((note) => (
            <span key={note}> · {note}</span>
          ))}
        </>
      }
    />
  )
}

// ── a relationship ──

const END_LABEL = { source: 'From', target: 'To' } as const

/** What a lifetime does when a Node at the end is deleted, as the Kernel defines it. */
const LIFETIME_WORDS = {
  detach: 'Deleting a Node here deletes the link with it.',
  restrict:
    'Deleting a Node here is refused while it has this link, unless the same change deletes the link.',
} as const

function RelationshipBody({
  structure,
  worded,
  domainId,
}: {
  structure: RelationshipStructure
  /** whether "Constraints" says them in the reader's words: they are said once */
  worded: boolean
  domainId: string
}) {
  return (
    <>
      <div data-inspector-says="" className="space-y-1.5 text-name leading-relaxed">
        {structure.sentences.map((sentence, index) => (
          <p key={index}>
            <Phrases phrases={sentence} domainId={domainId} />.
          </p>
        ))}
      </div>
      <Section label="Ends" kind="ends" data-inspector-ends="">
        <div className="divide-y divide-border/60">
          {structure.ends.map((end) => (
            <End
              key={end.end}
              end={end}
              label={
                structure.directed
                  ? END_LABEL[end.end]
                  : end.end === 'source'
                    ? 'One end'
                    : 'Other end'
              }
              domainId={domainId}
            />
          ))}
        </div>
        {structure.constraints.length > 0 && !worded && (
          <Meta>Declared {structure.constraints.join(' and ')}.</Meta>
        )}
      </Section>
    </>
  )
}

/**
 * An end: the Classes it accepts as chips, how many links each has; its role under them, unless
 * it only names its Class again (`issue` under Issue).
 */
function End({ end, label, domainId }: { end: EndLine; label: string; domainId: string }) {
  const named = repeats(
    end.role,
    end.accepts.map((link) => link.name),
  )
  return (
    <div data-inspector-end={end.end} className="flex gap-3 py-2.5 first:pt-0">
      <span className="w-[4.5rem] shrink-0 pt-0.5 text-label text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1">
          {end.accepts.map((link) => (
            <ClassChip key={link.target} link={link} domainId={domainId} />
          ))}
        </div>
        <Meta className="flex flex-wrap items-center gap-x-1.5">
          {!named && (
            <>
              <span className="font-medium">{end.role}</span>
              <span>·</span>
            </>
          )}
          <span>{named ? 'Each has' : 'each has'}</span>
          <CountMark count={end.count} />
          <span>{end.count.words.endsWith(' one') ? 'such link' : 'such links'}</span>
          {end.lifetime !== undefined && (
            <>
              <span>·</span>
              <span
                data-inspector-lifetime={end.lifetime.lifetime}
                className="inline-flex items-center gap-1"
                title={LIFETIME_WORDS[end.lifetime.lifetime]}
              >
                <LifetimeMark lifetime={end.lifetime.lifetime} />
                {end.lifetime.lifetime === 'restrict' ? 'restricts' : 'detaches'}
                {end.lifetime.declared ? ' (declared)' : ''}
              </span>
            </>
          )}
        </Meta>
      </div>
    </div>
  )
}

// ── Properties ──

function Properties({ structure, domainId }: { structure: Structure; domainId: string }) {
  const own = structure.properties.filter((line) => line.from === undefined)
  const inherited = structure.properties.filter((line) => line.from !== undefined)
  if (structure.properties.length === 0)
    return (
      <Section label="Properties" kind="properties">
        <Empty>None.</Empty>
      </Section>
    )
  return (
    <Section
      label="Properties"
      kind="properties"
      count={structure.properties.length}
      data-inspector-properties=""
    >
      {own.length > 0 ? (
        <Fold
          items={own}
          limit={10}
          rows
          render={(line) => (
            <Property key={line.anchor} line={line} owner={structure.name} domainId={domainId} />
          )}
        />
      ) : (
        <Empty>None of its own.</Empty>
      )}
      {/* what it inherits follows, each named by the Class it comes from */}
      {inherited.length > 0 && (
        <div
          data-inspector-inherited=""
          className="divide-y divide-border/60 border-t border-border/60"
        >
          {inherited.map((line) => (
            <Property key={line.anchor} line={line} owner={structure.name} domainId={domainId} />
          ))}
        </div>
      )}
    </Section>
  )
}

/**
 * A Property: its kind's mark, its name (required: heavier, marked), its type and other marks;
 * under it, quieter, what it says of itself and its states when it has a machine.
 */
function Property({
  line,
  owner,
  domainId,
}: {
  line: PropertyLine
  /** the Class or relationship it is a Property of */
  owner: string
  domainId: string
}) {
  const reveal = useAnchorReveal(line.anchor, line.name)
  const required = line.marks.some((mark) => mark.kind === 'required')
  return (
    <div
      {...reveal}
      data-inspector-property={line.name}
      data-required={required || undefined}
      className="group/row space-y-0.5 py-1.5 first:pt-0"
    >
      <ValueHead
        name={line.name}
        value={line}
        required={required}
        marks={line.marks}
        {...(line.description === undefined ? {} : { description: line.description })}
        {...(line.from && line.fromDomain ? { from: { link: line.from, ...line.fromDomain } } : {})}
        domainId={domainId}
      >
        <AnchorButton
          domainId={domainId}
          anchorRef={{ ref: line.anchor, kind: 'schema' }}
          excerpt={line.name}
          className="self-center"
        />
      </ValueHead>
      {line.state !== undefined && <States state={line.state} title={`${owner} · ${line.name}`} />}
    </div>
  )
}

/**
 * A machine: its states and transitions as one small diagram, opened large on demand. A machine
 * that declares no transition is its states as chips, the initial one marked.
 */
function States({ state, title }: { state: NonNullable<PropertyLine['state']>; title: string }) {
  if (state.transitions.length > 0)
    return (
      <div className="pl-6 pt-1.5" data-property-states="">
        <StateDiagram machine={state} title={title} expandable />
      </div>
    )
  return (
    <div className="flex flex-wrap gap-1 pl-6 pt-1" data-property-states="">
      {state.states.map((name) => {
        const initial = name === state.initial
        return (
          <span
            key={name}
            data-state-chip={name}
            data-initial={initial || undefined}
            title={initial ? `${name}: where every one starts` : name}
            className="inline-flex items-center gap-1 rounded-full border border-border px-2 text-label font-medium leading-[18px]"
            style={
              initial
                ? {
                    borderColor: `color-mix(in oklch, ${TONE_COLOR.transition} 45%, transparent)`,
                  }
                : undefined
            }
          >
            {initial && (
              <span
                aria-label="initial"
                role="img"
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: TONE_COLOR.transition }}
              />
            )}
            {name}
          </span>
        )
      })}
    </div>
  )
}
