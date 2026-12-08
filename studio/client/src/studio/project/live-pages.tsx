/**
 * The panel in Live: the instance with nothing selected (what it runs), and one Domain installed
 * there, or not. Whom it is viewed as is chosen beside Live, with the instance.
 */

import { PROJECT_MAP_ID } from '@shared/contracts/project'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Database, ExternalLink, Hammer, Server } from 'lucide-react'
import { useMemo } from 'react'

import { instancePageUrl } from '@/components/instance-switcher'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { bundleQueryOptions, readSourceOf } from '@/lib/domain-queries'
import { useDomainSource } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import type { SceneBadge } from '../scene/types'
import type { DomainFacts } from './facts'
import type { LiveInstance } from './use-project'

import { EnvironmentSection } from '../inspector/environment-view'
import { Fold, Page, Section } from '../inspector/parts'
import { originOf, originUnread } from './facts'
import { FoldingSection, PageHeader, SelectLine } from './header'
import { type InstalledDomain, nodeOfOrigin, NOT_LISTED, ORIGIN_UNKNOWN } from './live'
import { DomainGlyph, WORKSPACE_SECTIONS } from './marks'
import { StateWord } from './parts'
import { RetryButton } from './remote'
import { domainName } from './words'

/** Why Import is offered and not available: the Studio writes nothing onto an instance yet. */
export const IMPORT_UNAVAILABLE = 'Not available yet: the Studio does not write to an instance.'

export function InstancePage({
  live,
  domains,
  onSelect,
}: {
  live: LiveInstance
  domains: readonly DomainFacts[]
  onSelect: (id: string) => void
}) {
  const { name = '', info, installed, reread } = live
  const there = useMemo(() => (installed.status === 'ready' ? installed.domains : []), [installed])
  const used = new Set(domains.map(originOf))
  const ours = there.filter((one) => used.has(one.origin))
  const others = there.filter((one) => !used.has(one.origin))
  const runs = new Set(there.map((one) => one.origin))
  const missing = domains.filter((domain) => !runs.has(originOf(domain)))
  // a listing that may leave Domains out does not say one it leaves out is not installed; nor
  // does one Studio cannot read the origin of
  const partial = (installed.status === 'ready' && installed.partial) || missing.some(originUnread)
  const url = instancePageUrl(info?.url)
  return (
    <Page domainId={PROJECT_MAP_ID} data-project-page="instance">
      <PageHeader kicker="Instance" icon={<Server className="text-success" />} name={name}>
        <Tooltip>
          <TooltipTrigger asChild>
            {/* a disabled button takes no pointer: the tooltip is its wrapper's */}
            <span tabIndex={0} className="inline-flex rounded-md" data-unavailable="import-dataset">
              <Button size="sm" variant="outline" disabled data-action="import-dataset">
                <Database />
                Import a Dataset
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-64">
            {IMPORT_UNAVAILABLE}
          </TooltipContent>
        </Tooltip>
        {url && (
          <Button size="sm" variant="outline" asChild>
            <a href={url} target="_blank" rel="noreferrer">
              <ExternalLink />
              Open
            </a>
          </Button>
        )}
      </PageHeader>

      {installed.status === 'reading' && (
        <Section label="Installed" kind={WORKSPACE_SECTIONS.domains}>
          <div className="space-y-2.5" aria-label={`Reading what ${name} runs`} role="status">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
          </div>
        </Section>
      )}
      {installed.status === 'failed' && (
        <div className="space-y-2" data-instance-failed="">
          <StateWord badge={{ label: 'can’t be read', tone: 'warning', dot: true }} />
          <p className="line-clamp-4 break-words text-body leading-relaxed text-muted-foreground">
            {installed.message}
          </p>
          <RetryButton onRetry={reread} label="Read again" />
        </div>
      )}
      {installed.status === 'ready' && (
        <>
          <Section
            label="Installed"
            kind={WORKSPACE_SECTIONS.domains}
            count={ours.length}
            data-project-section="installed"
          >
            {ours.length === 0 ? (
              <p className="text-body text-muted-foreground">No Domain of this Project.</p>
            ) : (
              <div>
                {ours.map((one) => (
                  <InstalledLine
                    key={one.origin}
                    domain={one}
                    onSelect={() => onSelect(nodeOfOrigin(domains, one.origin))}
                  />
                ))}
              </div>
            )}
          </Section>
          {missing.length > 0 && (
            <Section
              label={partial ? 'Not listed' : 'Not installed'}
              kind={WORKSPACE_SECTIONS.domains}
              count={missing.length}
              data-project-section={partial ? 'not-listed' : 'not-installed'}
            >
              <div>
                {missing.map((domain) => (
                  <InstalledLine
                    key={domain.summary.id}
                    domain={{ origin: originOf(domain) }}
                    state={originUnread(domain) ? 'unknown' : partial ? 'unlisted' : 'faded'}
                    onSelect={() => onSelect(nodeOfOrigin(domains, originOf(domain)))}
                  />
                ))}
              </div>
            </Section>
          )}
          {others.length > 0 && (
            <FoldingSection
              label="Outside this Project"
              kind={WORKSPACE_SECTIONS.others}
              count={others.length}
              data-project-section="others"
            >
              <Fold
                rows
                items={others}
                limit={12}
                render={(one) => (
                  <InstalledLine
                    key={one.origin}
                    domain={one}
                    state="absent"
                    onSelect={() => onSelect(nodeOfOrigin(domains, one.origin))}
                  />
                )}
              />
            </FoldingSection>
          )}
        </>
      )}
    </Page>
  )
}

/**
 * One Domain as the map's card reads it: as Build draws it where it is installed, faint where
 * the instance does not run it, its icon ringed by a dashed line where the Project does not hold it.
 */
function InstalledLine({
  domain,
  state,
  onSelect,
}: {
  domain: InstalledDomain
  /**
   * faded where the instance does not run it; unlisted where its listing does not name it;
   * unknown where Studio cannot read its origin
   */
  state?: 'faded' | 'unlisted' | 'unknown' | 'absent'
  onSelect: () => void
}) {
  const faint = state === 'faded' || state === 'unlisted' || state === 'unknown'
  return (
    <SelectLine onSelect={onSelect} data-installed={domain.origin} data-state={state}>
      <span
        className={cn(faint && 'opacity-50 grayscale')}
        title={
          state === 'faded'
            ? NOT_INSTALLED_TITLE
            : state === 'unlisted'
              ? NOT_LISTED.title
              : state === 'unknown'
                ? ORIGIN_UNKNOWN.title
                : undefined
        }
      >
        <DomainGlyph
          origin={domain.origin}
          className={cn(
            'mr-1.5',
            state === 'absent' &&
              'outline-1 outline-offset-2 outline-dashed outline-muted-foreground/70',
          )}
        />
        <span className="font-medium">{domainName(domain.origin)}</span>
        {domain.version && (
          <span className="ml-1.5 text-label text-muted-foreground">{domain.version}</span>
        )}
      </span>
    </SelectLine>
  )
}

const NOT_INSTALLED_TITLE = 'The instance does not run it.'

/** One Domain of the Project as the instance has it. */
export function InstalledPage({
  domain,
  live,
  onOpenDomain,
  onBuild,
}: {
  domain: DomainFacts
  live: LiveInstance
  onOpenDomain: (domainId: string) => void
  onBuild: () => void
}) {
  const id = domain.summary.id
  const origin = originOf(domain)
  const { installed, name } = live
  const there =
    installed.status === 'ready'
      ? installed.domains.find((one) => one.origin === origin)
      : undefined
  // what its deployment declares of its environment comes with what it serves of it
  const source = useDomainSource()
  const { data: bundle } = useQuery({
    ...bundleQueryOptions(id, source),
    queryFn: () => api.bundle(id, readSourceOf(id, source), 'background'),
    enabled: there !== undefined && source.kind === 'live',
  })
  const header = (state?: SceneBadge, sublabel?: string) => (
    <PageHeader
      kicker="Domain"
      icon={<DomainGlyph origin={origin} />}
      name={domainName(origin)}
      {...(sublabel ? { sublabel } : {})}
    >
      {state && <StateWord badge={state} className="text-body" />}
    </PageHeader>
  )
  if (installed.status === 'failed')
    return (
      <Page domainId={id} data-project-page="domain" data-installed="unknown">
        {header({ ...ORIGIN_UNKNOWN, label: `unknown on ${name}`, title: installed.message })}
        <div className="space-y-2" data-instance-failed="">
          <p className="line-clamp-4 break-words text-body leading-relaxed text-muted-foreground">
            {installed.message}
          </p>
          <RetryButton onRetry={live.reread} label="Read again" />
        </div>
      </Page>
    )
  if (installed.status !== 'ready')
    return (
      <Page domainId={id} data-project-page="domain">
        {header()}
        {installed.status === 'reading' && <Skeleton className="h-4 w-40" />}
      </Page>
    )
  if (!there)
    return (
      <Page domainId={id} data-project-page="domain" data-installed="no">
        {header(
          originUnread(domain)
            ? { ...ORIGIN_UNKNOWN, label: `unknown on ${name}` }
            : installed.partial
              ? { ...NOT_LISTED, label: `not listed on ${name}` }
              : { label: `not installed on ${name}`, tone: 'muted' },
        )}
        <div>
          <Button size="sm" variant="outline" onClick={onBuild}>
            <Hammer />
            Show in Build
          </Button>
        </div>
      </Page>
    )
  return (
    <Page domainId={id} data-project-page="domain" data-installed="yes">
      {header({ label: `installed on ${name}`, tone: 'success', dot: true }, there.version)}
      <EnvironmentSection environment={bundle?.overlay.environment} />
      <Button
        size="sm"
        variant="outline"
        onClick={() => onOpenDomain(id)}
        data-action="open-domain"
      >
        Open Domain
        <ArrowRight />
      </Button>
    </Page>
  )
}
