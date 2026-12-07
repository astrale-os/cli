/**
 * The environment a Domain's Runtime declares, drawn (`../schema/environment` says it in words):
 * the keys one user needs as a count that opens their names, and how each Environment stands,
 * as a dot a name. Never a value: Studio holds none.
 */
import type { DomainEnvironment, EnvironmentNameLink } from '@shared/contracts/schema'
import type { EnvironmentSettings } from '@shared/contracts/versions'
import type { ReactNode } from 'react'

import { Key, LockKeyhole, Variable } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import {
  type EnvironmentNeeds,
  kindWord,
  needsLabel,
  needsOf,
  needsTitle,
  needWord,
  settingsSummary,
  type StateKind,
  stateKind,
  stateWord,
} from '../schema/environment'
import { Disclosure, Empty, OpenRow, Section } from './parts'

/** The mark of the Environment section, and of every count of keys. */
export const ENVIRONMENT_GLYPH = Key

const KIND_GLYPHS: Record<string, typeof Key> = { secret: LockKeyhole, variable: Variable }

/** A name's kind as its mark: a lock for a secret, a variable's sign for a variable. */
function KindGlyph({ name }: { name: EnvironmentNameLink }) {
  const Glyph = KIND_GLYPHS[name.kind] ?? Key
  return (
    <Glyph
      role="img"
      aria-label={kindWord(name)}
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  )
}

/** What a name asks of an Environment, quiet: `required`, `optional`, or its default. */
function NeedWord({ name }: { name: EnvironmentNameLink }) {
  if (name.default === undefined)
    return <span className={cn(name.required && 'text-foreground/80')}>{needWord(name)}</span>
  return (
    <span className="flex min-w-0 items-baseline gap-1">
      default <span className="min-w-0 truncate font-mono text-foreground/80">{name.default}</span>
    </span>
  )
}

/** One declared name: its kind's mark, the name, then what is said of it, quieter. */
function NameLine({
  name,
  children,
  title,
}: {
  name: EnvironmentNameLink
  children: ReactNode
  title?: string
}) {
  return (
    <div
      data-environment-name={name.name}
      title={title ?? `${name.name} · ${kindWord(name)}, ${needWord(name)}`}
      className="flex min-w-0 items-center gap-2 py-[3px] text-body leading-5"
    >
      <KindGlyph name={name} />
      <span className="min-w-0 shrink truncate font-mono text-[0.92em] text-foreground">
        {name.name}
      </span>
      <span className="ml-auto flex min-w-0 max-w-[55%] shrink-0 justify-end text-label text-muted-foreground">
        {children}
      </span>
    </div>
  )
}

/** The declared names, each with what it asks of an Environment. */
export function KeysList({ names }: { names: readonly EnvironmentNameLink[] }) {
  return (
    <div data-environment-names="">
      {names.map((name) => (
        <NameLine key={name.name} name={name}>
          <NeedWord name={name} />
        </NameLine>
      ))}
    </div>
  )
}

/** A quiet word that is not a count: `not declared` dashed, `unknown`; why on hover or focus. */
function QuietNeeds({ label, title, dashed }: { label: string; title: string; dashed: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          aria-label={`${label}. ${title}`}
          data-environment-needs={label}
          className={cn(
            'inline-flex w-fit cursor-help items-center gap-1.5 rounded-full border px-2 py-px text-label text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            dashed ? 'border-dashed border-muted-foreground/45' : 'border-border',
          )}
        >
          <ENVIRONMENT_GLYPH aria-hidden className="size-3 shrink-0" />
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-72 px-2.5 py-1.5 text-label leading-relaxed">
        {title}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * What one user needs of each Environment: its keys as a count that opens their names; `not
 * declared` or `unknown` where they are not known; nothing where it needs none.
 */
export function Needs({ needs }: { needs: EnvironmentNeeds }) {
  const label = needsLabel(needs)
  if (label === undefined) return null
  if (needs.status !== 'declared')
    return (
      <QuietNeeds label={label} title={needsTitle(needs)} dashed={needs.status === 'undeclared'} />
    )
  return (
    <div data-environment-needs={label}>
      <Disclosure
        label={
          <span className="inline-flex items-center gap-1.5">
            <ENVIRONMENT_GLYPH aria-hidden className="size-3 shrink-0" />
            {label}
          </span>
        }
      >
        <KeysList names={needs.names} />
      </Disclosure>
    </div>
  )
}

const DOT: Record<StateKind, string> = {
  set: 'bg-success',
  refused: 'bg-destructive',
  open: 'border border-muted-foreground/60',
}

const WORD: Record<StateKind, string> = {
  set: 'text-success',
  refused: 'text-destructive',
  open: 'text-muted-foreground',
}

const SUMMARY: Record<'success' | 'destructive' | 'muted', string> = {
  success: 'text-success',
  destructive: 'font-medium text-destructive',
  muted: 'text-muted-foreground',
}

/** One Environment: its name, a dot for each name it sets or leaves, what a deploy would say. */
function EnvironmentRow({
  environment,
  names,
  settings,
}: {
  environment: string
  names: readonly EnvironmentNameLink[]
  settings: EnvironmentSettings | undefined
}) {
  const summary = settings
    ? settingsSummary(settings)
    : { label: 'unknown', tone: 'muted' as const, title: 'Studio has not read it.' }
  const read = settings?.status === 'read' ? settings.names : undefined
  const stateOf = (name: EnvironmentNameLink) => read?.[name.name]
  return (
    <OpenRow
      label={`${environment}: ${summary.label}`}
      data-environment={environment}
      data-environment-summary={summary.label}
      details={
        read ? (
          <div className="pt-0.5">
            {names.map((name) => {
              const state = stateOf(name)
              if (!state) return null
              const kind = stateKind(state.state)
              return (
                <NameLine
                  key={name.name}
                  name={name}
                  title={state.message ?? `${name.name} · ${stateWord(state.state, name)}`}
                >
                  <span
                    data-environment-state={state.state}
                    className={cn('min-w-0 truncate', WORD[kind])}
                  >
                    {stateWord(state.state, name)}
                  </span>
                </NameLine>
              )
            })}
          </div>
        ) : (
          <span>{summary.title}</span>
        )
      }
    >
      <span title={environment} className="min-w-24 max-w-[50%] truncate font-mono text-[0.92em]">
        {environment}
      </span>
      {read && (
        <span aria-hidden className="flex flex-wrap items-center gap-[3px]">
          {names.map((name) => {
            const state = stateOf(name)
            return (
              <span
                key={name.name}
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  state ? DOT[stateKind(state.state)] : DOT.open,
                )}
              />
            )
          })}
        </span>
      )}
      <span
        title={summary.title}
        className={cn('ml-auto shrink-0 text-label', SUMMARY[summary.tone])}
      >
        {summary.label}
      </span>
    </OpenRow>
  )
}

/** A quiet label before a user's keys: who needs them. */
function NeedsRow({ who, children }: { who: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-1.5">
      <span className="w-24 shrink-0 pt-px text-label text-muted-foreground">{who}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/**
 * The environment of a Domain, on its panel: the keys its own code needs, then how each of the
 * Project's Environments stands for every declared name, where they are read (Build). A Runtime
 * that declares none says so quietly; one Studio can't read says `unknown`.
 */
export function EnvironmentSection({
  environment,
  environments,
}: {
  environment: DomainEnvironment | undefined
  /** the Project's Environments and what each sets, in Build; none in Live */
  environments?: readonly { name: string; settings?: EnvironmentSettings }[]
}) {
  if (environment === undefined) return null
  const own = needsOf(environment, null)
  const names = environment.status === 'declared' ? environment.names : []
  const used = names.filter((name) => name.integration !== undefined)
  return (
    <Section
      label="Environment"
      kind={{ glyph: ENVIRONMENT_GLYPH, tone: 'muted' }}
      {...(environment.status === 'declared' && names.length > 0 ? { count: names.length } : {})}
      data-project-section="environment"
      data-environment-status={environment.status}
    >
      {environment.status !== 'declared' || own === undefined ? (
        own && <Needs needs={own} />
      ) : names.length === 0 ? (
        <Empty>Needs no secret or variable.</Empty>
      ) : (
        <div className="space-y-2">
          {own.status === 'declared' && own.names.length > 0 && (
            <NeedsRow who="Its code">
              <Needs needs={own} />
            </NeedsRow>
          )}
          {used.length > 0 && (
            <NeedsRow who="Providers">
              <Needs needs={{ status: 'declared', names: used }} />
            </NeedsRow>
          )}
          {environments !== undefined && environments.length > 0 && (
            <div data-environment-rows="">
              {environments.map((each) => (
                <EnvironmentRow
                  key={each.name}
                  environment={each.name}
                  names={names}
                  settings={each.settings}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </Section>
  )
}
