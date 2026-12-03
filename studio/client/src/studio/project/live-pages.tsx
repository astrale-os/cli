/**
 * The panel in Live: the instance with nothing selected (what it runs), and one Domain installed
 * there, or not. Whom it is viewed as is chosen beside Live, with the instance.
 */

import { WORKSPACE_MAP_ID } from '@shared/contracts/workspace'
import { ArrowRight, Database, ExternalLink, Hammer, Server } from 'lucide-react'
import { useMemo } from 'react'

import { instancePageUrl } from '@/components/instance-switcher'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

import type { SceneBadge } from '../scene/types'
import type { DomainFacts } from '../workspace/facts'
import type { LiveInstance } from './use-project'

import { Fold, Page, Section } from '../inspector/parts'
import { originOf } from '../workspace/facts'
import { FoldingSection, PageHeader, SelectLine } from '../workspace/header'
import { DomainGlyph, WORKSPACE_SECTIONS } from '../workspace/marks'
import { RetryButton } from '../workspace/remote'
import { domainName } from '../workspace/words'
import { type InstalledDomain, nodeOfOrigin } from './live'
import { StateWord } from './parts'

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
  const url = instancePageUrl(info?.url)
  return (
    <Page domainId={WORKSPACE_MAP_ID} data-workspace-page="instance">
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
          <StateWord badge={{ label: "can't be read", tone: 'warning', dot: true }} />
          <p className="line-clamp-4 break-words text-[12.5px] leading-relaxed text-muted-foreground">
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
            data-workspace-section="installed"
          >
            {ours.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">No Domain of this Project.</p>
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
          {others.length > 0 && (
            <FoldingSection
              label="Outside this Project"
              kind={WORKSPACE_SECTIONS.others}
              count={others.length}
              data-workspace-section="others"
            >
              <Fold
                rows
                items={others}
                limit={12}
                render={(one) => <InstalledLine key={one.origin} domain={one} />}
              />
            </FoldingSection>
          )}
        </>
      )}
    </Page>
  )
}

function InstalledLine({ domain, onSelect }: { domain: InstalledDomain; onSelect?: () => void }) {
  const line = (
    <>
      <DomainGlyph origin={domain.origin} className="mr-1.5" />
      <span className="font-medium">{domainName(domain.origin)}</span>
      {domain.version && (
        <span className="ml-1.5 text-[12px] text-muted-foreground">{domain.version}</span>
      )}
    </>
  )
  if (!onSelect)
    return (
      <div className="flex items-baseline gap-2 py-1 text-[13px]" title={domain.origin}>
        <span className="min-w-0 flex-1 truncate">{line}</span>
      </div>
    )
  return (
    <SelectLine onSelect={onSelect} data-installed={domain.origin}>
      {line}
    </SelectLine>
  )
}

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
  const header = (state?: SceneBadge, sublabel?: string) => (
    <PageHeader
      kicker="Domain"
      icon={<DomainGlyph origin={origin} />}
      name={domainName(origin)}
      {...(sublabel ? { sublabel } : {})}
    >
      {state && <StateWord badge={state} className="text-[13px]" />}
    </PageHeader>
  )
  if (installed.status !== 'ready')
    return (
      <Page domainId={id} data-workspace-page="domain">
        {header()}
        {installed.status === 'reading' && <Skeleton className="h-4 w-40" />}
      </Page>
    )
  if (!there)
    return (
      <Page domainId={id} data-workspace-page="domain" data-installed="no">
        {header({ label: `not installed on ${name}`, tone: 'muted' })}
        <div>
          <Button size="sm" variant="outline" onClick={onBuild}>
            <Hammer />
            Show in Build
          </Button>
        </div>
      </Page>
    )
  return (
    <Page domainId={id} data-workspace-page="domain" data-installed="yes">
      {header({ label: `installed on ${name}`, tone: 'success', dot: true }, there.version)}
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
