import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { isReadOnlyDomainId } from '@shared/contracts/project'
import { publicationOf } from '@shared/contracts/versions'
import { parseSchemaRefKey } from '@shared/schema/identity'
import { Database, ShieldCheck } from 'lucide-react'

import { EmptyState } from '@/components/studio-kit'
import { useBundle, useSchemaDomains } from '@/lib/hooks'
import { useUI } from '@/lib/store'
import { LIVE_CLOSED } from '@/studio/bar/domain-tabs'
import { carryToDataset } from '@/studio/data/carry'
import { CodeButton, codePlaceOf, useCodeOpener } from '@/studio/inspector/code'
import { DomainCode } from '@/studio/inspector/domain-code'
import { Fact, LensSwitches, Page, Section, Title } from '@/studio/inspector/parts'
import { type LensSwitch } from '@/studio/inspector/switches'
import { useProjectView } from '@/studio/project/store'
import { type PolicyRule, policyRuleOf, rulesOf } from '@/studio/rules/model'
import { PolicyRuleCard, UnreadNote } from '@/studio/rules/rule-view'
import { StateChip } from '@/studio/state-chip'
import { shownIn } from '@/studio/states'

import { originLabel } from './inspector/model'

/**
 * Policy panels also work when their domain is not drawn on the canvas: a Policy is read from
 * the workspace Domain that declares it. A Publication is read from its own bundle, whatever the
 * Policy's origin: it carries the very Schemas it is built against, and the workspace's copy of
 * its origin is another version.
 */
export function SchemaPolicyDetail({
  domainId,
  policyKey,
}: {
  domainId: string
  policyKey: string
}) {
  const ref = parseSchemaRefKey(policyKey)
  const { data: workspace } = useSchemaDomains()
  const ownerId = publicationOf(domainId)
    ? domainId
    : (workspace?.find((domain) => domain.origin === ref?.origin)?.id ?? domainId)
  const { data: bundle, isLoading } = useBundle(ownerId)
  if (isLoading) return <div className="p-5 text-name text-muted-foreground">Loading policy…</div>
  if (!bundle?.ir)
    return (
      <div className="p-5">
        <EmptyState title="Policy unavailable" hint={ref?.name ?? policyKey} />
      </div>
    )
  return (
    <DomainCode bundle={bundle}>
      <PolicyDetail bundle={bundle} policyKey={policyKey} />
    </DomainCode>
  )
}

/**
 * A Policy's page in the Inspector. Under Rules, its card: the rule in words or as a Figure,
 * where it sits, what it checks and what checks it. Under the other lenses, what it is and the
 * switch to Rules: a Policy adds nothing to what exists or to what happens.
 */
function PolicyDetail({ bundle, policyKey }: { bundle: StudioSchemaBundle; policyKey: string }) {
  const lens = useUI((state) => state.lens)
  const readerDomainId = useUI((state) => state.readerDomainId)
  const live = useProjectView((state) => state.mode === 'live')
  const readable = useCodeOpener() !== undefined
  const rules = rulesOf(bundle)
  const key = policyKey.includes(':policy.')
    ? policyKey
    : `${rules.origin ?? bundle.ir?.domain}:policy.${policyKey}`
  const policy = policyRuleOf(rules, key)
  if (!policy && !rules.unread)
    return (
      <div className="p-5">
        <EmptyState
          title="Policy unavailable"
          hint="This policy’s declaration is not available in this domain."
        />
      </div>
    )
  const name = policy?.name ?? parseSchemaRefKey(key)?.name ?? policyKey
  const origin = policy?.origin ?? parseSchemaRefKey(key)?.origin
  const switches: LensSwitch[] =
    lens === 'rules' || policy === undefined ? [] : [{ lens: 'rules', text: policyWords(policy) }]
  // The code of the bundle's own Policies, where it is read (Build): another Domain's is in its own.
  const span =
    readable && origin !== undefined && origin === rules.origin
      ? bundle.overlay.sourceSpans[`policy.${name}`]
      : undefined
  return (
    <Page domainId={bundle.domainId} data-inspector-lens={lens} data-policy-detail="">
      <Title
        kicker={`Policy · ${originLabel(origin)}`}
        name={name}
        icon={<ShieldCheck />}
        {...(policy?.description === undefined ? {} : { description: policy.description })}
        domainId={bundle.domainId}
        anchor={`policy.${key}`}
      >
        {span !== undefined && (
          <Fact label="Code">
            <CodeButton place={codePlaceOf(span, name)} />
          </Fact>
        )}
      </Title>
      {lens !== 'rules' ? (
        <Section label={lens === 'structure' ? 'Structure' : 'Behavior'}>
          <StateChip state={shownIn('rules')} />
        </Section>
      ) : policy ? (
        <PolicyRuleCard rules={rules} policy={policy} />
      ) : (
        <UnreadNote unread={rules.unread!} />
      )}
      {/* The Data level reads the Domain shown, in Live; the Kernel and a Publication carry no
          dataset. Live off, the way stays in sight, closed, and says why. */}
      {lens === 'rules' &&
        policy !== undefined &&
        readerDomainId !== undefined &&
        !isReadOnlyDomainId(readerDomainId) && (
          <span className="inline-flex" title={live ? undefined : LIVE_CLOSED}>
            <button
              type="button"
              data-policy-on-dataset={policy.target}
              disabled={!live}
              onClick={() => void carryToDataset(readerDomainId, policy.target, policy.name)}
              className="inline-flex items-center gap-1.5 rounded-sm text-label font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default disabled:text-muted-foreground/60"
            >
              <Database className="h-3.5 w-3.5" /> What it admits on a dataset
            </button>
          </span>
        )}
      <LensSwitches switches={switches} />
    </Page>
  )
}

/** What the Rules lens has to say of a Policy: where it sits and what it checks. */
function policyWords(policy: PolicyRule): string {
  const sits = policy.sitsOn.length
  const checks = policy.policies.length
  const parts = [
    sits === 0
      ? 'It sits on nothing'
      : `It sits on ${sits} ${sits === 1 ? 'slot or callable' : 'slots and callables'}`,
    ...(checks === 0 ? [] : [`checks ${checks} ${checks === 1 ? 'Policy' : 'Policies'}`]),
  ]
  return `${parts.join(' and ')}; read what it says`
}
