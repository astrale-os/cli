/**
 * The panel in Live: the instance with nothing selected (what it runs, whom it is viewed as,
 * importing a Dataset, resetting it), and one Domain installed there, or not.
 */

import { WORKSPACE_MAP_ID } from '@shared/contracts/workspace'
import { useQueries } from '@tanstack/react-query'
import {
  ArrowRight,
  Box,
  Check,
  ChevronsUpDown,
  Database,
  ExternalLink,
  Hammer,
  RotateCcw,
  Server,
  UserRound,
} from 'lucide-react'
import { useMemo, useState } from 'react'

import { instancePageUrl } from '@/components/instance-switcher'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { datasetsQueryOptions } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import type { SceneBadge } from '../scene/types'
import type { DomainFacts } from '../workspace/facts'
import type { LiveInstance } from './use-project'

import { datasetLabel } from '../data/model'
import { ClassGlyph } from '../inspector/marks'
import { Fold, Page, Section } from '../inspector/parts'
import { classLink } from '../inspector/structure'
import { originOf } from '../workspace/facts'
import { FoldingSection, PageHeader, SelectLine } from '../workspace/header'
import { DomainGlyph, useMarkingBundle, WORKSPACE_SECTIONS } from '../workspace/marks'
import { RetryButton } from '../workspace/remote'
import { domainName } from '../workspace/words'
import { type DatasetChoice, ImportDialog, ResetDialog } from './dialogs'
import { classDataOf, PEOPLE, personOf } from './fixtures'
import { compact, type InstalledDomain, nodeOfOrigin } from './live'
import { StateWord } from './parts'
import { useProjectView } from './store'

/** The Datasets the Project's Domains declare, as the instance can take them. */
function useDatasetChoices(
  domains: readonly DomainFacts[],
  installed: readonly InstalledDomain[],
  enabled: boolean,
) {
  const queries = useQueries({
    queries: domains.map((domain) => ({ ...datasetsQueryOptions(domain.summary.id), enabled })),
  })
  const choices = domains.flatMap((domain, index): DatasetChoice[] =>
    (queries[index]?.data?.datasets ?? []).map((dataset) => ({
      id: `${domain.summary.id}:${dataset.path}`,
      label: datasetLabel(dataset),
      origin: originOf(domain),
      ...(dataset.status === 'ready' ? { nodes: dataset.nodes.length } : {}),
      nowhere: !installed.some((one) => one.origin === originOf(domain)),
    })),
  )
  return { choices, reading: queries.some((query) => query.isPending && query.isFetching) }
}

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
  const [importing, setImporting] = useState(false)
  const [resetting, setResetting] = useState(false)
  const there = useMemo(() => (installed.status === 'ready' ? installed.domains : []), [installed])
  const datasets = useDatasetChoices(domains, there, importing || resetting)
  const used = new Set(domains.map(originOf))
  const ours = there.filter((one) => used.has(one.origin))
  const others = there.filter((one) => !used.has(one.origin))
  const url = instancePageUrl(info?.url)
  return (
    <Page domainId={WORKSPACE_MAP_ID} data-workspace-page="instance">
      <PageHeader kicker="Instance" icon={<Server className="text-success" />} name={name}>
        <Button
          size="sm"
          variant="outline"
          disabled={installed.status !== 'ready'}
          onClick={() => setImporting(true)}
          data-action="import-dataset"
        >
          <Database />
          Import a Dataset
        </Button>
        {url && (
          <Button size="sm" variant="outline" asChild>
            <a href={url} target="_blank" rel="noreferrer">
              <ExternalLink />
              Open
            </a>
          </Button>
        )}
      </PageHeader>

      {installed.status !== 'failed' && <ViewAs />}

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
          <Button
            size="sm"
            variant="ghost"
            className="-ml-2.5 text-muted-foreground hover:text-destructive"
            onClick={() => setResetting(true)}
            data-action="reset-instance"
          >
            <RotateCcw />
            Reset…
          </Button>
        </>
      )}
      <ImportDialog
        instance={name}
        datasets={datasets.choices}
        reading={datasets.reading}
        open={importing}
        onOpenChange={setImporting}
      />
      <ResetDialog
        instance={name}
        datasets={datasets.choices.filter((dataset) => !dataset.nowhere)}
        open={resetting}
        onOpenChange={setResetting}
      />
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
  const data = (
    <span title={`${domain.data} Nodes`} className="inline-flex items-baseline gap-1 tabular-nums">
      <Box aria-hidden className="h-3 w-3 self-center" />
      {compact(domain.data)}
    </span>
  )
  if (!onSelect)
    return (
      <div className="flex items-baseline gap-2 py-1 text-[13px]" title={domain.origin}>
        <span className="min-w-0 flex-1 truncate">{line}</span>
        <span className="shrink-0 text-[12px] text-muted-foreground">{data}</span>
      </div>
    )
  return (
    <SelectLine onSelect={onSelect} trailing={data} data-installed={domain.origin}>
      {line}
    </SelectLine>
  )
}

/** Whose eyes the instance is read with: yourself, until you choose. */
function ViewAs() {
  const viewer = personOf(useProjectView((state) => state.viewer))
  const viewAs = useProjectView((state) => state.viewAs)
  const [open, setOpen] = useState(false)
  const choices = [{ id: undefined, name: 'You', role: '' }, ...PEOPLE]
  return (
    <div className="flex items-center gap-2 text-[13px]" data-testid="view-as">
      <span className="text-muted-foreground">View as</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="view-as-trigger"
            className="inline-flex min-w-0 items-center gap-1.5 rounded-md border bg-background px-2 py-1 font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <UserRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{viewer?.name ?? 'You'}</span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="bottom" align="start" role="menu" className="w-60 p-1">
          {choices.map((choice) => {
            const current = choice.id === viewer?.id
            return (
              <button
                key={choice.name}
                type="button"
                role="menuitemradio"
                aria-checked={current}
                onClick={() => {
                  setOpen(false)
                  viewAs(choice.id)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <Check className={cn('h-3.5 w-3.5 shrink-0', !current && 'invisible')} />
                <span className="font-medium">{choice.name}</span>
                <span className="ml-auto text-[12px] text-muted-foreground">{choice.role}</span>
              </button>
            )
          })}
        </PopoverContent>
      </Popover>
    </div>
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
  const bundle = useMarkingBundle(id)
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
  const classes = Object.values(bundle?.ir?.classes ?? {}).filter((one) => one.type === 'node')
  const links = new Map(
    classes.map((one) => [one.name, bundle ? classLink(bundle, one.ref) : undefined]),
  )
  const data = classDataOf(
    there.data,
    classes.map((one) => one.name),
  )
  return (
    <Page domainId={id} data-workspace-page="domain" data-installed="yes">
      {header({ label: `installed on ${name}`, tone: 'success', dot: true }, there.version)}
      <Section label="Data" kind={{ glyph: Box, tone: 'muted' }} count={there.data}>
        {bundle ? (
          <Fold
            rows
            items={data}
            limit={8}
            render={([label, count]) => {
              const link = links.get(label)
              return (
                <div key={label} className="flex items-center gap-2 py-[3px] text-[13px]">
                  {link && <ClassGlyph link={link} className="h-3.5 w-3.5" />}
                  <span className="min-w-0 truncate">{label}</span>
                  <span className="ml-auto tabular-nums text-muted-foreground">{count}</span>
                </div>
              )
            }}
          />
        ) : (
          <Skeleton className="h-20 w-full" />
        )}
      </Section>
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
