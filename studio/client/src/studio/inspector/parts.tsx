import type { Bump } from '@shared/contracts/versions'

/**
 * The Inspector's page parts: a title block, quiet sections, links that open what they name,
 * lists that fold with a count, and the switches to the other questions. One type scale
 * (18 title · 13 body · 12 secondary · 12 labels), no boxes inside the page, a Schema's names
 * in the interface's face like every other word: monospace is for code and file paths only.
 */
import { ChevronRight, CircleHelp, type LucideIcon, TextSearch } from 'lucide-react'
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'

import { AnchorButton, useRevealedAnchor } from '@/components/anchor'
import { DescriptionText } from '@/components/studio-kit'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FUNCTION_KIND_WORDS } from '@/lib/callable'
import { useUI } from '@/lib/store'
import { anchorData, targetSurface } from '@/lib/targets'
import { cn } from '@/lib/utils'
import { LensChip } from '@/studio/bar/domain-tabs'
import { type LensId, lensName } from '@/studio/lenses/keys'

import type { SceneTone } from '../scene/types'
import type { DefinitionRef } from './behavior'
import type { ClassLink, Phrase, PropertyMark, ValueType } from './structure'
import type { LensSwitch } from './switches'

import { GLYPHS } from '../canvas/glyphs'
import { useCanvas } from '../canvas/store'
import { TONE_COLOR, TONE_TEXT } from '../canvas/tones'
import { DomainIcon } from '../domain-icon'
import { FileTypeWords } from '../file-value'
import { slugOfConstantId } from '../schema/constant-ids'
import { CodeName, useCodeOpener, usePlainName } from './code'
import {
  BUMP_MARKS,
  ClassGlyph,
  ConstantGlyph,
  IdentityMark,
  classColor,
  PropertyMarks,
  RequiredMark,
  type SectionKind,
  SectionGlyph,
  type SectionMark,
  ToneDots,
  ValueMark,
} from './marks'
import { leadSentence } from './words'

/**
 * Opens a selection: the Studio selects it, the canvas brings it into view. A Method named as a
 * rule names it (`class.X.method.m`) opens as the function the canvas draws (`function.X.m`).
 */
export function openTarget(target: string, domainId: string) {
  const method = /^(?:class|edge)\.([^:]+)\.method\.([^.]+)$/.exec(target)
  const id = method === null ? target : `function.${method[1]}.${method[2]}`
  const ui = useUI.getState()
  ui.openSchema()
  // a constant is drawn on Structure, in its Constants module, shown to be opened
  if (slugOfConstantId(id) !== undefined) {
    if (ui.lens !== 'structure') ui.setLens('structure')
    useCanvas.getState().setOption('structure', 'constants', true)
  }
  ui.selectClass(id, domainId)
  ui.revealOnCanvas(id)
}

/**
 * Where a page's links and lens switches open. A page read on the open Domain's canvas opens
 * what it names there (`openTarget`) and asks another question by changing the lens. A page of
 * a Domain drawn beside the open one opens what that canvas draws there, and the rest — another
 * question included — in its own Domain.
 */
export interface InspectorPlace {
  open: (target: string, domainId: string) => void
  ask: (lens: LensId) => void
}

export const InspectorPlaceContext = createContext<InspectorPlace | undefined>(undefined)

/**
 * Text that opens a selection. Without a target, or with the one the Schema already shows, it
 * is said, not linked: a page never links to itself. At another level (Data, the Project) it
 * links, since it opens the Schema there.
 */
export function Link({
  target,
  domainId,
  children,
  title,
  className,
}: {
  target?: string
  domainId: string
  children: ReactNode
  title?: string
  className?: string
}) {
  const place = useContext(InspectorPlaceContext)
  const here = useUI(
    (state) =>
      target !== undefined &&
      state.level === 'domain' &&
      state.selectedClass === target &&
      state.selectionDomainId === domainId,
  )
  if (target === undefined || here) return <span className={className}>{children}</span>
  return (
    <button
      type="button"
      title={title}
      data-inspector-link={target}
      onClick={(event) => {
        event.stopPropagation()
        if (place) place.open(target, domainId)
        else openTarget(target, domainId)
      }}
      className={cn(
        'inline rounded-sm text-left underline decoration-foreground/20 underline-offset-[3px] transition-colors hover:decoration-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        // a long name (`issue_has_comment`) wraps where it must: it never runs off its panel
        'font-medium [overflow-wrap:anywhere]',
        className,
      )}
    >
      {children}
    </button>
  )
}

/**
 * A row's comment anchor: the row is commentable under `anchor`, and when a thread on it is
 * opened from elsewhere it is outlined and scrolled into view.
 */
export function useAnchorReveal(anchor: string, excerpt: string) {
  return { ...anchorData(anchor, excerpt), ...useRevealedAnchor(anchor) }
}

/**
 * A Class as the page names it, wherever it does: its icon in its module's hue, then its name,
 * a link when it opens, its Domain after it when not this one.
 */
export function ClassName({
  link,
  domainId,
  text,
  glyph = true,
}: {
  link: ClassLink
  domainId: string
  text?: string
  /** whether its icon leads it: not where the row it names already opens with it */
  glyph?: boolean
}) {
  return (
    <>
      {/* its icon never parts from its name at a line's end */}
      <span className="whitespace-nowrap">
        {glyph && <ClassGlyph link={link} className="mr-[0.3em] inline-block align-[-0.15em]" />}
        <Link
          target={link.open ? link.target : undefined}
          domainId={domainId}
          title={link.domain === undefined ? undefined : `${link.name} (${link.domain})`}
        >
          {text ?? link.name}
        </Link>
      </span>
      {link.domain !== undefined && <span className="text-muted-foreground"> ({link.domain})</span>}
    </>
  )
}

// The glyph and hue each wears on its card and Index row: a function's by its kind, where told; a
// function whose kind nothing tells wears none.
const CALLABLE_MARKS: Record<
  'function' | 'action' | 'workflow' | 'mutation' | 'query' | 'integration',
  { glyph?: LucideIcon; tone: SceneTone; title?: string }
> = {
  function: { tone: 'fn' },
  action: { glyph: GLYPHS.action, tone: 'fn', title: FUNCTION_KIND_WORDS.action },
  workflow: { glyph: GLYPHS.workflow, tone: 'fn', title: FUNCTION_KIND_WORDS.workflow },
  mutation: { glyph: GLYPHS.mutation, tone: 'fn' },
  query: { glyph: TextSearch, tone: 'fn' },
  integration: { glyph: GLYPHS.integration, tone: 'muted' },
}

/**
 * A callable, a mutation or query, or an Integration as the page names it, wherever it does: the
 * glyph its card and Index row wear, in their hue, then its name — a Method's Class before it,
 * quieter.
 */
export function CallableName({
  target,
  name,
  glyph,
  mark,
  domainId,
  place = false,
}: {
  /** what it opens; none where it is said, not linked */
  target: string | undefined
  /** `Class.method`, a function's name, a mutation's or query's id, an Integration's name */
  name: string
  glyph: keyof typeof CALLABLE_MARKS
  /** a mark of its own in place of its kind's glyph: an Integration's Provider's */
  mark?: ReactNode
  domainId: string
  /** in a list some of whose names wear a mark: one that wears none keeps its place */
  place?: boolean
}) {
  const { glyph: Glyph, tone, title } = CALLABLE_MARKS[glyph]
  const method = glyph === 'function' || glyph === 'action' || glyph === 'workflow'
  const dot = method ? name.lastIndexOf('.') : -1
  return (
    <span className="whitespace-nowrap" data-callable-name={name}>
      {mark}
      {mark === undefined && Glyph && (
        <span
          {...(title === undefined
            ? { 'aria-hidden': true }
            : { role: 'img', 'aria-label': title, title })}
          className="mr-[0.3em] inline-block h-[1em] w-[1em] align-[-0.15em]"
          style={{ color: TONE_COLOR[tone] }}
        >
          <Glyph aria-hidden className="h-full w-full" />
        </span>
      )}
      {mark === undefined && !Glyph && place && (
        <span aria-hidden className="mr-[0.3em] inline-block w-[1em]" />
      )}
      <Link target={target} domainId={domainId}>
        {dot > 0 && <span className="text-muted-foreground">{name.slice(0, dot + 1)}</span>}
        {dot > 0 ? name.slice(dot + 1) : name}
      </Link>
    </span>
  )
}

/**
 * A mutation or a query by its plain name, its Domain left out: a click opens its code where the
 * code can be read, its own page otherwise. Its id shows on hover.
 */
export function DefinitionName({
  definition,
  domainId,
}: {
  definition: DefinitionRef
  domainId: string
}) {
  const code = useCodeOpener()
  const plain = usePlainName()(definition.id)
  if (code === undefined)
    return (
      <CallableName
        target={definition.target}
        name={plain}
        glyph={definition.kind}
        domainId={domainId}
      />
    )
  const { glyph: Glyph, tone } = CALLABLE_MARKS[definition.kind]
  return (
    <span className="whitespace-nowrap" data-definition-name={definition.id} title={definition.id}>
      {Glyph && (
        <span
          aria-hidden
          className="mr-[0.3em] inline-block h-[1em] w-[1em] align-[-0.15em]"
          style={{ color: TONE_COLOR[tone] }}
        >
          <Glyph aria-hidden className="h-full w-full" />
        </span>
      )}
      <CodeName place={{ ...definition.source, title: plain }}>{plain}</CodeName>
    </span>
  )
}

/** A Class as a chip: its icon and name on a wash of its hue, its Domain after, quieter. */
export function ClassChip({ link, domainId }: { link: ClassLink; domainId: string }) {
  const color = classColor(link)
  return (
    <span
      data-class-chip={link.target}
      className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-1.5 text-body leading-[20px]"
      style={{
        borderColor: `color-mix(in oklch, ${color} 32%, transparent)`,
        background: `color-mix(in oklch, ${color} 7%, transparent)`,
      }}
    >
      <ClassGlyph link={link} className="text-body" />
      <Link
        target={link.open ? link.target : undefined}
        domainId={domainId}
        title={link.domain === undefined ? undefined : `${link.name} (${link.domain})`}
        className="min-w-0 truncate font-medium decoration-transparent hover:decoration-foreground/50"
      >
        {link.name}
      </Link>
      {link.domain !== undefined && (
        <span className="shrink-0 text-meta text-muted-foreground">{link.domain}</span>
      )}
      {link.identity && <IdentityMark className="text-label" />}
    </span>
  )
}

/**
 * A constant as a chip, as a Class reads as one: its solid diamond and its name on a wash of the
 * core's hue. Its name opens it.
 */
export function ConstantChip({
  id,
  label,
  domainId,
}: {
  id: string
  label: string
  domainId: string
}) {
  const color = TONE_COLOR.core
  return (
    <span
      data-constant-chip={id}
      className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-1.5 text-body leading-[20px]"
      style={{
        borderColor: `color-mix(in oklch, ${color} 32%, transparent)`,
        background: `color-mix(in oklch, ${color} 7%, transparent)`,
      }}
    >
      <ConstantGlyph className="text-label" />
      <Link
        target={id}
        domainId={domainId}
        className="min-w-0 truncate font-medium decoration-transparent hover:decoration-foreground/50"
      >
        {label}
      </Link>
    </span>
  )
}

/**
 * A callable as a chip, as a Class reads as one: the glyph its card and Index row wear, then its
 * name — a Method's Class before it, quieter — on a wash of its hue, its Domain after it when not
 * this one. The whole chip opens it.
 */
export function CallableChip({
  target,
  name,
  glyph,
  domainId,
  domain,
}: {
  target: string | undefined
  name: string
  glyph: keyof typeof CALLABLE_MARKS
  domainId: string
  /** the Domain that declares it, when another one does */
  domain?: string
}) {
  const { glyph: Glyph, tone, title } = CALLABLE_MARKS[glyph]
  const color = TONE_COLOR[tone === 'muted' ? 'fn' : tone]
  const dot =
    glyph === 'function' || glyph === 'action' || glyph === 'workflow' ? name.lastIndexOf('.') : -1
  return (
    <span
      data-callable-chip={name}
      className="relative inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-1.5 text-body leading-[22px] transition-colors hover:bg-accent/60"
      style={{
        borderColor: `color-mix(in oklch, ${color} 28%, transparent)`,
        background: `color-mix(in oklch, ${color} 6%, transparent)`,
      }}
    >
      {Glyph && (
        <Glyph
          {...(title === undefined
            ? { 'aria-hidden': true }
            : { role: 'img', 'aria-label': title })}
          className="size-3.5 shrink-0"
          style={{ color: TONE_COLOR[tone] }}
        />
      )}
      <Link
        target={target}
        domainId={domainId}
        title={domain === undefined ? name : `${name} (${domain})`}
        className="min-w-0 truncate font-medium decoration-transparent after:absolute after:inset-0 after:rounded-md hover:decoration-foreground/50"
      >
        {dot > 0 && (
          <span className="font-normal text-muted-foreground">{name.slice(0, dot + 1)}</span>
        )}
        {dot > 0 ? name.slice(dot + 1) : name}
      </Link>
      {domain !== undefined && (
        <span className="shrink-0 text-meta text-muted-foreground">{domain}</span>
      )}
    </span>
  )
}

/**
 * A version bump as a chip, beside a Class's: its glyph and word in its hue, on a wash of it
 * (`BUMP_MARKS`); the platform's rule for it on hover.
 */
export function BumpChip({ bump }: { bump: Bump }) {
  const { glyph: Glyph, tone, title } = BUMP_MARKS[bump]
  const color = TONE_COLOR[tone]
  return (
    <span
      data-bump-chip={bump}
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 text-label font-medium leading-[20px]',
        TONE_TEXT[tone],
      )}
      style={{
        borderColor: `color-mix(in oklch, ${color} 32%, transparent)`,
        background: `color-mix(in oklch, ${color} 7%, transparent)`,
      }}
    >
      <Glyph aria-hidden className="h-3 w-3 shrink-0" />
      {bump}
    </span>
  )
}

/** A sentence as plain text: what a row drawn in marks says on hover. */
export const sentenceText = (phrases: readonly Phrase[]) =>
  phrases.map((phrase) => (typeof phrase === 'string' ? phrase : phrase.text)).join('')

/**
 * A value's line, for a Property and a callable's field alike: its kind's mark, its name — a
 * name weighs, a required one more, with a mark after it — what it says of itself behind a "?",
 * then its type at the far edge (the Classes of a reference as chips) and its other marks. A
 * value another Class declares is named by it first (`Named.name`), with that Class's Domain.
 */
export function ValueHead({
  name,
  value,
  required,
  marks = [],
  description,
  from,
  domainId,
  children,
}: {
  name: string
  value: ValueType
  required: boolean
  marks?: readonly PropertyMark[]
  /** what it says of itself: read on the "?" after its name */
  description?: string
  /** the Class that declares it, when it is inherited, and that Class's Domain */
  from?: { readonly link: ClassLink; readonly origin: string; readonly icon?: string }
  domainId: string
  /** after it all: its comment button */
  children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <ValueMark kind={value.kind} refs={value.refs ?? []} type={value.type} />
      <span
        className={cn(
          // The name says which value it is: its type gives way first.
          'flex max-w-[68%] shrink-0 items-center gap-1 text-body leading-5',
          required ? 'font-bold' : 'font-medium',
        )}
        title={from ? `${from.link.name}.${name}` : name}
      >
        {from && (
          <DomainIcon
            origin={from.origin}
            {...(from.icon ? { svg: from.icon } : {})}
            className="h-3.5 w-3.5"
          />
        )}
        <span className="min-w-0 truncate">
          {from && (
            <span data-value-from={from.link.name} className="font-normal text-muted-foreground">
              <Link
                target={from.link.open ? from.link.target : undefined}
                domainId={domainId}
                title={`Inherited from ${from.link.name}${from.link.domain === undefined ? '' : ` (${from.link.domain})`}`}
                className="text-[1em] decoration-transparent hover:decoration-foreground/50"
              >
                {from.link.name}
              </Link>
              .
            </span>
          )}
          {name}
        </span>
      </span>
      {required && <RequiredMark />}
      {description !== undefined && <DescriptionHint text={description} />}
      <span className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1 text-label text-muted-foreground">
        <TypeOf value={value} domainId={domainId} />
      </span>
      <PropertyMarks marks={marks} />
      {children}
    </div>
  )
}

/** What a value says of itself, behind a "?": read on hover or focus, out of the list's way. */
function DescriptionHint({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-value-description=""
          aria-label={text}
          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <CircleHelp aria-hidden className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        className="max-w-72 whitespace-pre-line px-2.5 py-1.5 text-label leading-relaxed"
      >
        {text}
      </TooltipContent>
    </Tooltip>
  )
}

/** A value with no name, as a callable's output: its kind's mark, then its type. */
export function ValueLine({ value, domainId }: { value: ValueType; domainId: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-body">
      <ValueMark kind={value.kind} refs={value.refs ?? []} type={value.type} />
      <span className="flex min-w-0 items-center gap-1">
        <TypeOf value={value} domainId={domainId} />
      </span>
    </div>
  )
}

/**
 * A type: a reference's Classes as chips (`list of` before them for a list), a file's word with
 * what it accepts on intent, else its words.
 */
function TypeOf({ value, domainId }: { value: ValueType; domainId: string }) {
  const refs = value.refs ?? []
  if (value.file !== undefined) return <FileTypeWords type={value.type} facts={value.file} />
  if (refs.length === 0)
    return (
      <span className="truncate" title={value.type}>
        {value.type}
      </span>
    )
  return (
    <>
      {/^(?:List|Stream)/.test(value.type) && (
        <span className="shrink-0">
          {value.type.startsWith('Stream') ? 'stream of' : 'list of'}
        </span>
      )}
      {refs.slice(0, 2).map((ref) => (
        <ClassChip key={ref.target} link={ref} domainId={domainId} />
      ))}
      {refs.length > 2 && <span className="shrink-0">+{refs.length - 2}</span>}
    </>
  )
}

/** A sentence whose Class names open them. */
export function Phrases({ phrases, domainId }: { phrases: readonly Phrase[]; domainId: string }) {
  return phrases.map((phrase, index) =>
    typeof phrase === 'string' ? (
      <span key={index}>{phrase}</span>
    ) : (
      <ClassName key={index} link={phrase.link} domainId={domainId} text={phrase.text} />
    ),
  )
}

/**
 * Names joined as a sentence lists them: `A, B and C`. Past `limit` the list ends with a quiet
 * `and N more` that says the rest when clicked.
 */
export function Joined({
  items,
  last = 'and',
  limit = Infinity,
}: {
  items: readonly ReactNode[]
  last?: 'and' | 'or'
  limit?: number
}) {
  const [open, setOpen] = useState(false)
  // folding a single name away saves nothing worth a click
  if (open || items.length <= limit + 1)
    return items.map((item, index) => (
      <span key={index}>
        {index > 0 && (index === items.length - 1 ? ` ${last} ` : ', ')}
        {item}
      </span>
    ))
  return (
    <>
      {items.slice(0, limit).map((item, index) => (
        <span key={index}>
          {index > 0 && ', '}
          {item}
        </span>
      ))}
      {` ${last} `}
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          setOpen(true)
        }}
        className="rounded-sm text-muted-foreground underline decoration-transparent underline-offset-[3px] transition-colors hover:text-foreground hover:decoration-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        {items.length - limit} more
      </button>
    </>
  )
}

/**
 * The page's title block: its icon, large, beside its name; under the name, small, what kind of
 * thing it is where that says more than the name does; then what it says of itself. `anchor` is
 * its comment anchor: the block is commentable, and shows its open threads.
 */
export function Title({
  kicker,
  name,
  icon,
  mark,
  description,
  domainId,
  anchor,
  file,
  brief = false,
  children,
}: {
  /** what kind of thing it is, and where it lives; none when the name and icon say it */
  kicker?: ReactNode
  name: string
  icon?: ReactNode
  /** a mark that is a tile of its own (a Provider's), drawn in the icon's place, unframed */
  mark?: ReactNode
  description?: string
  domainId: string
  anchor: string
  file?: string
  /** its description's first sentence alone, on one line, at rest: the rest on intent */
  brief?: boolean
  children?: ReactNode
}) {
  return (
    <header className="space-y-2.5 pr-8">
      <div className="flex items-center gap-2.5">
        {mark !== undefined && (
          <span data-title-icon="" className="grid shrink-0 place-items-center">
            {mark}
          </span>
        )}
        {mark === undefined && icon !== undefined && (
          <span
            data-title-icon=""
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-border/70 bg-muted/50 [&_span]:size-5 [&_svg]:size-5"
          >
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-title font-semibold leading-tight tracking-tight">
            {name}
          </h2>
          {kicker !== undefined && kicker !== '' && (
            <div data-title-kicker="" className="mt-0.5 truncate section-label">
              {kicker}
            </div>
          )}
        </div>
        <AnchorButton
          domainId={domainId}
          anchorRef={{ ref: anchor, kind: 'schema', ...(file === undefined ? {} : { file }) }}
          excerpt={name}
          className="self-start"
        />
      </div>
      {description !== undefined && (
        <Description key={`${anchor}:${description}`} text={description} brief={brief} />
      )}
      {children}
    </header>
  )
}

/**
 * Domain-authored prose, three lines until asked for more; `brief`, its first sentence on one
 * line, the rest a click away beside it.
 */
function Description({ text, brief = false }: { text: string; brief?: boolean }) {
  const id = useId()
  const element = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const lead = brief ? leadSentence(text) : text
  useEffect(() => {
    const node = element.current
    if (expanded || node === null) return
    const measure = () => setOverflowing(node.scrollHeight > node.clientHeight + 1)
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [text, expanded])
  const more = overflowing || (brief && lead !== text)
  const toggle = more && (
    <button
      type="button"
      aria-controls={id}
      aria-expanded={expanded}
      onClick={() => setExpanded((value) => !value)}
      className={cn(
        'rounded-sm text-label text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        brief ? 'shrink-0 font-medium' : 'mt-1',
      )}
    >
      {brief ? (expanded ? 'Less' : 'More') : expanded ? 'Show less' : 'Show more'}
    </button>
  )
  return (
    <div className={brief ? 'flex items-baseline gap-2' : undefined}>
      <DescriptionText
        ref={element}
        id={id}
        data-description-brief={brief ? '' : undefined}
        className={cn(
          'text-body leading-relaxed text-muted-foreground',
          brief && 'min-w-0 flex-1',
          !expanded && (brief ? 'line-clamp-1' : 'line-clamp-3'),
        )}
      >
        {expanded ? text : lead}
      </DescriptionText>
      {toggle}
    </div>
  )
}

/** One fact under the title: a quiet label, then the fact. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 text-body leading-relaxed">
      <span className="w-[4.5rem] shrink-0 pt-px text-label text-muted-foreground">{label}</span>
      {/* a fact reads in the medium weight; what is quiet in it stays regular */}
      <span className="min-w-0 flex-1 font-medium [&_.text-muted-foreground]:font-normal">
        {children}
      </span>
    </div>
  )
}

/**
 * A section of the page: what it lists as its glyph in its hue, a quiet label, its count, then
 * its content.
 */
export function Section({
  label,
  kind,
  count,
  tally,
  hint,
  children,
  ...rest
}: {
  label: string
  /**
   * what it lists, which gives it its glyph and hue: a Schema section's kind, or the mark a level
   * gives what the Schema has no section for (a Publication's standing, a verdict's outcome)
   */
  kind?: SectionKind | SectionMark
  count?: number
  /** the hues its rows wear, as dots after its count: the verbs of what it writes */
  tally?: readonly SceneTone[]
  hint?: ReactNode
  children: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  return (
    <section className="space-y-2.5" {...rest}>
      <h3 className="flex items-baseline gap-1.5 section-label">
        {kind !== undefined && <SectionGlyph kind={kind} />}
        {label}
        {count !== undefined && <span className="font-normal tabular-nums">{count}</span>}
        {tally !== undefined && <ToneDots tones={tally} />}
        {hint !== undefined && <span className="ml-auto text-meta font-normal">{hint}</span>}
      </h3>
      {children}
    </section>
  )
}

/** A sub-heading inside a section: `From Timestamped`, `Through FleetResource`. */
export function Sublabel({ children }: { children: ReactNode }) {
  return <p className="pt-1 text-label text-muted-foreground">{children}</p>
}

/** What is true when a section has nothing to list. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-body leading-relaxed text-muted-foreground">{children}</p>
}

/** A secondary line under an item. Its links are quiet: underlined only under the pointer. */
export function Meta({
  children,
  className,
  id,
  ...rest
}: { children: ReactNode; className?: string; id?: string } & Record<
  `data-${string}`,
  string | undefined
>) {
  return (
    <div
      id={id}
      className={cn(
        'text-label leading-relaxed text-muted-foreground [&_[data-inspector-link]:hover]:decoration-foreground/60 [&_[data-inspector-link]]:decoration-transparent',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  )
}

/**
 * A list that shows its first `limit` items and folds the rest behind a count. `rows` lists
 * items with hairlines between them; otherwise they stand apart by spacing alone.
 */
export function Fold<T>({
  items,
  limit = 6,
  render,
  more = (count) => `Show ${count} more`,
  rows = false,
  tight = false,
  className,
}: {
  items: readonly T[]
  limit?: number
  render: (item: T, index: number) => ReactNode
  more?: (count: number) => string
  rows?: boolean
  /** one-line rows that mark their own room: no space between them */
  tight?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  // a fold that would hide a single item hides nothing worth a click
  const shown = open || items.length <= limit + 1 ? items : items.slice(0, limit)
  const hidden = items.length - shown.length
  return (
    <div className={className}>
      <div className={rows ? 'divide-y divide-border/60' : tight ? 'space-y-px' : 'space-y-2'}>
        {shown.map(render)}
      </div>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-1.5 rounded-sm text-label text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {more(hidden)}
        </button>
      )}
    </div>
  )
}

/** A disclosure: a quiet line that opens what it counts. */
export function Disclosure({
  label,
  children,
  initiallyOpen = false,
}: {
  label: ReactNode
  children: ReactNode
  initiallyOpen?: boolean
}) {
  const [open, setOpen] = useState(initiallyOpen)
  const id = useId()
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
        className="flex items-baseline gap-1.5 rounded-sm text-left text-label text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <span
          aria-hidden
          className={cn('inline-block w-2.5 transition-transform', open && 'rotate-90')}
        >
          ›
        </span>
        {label}
      </button>
      {open && (
        <div id={id} className="mt-2 pl-4">
          {children}
        </div>
      )}
    </div>
  )
}

/**
 * One line that opens what it leaves unsaid under it: the whole line is its button, the links on
 * it stand over the button and open what they name. A chevron says it opens: under the pointer,
 * on focus, on touch, and while open.
 */
export function OpenRow({
  label,
  children,
  details,
  detailsClassName,
  ...data
}: {
  /** the line in words, for who cannot see it */
  label: string
  children: ReactNode
  details: ReactNode
  detailsClassName?: string
} & Record<`data-${string}`, string | undefined>) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div {...data} className="group/open">
      {/* the chevron keeps the right padding as its own room: a line its content fills does not
          wrap it onto a line of its own, blank at rest */}
      <div className="relative -mx-1.5 flex min-h-7 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-md py-0.5 pl-1.5 pr-6 text-body leading-5 transition-colors hover:bg-accent/50 [&_[data-class-chip]]:relative [&_[data-inspector-link]]:relative">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          aria-label={label}
          title={label}
          onClick={() => setOpen((value) => !value)}
          className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        />
        {children}
        <ChevronRight
          aria-hidden
          className={cn(
            'pointer-events-none absolute right-1.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground opacity-0 transition group-focus-within/open:opacity-100 group-hover/open:opacity-100 [@media(hover:none)]:opacity-100',
            open && 'rotate-90 opacity-100',
          )}
        />
      </div>
      {open && (
        <Meta id={id} className={cn('pb-1', detailsClassName)} data-row-details="">
          {details}
        </Meta>
      )}
    </div>
  )
}

/** The other questions, at the foot of the page; a click changes the lens and keeps the selection. */
export function LensSwitches({ switches }: { switches: readonly LensSwitch[] }) {
  const setLens = useUI((state) => state.setLens)
  const place = useContext(InspectorPlaceContext)
  if (switches.length === 0) return null
  return (
    <nav
      aria-label="Ask another question"
      data-inspector-switches=""
      className="space-y-1 border-t pt-4"
    >
      {switches.map((each) => (
        <button
          key={each.lens}
          type="button"
          data-lens-switch={each.lens}
          onClick={() => (place ? place.ask(each.lens) : setLens(each.lens))}
          className="group flex w-full items-start gap-2 rounded-sm py-0.5 text-left text-body text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <LensChip lens={each.lens} />
          <span className="min-w-0 flex-1">{each.text}</span>
          <span className="shrink-0 pt-px text-label font-medium text-foreground/70 group-hover:text-foreground">
            {lensName(each.lens).label} →
          </span>
        </button>
      ))}
    </nav>
  )
}

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex="0"]'

/**
 * The page's frame: its own scroll, the word card docked at its foot (the frame is the card's
 * containing block), and the arrow keys walking its links and buttons. Esc is left to the
 * Studio, which closes the panel, unless something inside the page claimed it first.
 *
 * The page is the Inspector surface: every target on it is found again on it, never on the
 * card or the Index row that draws the same element. `domainId` names the Domain the page
 * reads, which owns every target on it that does not name another.
 */
export function Page({
  children,
  domainId,
  ...rest
}: { children: ReactNode; domainId: string } & Record<`data-${string}`, string | undefined>) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return
    const step =
      event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowUp'
          ? -1
          : event.key === 'Home'
            ? -Infinity
            : event.key === 'End'
              ? Infinity
              : 0
    if (step === 0) return
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) => element.offsetParent !== null,
    )
    if (stops.length === 0) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const next =
      step === -Infinity
        ? 0
        : step === Infinity
          ? stops.length - 1
          : Math.min(stops.length - 1, Math.max(0, at < 0 ? 0 : at + step))
    event.preventDefault()
    stops[next]!.focus()
  }
  return (
    <div
      data-inspector=""
      {...targetSurface('inspector')}
      data-domain-id={domainId}
      className="inspector-frame flex h-full min-h-0 flex-col"
      onKeyDown={onKeyDown}
    >
      <div className="min-h-0 flex-1 overflow-y-auto" {...rest}>
        {/* the foot clears the agent dock that floats over the panel's lower corner */}
        <div className="space-y-8 px-5 pb-24 pt-5">{children}</div>
      </div>
    </div>
  )
}
