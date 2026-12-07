/**
 * A constant as the Inspector reads it, the same under every lens: a Node the Domain ships with
 * its Schema. Its Class and its code under the title, the values it is installed with as a small
 * table, the Edges the Domain ships to and from it as sentences. Read only: it changes with the
 * code.
 */
import type { StudioSchemaBundle } from '@shared/contracts/schema'

import type { InspectorTarget } from './target'

import { PropertyTable } from '../data/property-table'
import { type ConstantEnd, constantsOf, linksOfConstant } from '../schema/constants'
import { CodeButton, useCodeOpener } from './code'
import { ConstantGlyph } from './marks'
import { ClassName, Empty, Fact, Fold, Link, Meta, Page, Section, Title } from './parts'
import { classLink } from './structure'

export function ConstantPage({
  bundle,
  target,
}: {
  bundle: StudioSchemaBundle
  target: Extract<InspectorTarget, { kind: 'constant' }>
}) {
  const { constant } = target
  const domainId = bundle.domainId
  const span = bundle.overlay.sourceSpans[constant.id]
  const code = useCodeOpener() !== undefined
  const links = linksOfConstant(bundle, constant.id)
  // its description reads under its name: not said twice
  const values =
    constant.description === undefined
      ? constant.values
      : constant.values.filter((line) => line.depth > 0 || line.label !== 'description')
  return (
    <Page
      domainId={domainId}
      data-comment-outline-inset=""
      data-inspector-constant={constant.id}
      data-anchor-ref={constant.id}
      data-anchor-excerpt={constant.label}
      data-commentable=""
    >
      <Title
        kicker="Constant"
        name={constant.label}
        icon={<ConstantGlyph />}
        {...(constant.description === undefined ? {} : { description: constant.description })}
        domainId={domainId}
        anchor={constant.id}
        {...(span === undefined ? {} : { file: span.file })}
      />
      <div className="-mt-3 space-y-1.5" data-constant-facts="">
        <Fact label="Class">
          <ClassName link={classLink(bundle, constant.classRef)} domainId={domainId} />
        </Fact>
        {code && span !== undefined && (
          <Fact label="Code">
            <CodeButton
              place={{
                file: span.file,
                line: span.startLine,
                endLine: span.endLine,
                title: constant.label,
              }}
            />
          </Fact>
        )}
      </div>
      {values.length > 0 && (
        <Section
          label="Values"
          kind="properties"
          count={values.filter((line) => line.depth === 0).length}
        >
          <PropertyTable lines={values} />
        </Section>
      )}
      {links.length > 0 && (
        <Section label="Links" kind="relationships" count={links.length}>
          <Fold
            items={links}
            render={({ link, outgoing, other }) => (
              <div key={link.id} data-constant-link={link.id} className="text-body leading-relaxed">
                <span className="[overflow-wrap:anywhere]">
                  {outgoing ? (
                    <Self label={constant.label} />
                  ) : (
                    <EndName end={other} bundle={bundle} />
                  )}{' '}
                  <Link
                    target={link.relationTarget}
                    domainId={domainId}
                    className="font-normal text-muted-foreground decoration-transparent hover:text-foreground"
                  >
                    {link.name}
                  </Link>{' '}
                  {outgoing ? (
                    <EndName end={other} bundle={bundle} />
                  ) : (
                    <Self label={constant.label} />
                  )}
                </span>
                {link.values.length > 0 && (
                  <Meta>
                    {link.values
                      .filter((line) => line.depth === 0)
                      .map((line) => `${line.label}: ${line.value}`)
                      .join(' · ')}
                  </Meta>
                )}
              </div>
            )}
          />
        </Section>
      )}
      {values.length === 0 && links.length === 0 && (
        <Empty>It holds no value and ships no Edge.</Empty>
      )}
    </Page>
  )
}

/** The constant itself in a sentence about it: said, not linked. */
const Self = ({ label }: { label: string }) => (
  <span className="text-muted-foreground">{label}</span>
)

/** The other end of a shipped Edge: a constant by its name and diamond, else what it names. */
function EndName({ end, bundle }: { end: ConstantEnd; bundle: StudioSchemaBundle }) {
  if (end.kind === 'other')
    return (
      <Link target={end.target} domainId={bundle.domainId}>
        {end.label}
      </Link>
    )
  const constant = constantsOf(bundle).byId.get(end.id)
  return (
    <span className="whitespace-nowrap">
      <ConstantGlyph className="mr-[0.3em] inline-block align-[-0.15em]" />
      <Link target={end.id} domainId={bundle.domainId}>
        {constant?.label ?? end.id}
      </Link>
    </span>
  )
}
