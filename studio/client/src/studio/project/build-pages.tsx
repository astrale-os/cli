/**
 * The panel in Build: the Project with nothing selected (its folder and its registry), and one
 * Domain (what changed since its published version, then Open Domain).
 */

import { WORKSPACE_MAP_ID } from '@shared/contracts/workspace'
import { ArrowRight, Layers, Plus, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useRepository } from '@/lib/hooks'

import type { SceneBadge } from '../scene/types'
import type { DomainFacts, Fact } from '../workspace/facts'

import { DetailsFold } from '../dependencies/parts'
import { Empty, Fold, Page, Section } from '../inspector/parts'
import { RepositoryFacts } from '../repository/repository-facts'
import { repositoryName } from '../repository/words'
import { AsksSection } from '../workspace/asks'
import { domainOfOrigin, originOf, valueOf } from '../workspace/facts'
import { PageHeader, SelectLine } from '../workspace/header'
import { DomainGlyph, WORKSPACE_SECTIONS } from '../workspace/marks'
import {
  dependencyVerdict,
  domainNodeId,
  MAP_DOMAIN_BUDGET,
  originNodeId,
} from '../workspace/project'
import { RegistrySection } from '../workspace/registry'
import { RetryButton, ServerNotice } from '../workspace/remote'
import { asksOf, capital, counted, domainName, versionWords } from '../workspace/words'
import { draftBadge, draftOf } from './draft'
import { DraftChanges, StateWord } from './parts'
import { useProjectView } from './store'

export function ProjectPage({
  domains,
  project,
  onSelect,
  onOpenPublished,
  onRereadProject,
  onReadAgain,
  onNewDomain,
}: {
  domains: readonly DomainFacts[]
  project: Fact<unknown>
  onSelect: (id: string) => void
  onOpenPublished: (origin: string, version: string) => void
  onRereadProject: () => Promise<unknown>
  onReadAgain: (domainIds: readonly string[]) => Promise<unknown>
  onNewDomain: () => void
}) {
  const { data: repository } = useRepository()
  // a cause outside every Domain is the Project's to say; a Domain's own state is its card's
  const asks = asksOf(domains).filter((ask) => ask.key.startsWith('session:'))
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
          New Domain
        </Button>
      </PageHeader>

      {project.status === 'error' && (
        <ServerNotice
          message={project.message}
          what="the Project's sources"
          onRetry={onRereadProject}
        />
      )}
      {asks.length > 0 && <AsksSection asks={asks} onSelect={onSelect} onReadAgain={onReadAgain} />}

      {repository && (
        <Section label="Folder" kind={WORKSPACE_SECTIONS.folder} data-workspace-section="folder">
          <RepositoryFacts repository={repository} />
        </Section>
      )}

      {undrawn.length > 0 && (
        <Section label="Not on the map" kind={WORKSPACE_SECTIONS.domains} count={undrawn.length}>
          <Fold
            rows
            items={undrawn}
            limit={12}
            render={(domain) => {
              const badge = draftBadge(draftOf(domain))
              return (
                <SelectLine
                  key={domain.summary.id}
                  onSelect={() => onSelect(domainNodeId(domain.summary.id))}
                  trailing={badge && <StateWord badge={badge} />}
                >
                  <DomainGlyph origin={originOf(domain)} className="mr-1.5" />
                  <span className="font-medium">{domainName(originOf(domain))}</span>
                </SelectLine>
              )
            }}
          />
        </Section>
      )}

      <RegistrySection
        workspaceOrigins={new Set(domains.map(originOf))}
        onOpenPublished={onOpenPublished}
      />
    </Page>
  )
}

/** One Domain: what changed since its published version, then the Domain itself. */
export function DraftPage({
  domain,
  onOpenDomain,
  onRetry,
}: {
  domain: DomainFacts
  onOpenDomain: (domainId: string) => void
  onRetry: () => Promise<unknown>
}) {
  const id = domain.summary.id
  const origin = originOf(domain)
  const draft = draftOf(domain)
  const badge = draftBadge(draft)
  const version = versionWords(domain.local, domain.standing)
  const openPublish = useProjectView((state) => state.openPublish)
  return (
    <Page
      domainId={id}
      data-workspace-page="domain"
      data-domain-name={domainName(origin)}
      data-draft={draft.kind}
    >
      <PageHeader
        kicker="Domain"
        icon={<DomainGlyph origin={origin} />}
        name={domainName(origin)}
        {...(version === undefined ? {} : { sublabel: version })}
      >
        {(draft.kind === 'changed' || draft.kind === 'new') && (
          <Button size="sm" variant="outline" onClick={() => openPublish(id)} data-action="publish">
            <Upload />
            Publish
          </Button>
        )}
      </PageHeader>
      {draft.kind === 'changed' || draft.kind === 'new' ? (
        <Section
          label={
            draft.kind === 'new'
              ? 'Not published yet'
              : `${capital(counted(draft.rows.length, 'change'))} since ${draft.published}`
          }
          kind={WORKSPACE_SECTIONS.changes}
          data-workspace-section="changes"
        >
          <DraftChanges domainId={id} draft={draft} />
        </Section>
      ) : draft.kind === 'same' ? (
        <p className="text-[13px] text-muted-foreground">
          Nothing changed since{' '}
          <span className="font-medium text-foreground">{draft.published}</span>
        </p>
      ) : (
        badge && (
          <div className="space-y-2">
            <StateWord badge={badge} className="text-[13px]" />
            {/* what keeps it from being read is the author's to mend; why the Studio could not
                tell is raw text, folded */}
            {draft.kind === 'blocked' && badge.title && (
              <p className="line-clamp-4 text-[12.5px] leading-relaxed text-muted-foreground">
                {badge.title}
              </p>
            )}
            {draft.kind === 'unknown' && badge.title && (
              <DetailsFold>
                <p
                  data-draft-detail
                  className="text-[12.5px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]"
                >
                  {badge.title}
                </p>
              </DetailsFold>
            )}
            {draft.kind === 'unknown' && <RetryButton onRetry={onRetry} label="Read again" />}
          </div>
        )
      )}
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

/** A Domain the Project does not hold: read-only, and who in the Project uses it. */
export function OutsidePage({
  origin,
  version,
  state,
  domains,
  onSelect,
  onOpenPublished,
}: {
  origin: string
  /** the version read: installed in Live, the newest published in Build */
  version: string | undefined
  /** where it stands on the instance, in Live */
  state?: SceneBadge | undefined
  domains: readonly DomainFacts[]
  onSelect: (id: string) => void
  onOpenPublished: (origin: string, version: string) => void
}) {
  const users = domains.filter((domain) =>
    valueOf(domain.local)?.dependencies.some((dependency) => dependency.origin === origin),
  )
  return (
    <Page domainId={WORKSPACE_MAP_ID} data-workspace-page="origin">
      <PageHeader
        kicker="Outside this Project"
        icon={<DomainGlyph origin={origin} outside />}
        name={domainName(origin)}
        {...(version ? { sublabel: version } : {})}
      >
        {state && <StateWord badge={state} className="text-[13px]" />}
      </PageHeader>
      <Section label="Used by" kind={WORKSPACE_SECTIONS.domains} count={users.length}>
        {users.length === 0 ? (
          <Empty>No Domain of this Project.</Empty>
        ) : (
          <div>
            {users.map((domain) => (
              <SelectLine
                key={domain.summary.id}
                onSelect={() => onSelect(domainNodeId(domain.summary.id))}
              >
                <DomainGlyph origin={originOf(domain)} className="mr-1.5" />
                {domainName(originOf(domain))}
              </SelectLine>
            ))}
          </div>
        )}
      </Section>
      {version && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => onOpenPublished(origin, version)}
          data-action="open-domain"
        >
          Open Domain
          <ArrowRight />
        </Button>
      )}
    </Page>
  )
}

/** The newest version of an outside Domain the registry gives any of its dependents. */
export function officialVersion(
  domains: readonly DomainFacts[],
  origin: string,
): string | undefined {
  for (const domain of domains) {
    const index = valueOf(domain.dependencies)?.dependencies.find(
      (dependency) => dependency.origin === origin,
    )?.index
    if (index?.status === 'ok')
      return index.value.publications.find((publication) => !publication.yanked)?.version
  }
  return undefined
}

/** A line of the map: who uses whom, and whether that still holds. */
export function DependencyLinePage({
  domain,
  alias,
  domains,
  judged,
  onSelect,
}: {
  domain: DomainFacts
  alias: string
  domains: readonly DomainFacts[]
  /** Build says whether the dependency's newer versions still hold; Live only who uses whom */
  judged: boolean
  onSelect: (id: string) => void
}) {
  const home = originOf(domain)
  const origin = valueOf(domain.local)?.dependencies.find((entry) => entry.alias === alias)?.origin
  if (!origin) return null
  const target = domainOfOrigin(domains, origin)
  const verdict = dependencyVerdict(domain, origin)
  const ends = [
    { origin: home, id: domainNodeId(domain.summary.id) },
    { origin, id: target ? domainNodeId(target.summary.id) : originNodeId(origin) },
  ]
  return (
    <Page domainId={domain.summary.id} data-workspace-page="dependency">
      <PageHeader kicker="Dependency" name={`${domainName(home)} uses ${domainName(origin)}`} />
      {judged && verdict.breaks && (
        <div className="space-y-1.5">
          <StateWord badge={{ label: 'breaks', tone: 'warning', dot: true }} />
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">
            A newer {domainName(origin)} no longer gives {domainName(home)} what it uses.
          </p>
        </div>
      )}
      <div>
        {ends.map((end) => (
          <SelectLine key={end.id} onSelect={() => onSelect(end.id)}>
            <DomainGlyph origin={end.origin} className="mr-1.5" />
            {domainName(end.origin)}
          </SelectLine>
        ))}
      </div>
    </Page>
  )
}
