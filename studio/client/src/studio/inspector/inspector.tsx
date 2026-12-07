/**
 * The Inspector: one page whose content is a function of the selection and the lens. The title
 * block is the selection's, the same under every lens; the body answers the lens's question
 * about it; the foot offers the other questions, each with what makes it worth asking. A
 * change of lens keeps the selection: it is another question about the same thing. A View has
 * one page under every lens: what it is, what its code reaches, and how to open it.
 */
import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { noCodeOf } from '@shared/contracts/source'
import { MousePointerClick, PenLine, Plug, Search } from 'lucide-react'
import { type ReactNode, useCallback, useContext, useMemo } from 'react'

import { EmptyState } from '@/components/studio-kit'
import { FUNCTION_KIND_WORDS } from '@/lib/callable'
import { useUI } from '@/lib/store'

import type { CallableLink } from './behavior'

import { GLYPHS } from '../canvas/glyphs'
import { originShort } from '../lenses/structure'
import { rulesOf } from '../rules/model'
import { constantsOfClass } from '../schema/constants'
import { integrationWords } from '../schema/integrations'
import { StateChip } from '../state-chip'
import { shownIn } from '../states'
import { type Behavior, behaviorOf } from './behavior'
import {
  ClassBehaviorView,
  DefinitionBehaviorView,
  DefinitionFacts,
  FunctionBehaviorView,
  FunctionFacts,
  IntegrationBehaviorView,
  IntegrationFacts,
} from './behavior-view'
import { definitionName } from './calls'
import { CodeProvider } from './code'
import { codeMarksOf } from './code-marks'
import { ConstantPage } from './constant-view'
import { IntegrationMark } from './integration-call'
import { ClassGlyph } from './marks'
import { InspectorPlaceContext, LensSwitches, openTarget, Page, Section, Title } from './parts'
import { RulesView } from './rules-view'
import { classLink, holdsOf, structureOf } from './structure'
import { StructureView } from './structure-view'
import { switchesOf } from './switches'
import { anchorOf, type InspectorTarget, targetOf } from './target'
import { TriggerPage } from './trigger-view'
import { PageDetail, ViewPage, ViewsBody } from './views-view'
import { NO_TERMS, termsOf } from './words'

interface InspectorProps {
  bundle: StudioSchemaBundle
  selected?: string
  /** what heads the page when it reads a Domain drawn beside the open one: that Domain's name */
  beside?: ReactNode
}

/** The page about a selection, with its Domain's code a click away where it can be read. */
export function Inspector(props: InspectorProps) {
  const { bundle } = props
  const domain = bundle.ir === null ? undefined : originShort(bundle.ir.domain)
  const place = useContext(InspectorPlaceContext)
  const marks = useMemo(() => codeMarksOf(bundle, domain), [bundle, domain])
  const go = useCallback(
    (target: string) => (place?.open ?? openTarget)(target, bundle.domainId),
    [place, bundle.domainId],
  )
  return (
    <CodeProvider
      domainId={bundle.domainId}
      {...(domain === undefined ? {} : { domain })}
      readable={bundle.ir !== null && noCodeOf(bundle) === undefined}
      marks={marks}
      go={go}
    >
      <InspectorPage {...props} />
    </CodeProvider>
  )
}

function InspectorPage({ bundle, selected, beside }: InspectorProps) {
  const lens = useUI((state) => state.lens)
  const rules = rulesOf(bundle)
  const terms = useMemo(
    () => (rules.catalogue === undefined ? NO_TERMS : termsOf(rules.catalogue)),
    [rules],
  )
  const target = useMemo(
    () => (selected === undefined ? undefined : targetOf(bundle, selected)),
    [bundle, selected],
  )
  const structure = useMemo(
    () => (target?.kind === 'class' ? structureOf(bundle, target.ref, terms) : undefined),
    [bundle, target, terms],
  )
  const behavior = useMemo(
    () => (target === undefined ? undefined : behaviorOf(bundle, target, terms)),
    [bundle, target, terms],
  )
  const switches = useMemo(
    () => (target === undefined ? [] : switchesOf(bundle, target, rules, lens, terms)),
    [bundle, target, rules, lens, terms],
  )
  const domainId = bundle.domainId

  if (bundle.ir === null || target === undefined)
    return (
      <div data-inspector="" className="flex h-full items-center justify-center px-6">
        <EmptyState
          icon={<MousePointerClick />}
          title="Nothing selected"
          hint="Pick a Class, relationship or function on the canvas to read it here."
        />
      </div>
    )
  if (target.kind === 'missing')
    return (
      <div data-inspector="" className="flex h-full items-center justify-center px-6">
        <EmptyState title="Not in this Schema" hint="It may have been renamed or removed." />
      </div>
    )
  if (target.kind === 'view') return <ViewPage bundle={bundle} slug={target.slug} />
  if (target.kind === 'page')
    return <PageDetail bundle={bundle} slug={target.slug} page={target.page} />
  if (target.kind === 'trigger') return <TriggerPage bundle={bundle} target={target} />
  if (target.kind === 'constant') return <ConstantPage bundle={bundle} target={target} />

  const heading = headingOf(bundle, target, structure, behavior)
  const users = usersOf(behavior)
  return (
    <Page
      domainId={domainId}
      data-comment-outline-inset=""
      data-inspector-lens={lens}
      data-anchor-ref={anchorOf(target)}
      data-anchor-excerpt={heading.name}
      data-commentable=""
    >
      {beside}
      <Title
        kicker={heading.kicker}
        name={heading.name}
        icon={heading.icon}
        {...(heading.mark === undefined ? {} : { mark: heading.mark })}
        {...(heading.description === undefined ? {} : { description: heading.description })}
        domainId={domainId}
        anchor={anchorOf(target)}
        {...(heading.file === undefined ? {} : { file: heading.file })}
        brief={heading.brief === true}
      />
      {behavior?.kind === 'function' && <FunctionFacts behavior={behavior} domainId={domainId} />}
      {behavior?.kind === 'definition' && (
        <DefinitionFacts behavior={behavior} domainId={domainId} />
      )}
      {behavior?.kind === 'integration' && <IntegrationFacts behavior={behavior} />}
      {lens === 'structure' ? (
        structure !== undefined ? (
          <StructureView
            structure={structure}
            holds={holdsOf(rules, target.id)}
            constants={constantsOfClass(bundle, target.id)}
            domainId={domainId}
          />
        ) : (
          <Section label="Structure">
            <StateChip state={shownIn('behavior')} />
          </Section>
        )
      ) : lens === 'behavior' ? (
        <BehaviorBody behavior={behavior} domainId={domainId} />
      ) : lens === 'views' ? (
        <ViewsBody bundle={bundle} target={target} />
      ) : (
        <RulesView
          bundle={bundle}
          target={target}
          rules={rules}
          users={users}
          domainId={domainId}
        />
      )}
      <LensSwitches switches={switches} />
    </Page>
  )
}

function BehaviorBody({
  behavior,
  domainId,
}: {
  behavior: Behavior | undefined
  domainId: string
}) {
  switch (behavior?.kind) {
    case 'class':
      return <ClassBehaviorView behavior={behavior} domainId={domainId} />
    case 'function':
      return <FunctionBehaviorView behavior={behavior} domainId={domainId} />
    case 'definition':
      return <DefinitionBehaviorView behavior={behavior} domainId={domainId} />
    case 'integration':
      return <IntegrationBehaviorView behavior={behavior} domainId={domainId} />
    default:
      return null
  }
}

/** The functions that reach a mutation, query or Integration: whose call rules decide who may. */
function usersOf(behavior: Behavior | undefined): CallableLink[] {
  if (behavior?.kind === 'definition') return [...behavior.usedBy]
  if (behavior?.kind === 'integration')
    return [
      ...new Map(
        behavior.operations.flatMap((operation) => operation.users).map((each) => [each.key, each]),
      ).values(),
    ]
  return []
}

interface Heading {
  readonly kicker: ReactNode
  readonly name: string
  readonly icon: ReactNode
  /** a tile of its own in the icon's place: an Integration's Provider's mark */
  readonly mark?: ReactNode
  readonly description?: string
  readonly file?: string
  /** its description's first sentence alone at rest */
  readonly brief?: boolean
}

function headingOf(
  bundle: StudioSchemaBundle,
  target: Exclude<InspectorTarget, { kind: 'missing' | 'view' | 'page' | 'trigger' | 'constant' }>,
  structure: ReturnType<typeof structureOf>,
  behavior: Behavior | undefined,
): Heading {
  switch (target.kind) {
    case 'class': {
      const relationship = structure?.kind === 'relationship'
      // Under the name, only what the name and icon do not say: that it is a relationship or
      // an identity, a module named otherwise than it, the Domain it is another's.
      const kind = relationship
        ? 'Relationship'
        : structure?.roles.includes('identity')
          ? 'Identity'
          : undefined
      const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
      const module =
        structure?.module !== undefined && plain(structure.module) !== plain(target.ref.name)
          ? structure.module
          : undefined
      return {
        kicker: [kind, module, structure?.domain].filter((each) => each !== undefined).join(' · '),
        name: target.ref.name,
        icon: <ClassGlyph link={classLink(bundle, target.ref)} />,
        ...(structure?.description === undefined ? {} : { description: structure.description }),
        ...(structure?.file === undefined ? {} : { file: structure.file }),
      }
    }
    case 'function': {
      const fn = behavior?.kind === 'function' ? behavior : undefined
      const kind = fn?.runsAs
      // its kind's mark, the one its card and Index row wear; none where nothing tells its kind
      const KindGlyph = kind === undefined ? undefined : GLYPHS[kind]
      const name = fn?.foreign?.name ?? target.key
      return {
        kicker: [
          // `Comment.delete` already says whose Method it is
          target.owner === undefined
            ? 'Function'
            : name.startsWith(`${target.owner}.`)
              ? 'Method'
              : `Method of ${target.owner}`,
          fn?.foreign?.domain,
          kind === undefined
            ? target.abstract
              ? 'Contract'
              : undefined
            : FUNCTION_KIND_WORDS[kind],
        ]
          .filter((each) => each !== undefined)
          .join(' · '),
        name,
        icon: KindGlyph && <KindGlyph />,
        ...(fn?.description === undefined ? {} : { description: fn.description }),
        ...(fn?.source === undefined ? {} : { file: fn.source.file }),
      }
    }
    case 'definition':
      return {
        kicker: target.definition.kind === 'query' ? 'Query' : 'Mutation',
        // its plain name: its id shows in its code alone
        name: definitionName(
          target.definition.id,
          bundle.ir === null ? undefined : originShort(bundle.ir.domain),
        ),
        icon: target.definition.kind === 'query' ? <Search /> : <PenLine />,
        ...(target.definition.doc === undefined ? {} : { description: target.definition.doc }),
        file: target.definition.file,
      }
    case 'integration': {
      // who backs it, by its mark and name, then the contract it is, quieter: `GitHub`,
      // `Git repository`; its contract, then `provider unknown`, where none is declared
      const words = integrationWords(target.integration.key, target.integration)
      return {
        kicker: (
          <span
            data-provider={words.provider.known ? words.provider.name : ''}
            title={words.provider.title}
          >
            {words.subtitle}
          </span>
        ),
        name: words.title,
        icon: <Plug />,
        mark: <IntegrationMark provider={words.provider} size={36} />,
        ...(target.integration.doc === undefined ? {} : { description: target.integration.doc }),
        brief: true,
        ...(target.integration.file === undefined ? {} : { file: target.integration.file }),
      }
    }
  }
  return { kicker: '', name: bundle.domainId, icon: null }
}
