/**
 * The page of what a Domain requires, under Rules: a Role's, a scope's, the installed Domain's as
 * a holder, or why the requirements cannot be read.
 *
 * A Role's page and a scope's read alike (`Requirement`): who holds it and what it is, then what
 * it allows, the rules that check it. A Role's members are said as its lines say them
 * (`memberVerb`): who holds it, which Roles include it; then the Roles it includes, who may grant
 * it. It allows its holders past the Policies that check it and the places whose own rule names
 * it. A scope is held by the installed Domain, and allows it, acting for a caller, past the rule of
 * each operation it holds on what it is on. Links open what they name on the Rules map, leaving
 * the Roles graph, which draws no rule.
 */
import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { CircleQuestionMark, KeyRound } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'

import { useUI } from '@/lib/store'

import type { LensId } from './lenses/keys'
import type { RuleSite } from './rules/model'

import { useCanvas } from './canvas/store'
import { TONE_TEXT } from './canvas/tones'
import { DomainIcon, domainIconOf } from './domain-icon'
import { IdentityMark } from './inspector/marks'
import {
  ConstantChip,
  Empty,
  Fact,
  InspectorPlaceContext,
  Joined,
  Link,
  openTarget,
  Page,
  Section,
  Title,
} from './inspector/parts'
import { domainName } from './project/words'
import { OpMarks } from './rules/rule-mark'
import { siteLabel } from './rules/rule-view'
import { constantsOf } from './schema/constants'
import {
  allowsOf,
  DOMAIN_HOLDER,
  type GraphHolder,
  memberVerb,
  opensRolePanel,
  REQUIREMENTS_UNKNOWN,
  requirementsOf,
  type RoleGraph,
  type RoleNode,
  roleGraphOf,
  SCOPE_PAGE,
  scopeChecks,
  scopeEntriesOf,
  type ScopeEntry,
  scopeOf,
} from './schema/requirements'

export function RolePage({ bundle, selected }: { bundle: StudioSchemaBundle; selected: string }) {
  // What it links opens on the Rules map: a rule, a Policy, a Class are not on the Roles graph.
  const place = useMemo(
    () => ({
      open: (target: string, domainId: string) => {
        if (!opensRolePanel(target)) useCanvas.getState().setOption('rules', 'roles', false)
        openTarget(target, domainId)
      },
      ask: (lens: LensId) => useUI.getState().setLens(lens),
    }),
    [],
  )
  return (
    <InspectorPlaceContext.Provider value={place}>
      <RequirementPage bundle={bundle} selected={selected} />
    </InspectorPlaceContext.Provider>
  )
}

function RequirementPage({ bundle, selected }: { bundle: StudioSchemaBundle; selected: string }) {
  const domainId = bundle.domainId
  const home = bundle.ir?.domain ?? ''
  const requirements = requirementsOf(bundle)
  if (requirements?.status === 'unknown' || selected === REQUIREMENTS_UNKNOWN)
    return (
      <Page domainId={domainId} data-inspector-lens="rules" data-requirements-page="unknown">
        <Title
          kicker="Requirements"
          name="Unknown"
          icon={<CircleQuestionMark className="text-muted-foreground" />}
          domainId={domainId}
          anchor={REQUIREMENTS_UNKNOWN}
        />
        <Empty>
          {requirements?.status === 'unknown'
            ? `Studio can’t tell what ${domainName(home)} requires. ${requirements.reason}`
            : `${domainName(home)} requires nothing.`}
        </Empty>
      </Page>
    )
  const graph = roleGraphOf(bundle)
  if (selected === DOMAIN_HOLDER) return <HolderPage bundle={bundle} graph={graph} home={home} />
  if (selected.startsWith(SCOPE_PAGE)) return <ScopePage bundle={bundle} id={selected} />
  const role = graph.byId.get(selected)
  if (!role)
    return (
      <Page domainId={domainId} data-inspector-lens="rules">
        <Empty>{domainName(home)} binds no such Role.</Empty>
      </Page>
    )
  return <RoleCard bundle={bundle} graph={graph} role={role} />
}

/** A Role's page or a scope's: its title, its facts, then the rules it allows its holder past. */
function Requirement({
  domainId,
  title,
  facts,
  count,
  none,
  allows,
  ...data
}: {
  domainId: string
  title: ReactNode
  facts: ReactNode
  /** how many rules it allows its holder past */
  count: number
  /** what Allows reads where it allows past none */
  none: string
  allows: ReactNode
} & Record<`data-${string}`, string>) {
  return (
    <Page domainId={domainId} data-inspector-lens="rules" {...data}>
      {title}
      <div className="space-y-1.5" data-requirement-facts="">
        {facts}
      </div>
      <Section label="Allows" kind="policies" count={count || undefined} data-allows="">
        {count === 0 ? (
          <Empty>{none}</Empty>
        ) : (
          <div className="space-y-1.5 text-body leading-relaxed">{allows}</div>
        )}
      </Section>
    </Page>
  )
}

function RoleCard({
  bundle,
  graph,
  role,
}: {
  bundle: StudioSchemaBundle
  graph: RoleGraph
  role: RoleNode
}) {
  const domainId = bundle.domainId
  const { policies, sites } = allowsOf(bundle, role.path)
  const constant = role.own ? `constant.${role.name}` : undefined
  const description = role.own
    ? constantsOf(bundle).byId.get(`constant.${role.name}`)?.description
    : undefined
  const word = role.kind === 'role' ? 'Role' : 'Identity'
  // its members as its lines name them: the Domain and Identities hold it, Roles include it
  const holders = role.heldBy.filter((member) => memberVerb(graph, member) === 'holds')
  const including = role.heldBy.filter((member) => memberVerb(graph, member) === 'includes')
  return (
    <Requirement
      domainId={domainId}
      data-role-page={role.id}
      title={
        <Title
          kicker={role.own ? word : `${word} · ${domainName(role.origin)}`}
          name={role.label}
          icon={
            role.own ? (
              role.kind === 'role' ? (
                <KeyRound className={TONE_TEXT.who} />
              ) : (
                <IdentityMark />
              )
            ) : (
              <DomainIcon origin={role.origin} />
            )
          }
          {...(description ? { description } : {})}
          brief
          domainId={domainId}
          anchor={role.id}
        />
      }
      facts={
        <>
          {role.bound && (holders.length > 0 || including.length === 0) && (
            <Fact label="Held by">
              <Holders holders={holders} graph={graph} domainId={domainId} none="No member" />
            </Fact>
          )}
          {including.length > 0 && (
            <Fact label="Included by">
              <Holders holders={including} graph={graph} domainId={domainId} />
            </Fact>
          )}
          {role.includes.length > 0 && (
            <Fact label={role.kind === 'role' ? 'Includes' : 'Holds'}>
              <Roles ids={role.includes} graph={graph} domainId={domainId} />
            </Fact>
          )}
          {role.grantedBy.length > 0 && (
            <Fact label="Granted by">
              <Holders holders={role.grantedBy} graph={graph} domainId={domainId} />
            </Fact>
          )}
          {role.grants.length > 0 && (
            <Fact label="Grants">
              <Roles ids={role.grants} graph={graph} domainId={domainId} />
            </Fact>
          )}
          {constant && (
            <Fact label="Node">
              <ConstantChip id={constant} label={role.label} domainId={domainId} />
            </Fact>
          )}
        </>
      }
      count={policies.length + sites.length}
      none={`No rule of ${domainName(bundle.ir?.domain ?? '')} checks it.`}
      allows={
        <>
          {policies.length > 0 && (
            <p data-role-policies="">
              <Joined
                limit={8}
                items={policies.map((policy) => (
                  <Link
                    key={policy.key}
                    target={policy.target}
                    domainId={domainId}
                    title={`Open ${policy.name}`}
                  >
                    {policy.name}
                  </Link>
                ))}
              />
            </p>
          )}
          {sites.length > 0 && (
            <p data-role-sites="">
              <span className="text-muted-foreground">On </span>
              <Places sites={sites} domainId={domainId} />
            </p>
          )}
        </>
      }
    />
  )
}

/** The installed Domain as a holder: the Roles it holds, those it may grant, the scopes it holds. */
function HolderPage({
  bundle,
  graph,
  home,
}: {
  bundle: StudioSchemaBundle
  graph: RoleGraph
  home: string
}) {
  const domainId = bundle.domainId
  const svg = domainIconOf(bundle)
  const requirements = requirementsOf(bundle)
  const scopes =
    requirements?.status === 'declared' ? scopeEntriesOf(bundle, requirements.scopes) : []
  return (
    <Page domainId={domainId} data-inspector-lens="rules" data-role-page={DOMAIN_HOLDER}>
      <Title
        kicker="This Domain, installed"
        name={domainName(home)}
        icon={<DomainIcon origin={home} {...(svg ? { svg } : {})} />}
        domainId={domainId}
        anchor={DOMAIN_HOLDER}
      />
      <div className="space-y-1.5">
        {graph.domainHolds.length > 0 && (
          <Fact label="Holds">
            <Roles ids={graph.domainHolds} graph={graph} domainId={domainId} />
          </Fact>
        )}
        {graph.domainGrants.length > 0 && (
          <Fact label="Grants">
            <Roles ids={graph.domainGrants} graph={graph} domainId={domainId} />
          </Fact>
        )}
        {scopes.length > 0 && (
          <Fact label="Scopes">
            <Joined
              limit={6}
              items={scopes.map((scope) => (
                <ScopeLink key={scope.id} scope={scope} domainId={domainId} />
              ))}
            />
          </Fact>
        )}
      </div>
    </Page>
  )
}

/**
 * A scope: held by the installed Domain, on a Class or a callable, it allows the Domain, acting
 * for a caller, past the rule of each operation it holds there.
 */
function ScopePage({ bundle, id }: { bundle: StudioSchemaBundle; id: string }) {
  const domainId = bundle.domainId
  const scope = scopeOf(bundle, id)
  if (!scope)
    return (
      <Page domainId={domainId} data-inspector-lens="rules">
        <Empty>{domainName(bundle.ir?.domain ?? '')} asks no such scope.</Empty>
      </Page>
    )
  const where = scope.origin ? domainName(scope.origin) : undefined
  const checks = scopeChecks(bundle, scope)
  return (
    <Requirement
      domainId={domainId}
      data-scope-page={id}
      title={
        <Title
          kicker={where ? `Scope · ${where}` : 'Scope'}
          name={scope.label}
          {...(scope.origin ? { icon: <DomainIcon origin={scope.origin} /> } : {})}
          domainId={domainId}
          anchor={id}
        />
      }
      facts={
        <>
          <Fact label="Held by">
            <Holders
              holders={[{ kind: 'domain' }]}
              graph={roleGraphOf(bundle)}
              domainId={domainId}
            />
          </Fact>
          <Fact label="On">
            <span data-scope-on={scope.target ?? ''}>
              <Link {...(scope.target ? { target: scope.target } : {})} domainId={domainId}>
                {scope.label}
              </Link>
              {where && <span className="text-muted-foreground"> · {where}</span>}
            </span>
          </Fact>
          {!scope.target && (
            <Empty>
              {scope.kind === 'call'
                ? `Studio reads only the name of ${where ? `${where}’s` : 'this'} function.`
                : 'The Schema does not import this Class.'}
            </Empty>
          )}
        </>
      }
      count={checks.length}
      none={`${domainName(bundle.ir?.domain ?? '')} holds no operation on it.`}
      allows={checks.map(({ op, site }) => {
        // the Domain's own rule there where it is one, else what it is on
        const opens = site ?? scope.target
        return (
          <p key={op} data-scope-check={op} className="flex items-center gap-2">
            <OpMarks ops={[op]} held />
            <Link {...(opens ? { target: opens } : {})} domainId={domainId}>
              {`${scope.label}.${op}`}
            </Link>
          </p>
        )
      })}
    />
  )
}

/** A scope by what it is on, another Domain's with that Domain quietly after it. */
function ScopeLink({ scope, domainId }: { scope: ScopeEntry; domainId: string }) {
  return (
    <span className="whitespace-nowrap" data-scope-link={scope.id}>
      <Link target={scope.id} domainId={domainId}>
        {scope.label}
      </Link>
      {scope.origin && <span className="text-muted-foreground"> · {domainName(scope.origin)}</span>}
    </span>
  )
}

function Holders({
  holders,
  graph,
  domainId,
  none,
}: {
  holders: readonly GraphHolder[]
  graph: RoleGraph
  domainId: string
  none?: string
}) {
  if (holders.length === 0) return <span className="text-muted-foreground">{none ?? 'None'}</span>
  return (
    <Joined
      limit={6}
      items={holders.map((holder) =>
        holder.kind === 'domain' ? (
          <Link key={DOMAIN_HOLDER} target={DOMAIN_HOLDER} domainId={domainId}>
            this Domain
          </Link>
        ) : (
          <RoleLink key={holder.id} id={holder.id} graph={graph} domainId={domainId} />
        ),
      )}
    />
  )
}

function Roles({
  ids,
  graph,
  domainId,
}: {
  ids: readonly string[]
  graph: RoleGraph
  domainId: string
}) {
  return (
    <Joined
      limit={6}
      items={ids.map((id) => (
        <RoleLink key={id} id={id} graph={graph} domainId={domainId} />
      ))}
    />
  )
}

/**
 * A Role by its name after its key, as a rule's reading names it; another Domain's with that
 * Domain quietly after it. An Identity, by its name alone.
 */
function RoleLink({ id, graph, domainId }: { id: string; graph: RoleGraph; domainId: string }) {
  const role = graph.byId.get(id)
  if (!role) return <span>{id}</span>
  return (
    <span className="whitespace-nowrap" data-role-link={id}>
      {role.kind === 'role' && (
        <KeyRound
          aria-hidden
          className="mr-1 inline size-[0.85em] align-[-0.05em] text-muted-foreground"
        />
      )}
      <Link target={id} domainId={domainId}>
        {role.label}
      </Link>
      {!role.own && <span className="text-muted-foreground"> · {domainName(role.origin)}</span>}
    </span>
  )
}

/** The places whose own rule names it, a Class's or relationship's slots said together. */
function Places({ sites, domainId }: { sites: readonly RuleSite[]; domainId: string }) {
  const groups = new Map<string, RuleSite[]>()
  for (const site of sites) {
    const key =
      site.on.kind === 'class' || site.on.kind === 'relationship' ? site.on.target : site.id
    groups.set(key, [...(groups.get(key) ?? []), site])
  }
  const items: ReactNode[] = [...groups.values()].map((group) => {
    const site = group[0]!
    const { on } = site
    if (on.kind !== 'class' && on.kind !== 'relationship')
      return (
        <Link key={site.id} target={site.id} domainId={domainId}>
          {siteLabel(site)}
        </Link>
      )
    return (
      <span key={site.id}>
        <Link target={site.id} domainId={domainId}>
          {on.name}
        </Link>
        <span className="text-muted-foreground">
          {' '}
          ({group.map((each) => each.slot).join(', ')})
        </span>
      </span>
    )
  })
  return <Joined limit={8} items={items} />
}
