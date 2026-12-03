/**
 * The Project with nothing selected: its folder, what asks for action, one row per cause, and the
 * registry, folded. The Domains are the Index's and the map's to list; the page lists only those
 * the map leaves undrawn.
 */

import { WORKSPACE_MAP_ID } from '@shared/contracts/workspace'
import { Layers, Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useRepository } from '@/lib/hooks'

import type { DomainFacts, Fact } from './facts'

import { BadgeView } from '../canvas/parts'
import { Fold, Page, Section } from '../inspector/parts'
import { RepositoryFacts } from '../repository/repository-facts'
import { RepositoryMark } from '../repository/repository-mark'
import { repositoryName, repositoryStanding } from '../repository/words'
import { AsksSection } from './asks'
import { keptUnread, originOf, valueOf } from './facts'
import { Callout, PageHeader, SelectLine } from './header'
import { DomainGlyph, WORKSPACE_SECTIONS } from './marks'
import { domainNodeId, MAP_DOMAIN_BUDGET, standingBadge } from './project'
import { RegistrySection } from './registry'
import { ServerNotice } from './remote'
import { asksOf, counted, domainName } from './words'

/** How many Domains a list shows before folding the rest. */
export const DOMAINS_SHOWN = 12

export function WorkspacePage({
  domains,
  project,
  judged,
  everything,
  onJudgeEverything,
  onSelect,
  onOpenPublished,
  onRereadProject,
  onReadAgain,
  onNewDomain,
}: {
  domains: readonly DomainFacts[]
  /** The Project read: whether the Studio answered it. */
  project: Fact<unknown>
  judged: ReadonlySet<string>
  everything: boolean
  onJudgeEverything: () => void
  onSelect: (id: string) => void
  onOpenPublished: (origin: string, version: string) => void
  onRereadProject: () => Promise<unknown>
  /** Reads every registry fact of these Domains again, past every cache. */
  onReadAgain: (domainIds: readonly string[]) => Promise<unknown>
  /** Opens the composer that starts a new Domain of this Project. */
  onNewDomain: () => void
}) {
  const asks = asksOf(domains)
  const { data: repository } = useRepository()
  const unjudged = domains.filter((domain) => !judged.has(domain.summary.id)).length
  // "nothing asks" is said once every fact is read, never while one is still on its way
  const reading = domains.some((domain) =>
    [domain.local, domain.standing, domain.dependencies, domain.changes, domain.compatibility].some(
      (fact) => fact.status === 'loading',
    ),
  )
  const origins = new Set(domains.map(originOf))
  const undrawn = domains.slice(MAP_DOMAIN_BUDGET)
  return (
    <Page domainId={WORKSPACE_MAP_ID} data-workspace-page="workspace">
      <PageHeader
        kicker="Project"
        icon={<Layers />}
        name={repository ? repositoryName(repository) : 'Project'}
      >
        <Button size="sm" variant="outline" onClick={onNewDomain} data-action="new-domain">
          <Plus />
          New domain
        </Button>
      </PageHeader>
      {project.status === 'error' && (
        <ServerNotice
          message={project.message}
          what="the Project's sources"
          onRetry={onRereadProject}
        />
      )}

      {repository && (
        <Section
          label="Folder"
          kind={WORKSPACE_SECTIONS.folder}
          hint={<RepositoryMark standing={repositoryStanding(repository)} />}
          data-workspace-section="folder"
        >
          <RepositoryFacts repository={repository} />
        </Section>
      )}

      {asks.length > 0 ? (
        <AsksSection asks={asks} onSelect={onSelect} onReadAgain={onReadAgain} />
      ) : (
        domains.length > 0 &&
        unjudged === 0 &&
        !reading &&
        // a Domain its dependencies keep unread asks from the Project's install line
        !domains.some(keptUnread) && (
          <p className="text-[13px] text-muted-foreground" data-workspace-quiet="">
            Nothing asks for action.
          </p>
        )
      )}

      {unjudged > 0 && !everything && (
        <Callout tone="quiet">
          {counted(unjudged, 'Domain')} not judged yet.{' '}
          <Button
            size="xs"
            variant="outline"
            className="ml-1"
            title="A Project this large judges a Domain's changes and compatibility when it is selected: this judges every one now."
            onClick={onJudgeEverything}
          >
            Judge every Domain
          </Button>
        </Callout>
      )}

      {undrawn.length > 0 && (
        <Section
          label="Not on the map"
          kind={WORKSPACE_SECTIONS.domains}
          count={undrawn.length}
          data-workspace-section="domains"
        >
          <Fold
            rows
            items={undrawn}
            limit={DOMAINS_SHOWN}
            more={(count) => `Show ${count} more Domains`}
            render={(domain) => {
              const local = valueOf(domain.local)
              const standing = standingBadge(domain)
              return (
                <SelectLine
                  key={domain.summary.id}
                  onSelect={() => onSelect(domainNodeId(domain.summary.id))}
                  data-workspace-domain={domain.summary.id}
                  trailing={standing && <BadgeView badge={standing} />}
                >
                  <DomainGlyph origin={originOf(domain)} className="mr-1.5" />
                  <span className="font-medium">{domainName(originOf(domain))}</span>
                  <span className="ml-1.5 font-mono text-[12px] text-muted-foreground">
                    {local?.declared ?? ''}
                  </span>
                </SelectLine>
              )
            }}
          />
        </Section>
      )}

      <RegistrySection workspaceOrigins={origins} onOpenPublished={onOpenPublished} />
    </Page>
  )
}
