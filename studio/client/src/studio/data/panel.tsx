/**
 * The Data level's panel: the selection read in sentences. A Node reads its Class, its properties
 * as a small table, its Edges as sentences and what points at it; an Edge reads its relationship
 * and ends; a region lists its Nodes as a table; a link that gathers Edges lists them.
 */

import { type ReactNode, useMemo } from 'react'

import type { DataScene } from './project'

import { FileValue } from '../file-value'
import { ClassGlyph, ConstantGlyph } from '../inspector/marks'
import { ClassName, Empty, Fact, Fold, Link, Meta, Page, Section, Title } from '../inspector/parts'
import { originShort } from '../project/words'
import { classLinkOf, NODES_SECTION, relationshipLinkOf } from './marks'
import {
  type DataEdge,
  type DataModel,
  type DataNode,
  type PropertyLine,
  classLabel,
  edgeId,
  endLabel,
  indexOfEdgeId,
  nodeId,
  outsideId,
  pathOfNodeId,
} from './model'
import { isGathered, isStandIn, regionOfStandIn } from './project'
import { type FileLine, PropertyTable } from './property-table'

interface DataPanelProps {
  domainId: string
  model: DataModel
  projection: DataScene
  selected: string
  /** save the file a Node holds, where its bytes can be read */
  saveFile?: (node: DataNode, line: FileLine) => Promise<void>
  onSelect: (id: string | undefined) => void
}

/** How many rows a table shows before the rest fold behind a count. */
const TABLE_ROWS = 50

export function DataPanel(props: DataPanelProps) {
  const { selected, model } = props
  const path = pathOfNodeId(selected)
  const edgeIndex = indexOfEdgeId(selected)
  let page: ReactNode
  if (path !== undefined && model.nodes.has(path))
    page = <NodePage {...props} node={model.nodes.get(path)!} />
  else if (edgeIndex !== undefined && model.edgeAt.has(edgeIndex))
    page = <EdgePage {...props} edge={model.edgeAt.get(edgeIndex)!} />
  else if (isStandIn(selected) && model.classByTarget.has(regionOfStandIn(selected)))
    page = (
      <ClassPage
        {...props}
        target={regionOfStandIn(selected)}
        held={props.projection.held.get(selected)}
      />
    )
  else if (model.classByTarget.has(selected)) page = <ClassPage {...props} target={selected} />
  else if (isGathered(selected) && props.projection.edgesOf.has(selected))
    page = <GatheredPage {...props} link={selected} />
  else if (selected.startsWith('outside.') && model.outside.has(selected.slice('outside.'.length)))
    page = <EndPage {...props} path={selected.slice('outside.'.length)} />
  else return null
  // Each selection reads from its top.
  return (
    <Page key={selected} domainId={props.domainId} data-data-panel="">
      {page}
    </Page>
  )
}

// ── shared parts ──

/** A Node, an end or an Edge named as a button that selects it on the map. */
function Pick({
  id,
  children,
  onSelect,
}: {
  id: string
  children: ReactNode
  onSelect: (id: string) => void
}) {
  return (
    <button
      type="button"
      data-data-pick={id}
      onClick={(event) => {
        event.stopPropagation()
        onSelect(id)
      }}
      className="inline rounded-sm text-left font-medium underline decoration-foreground/20 underline-offset-[3px] transition-colors hover:decoration-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      {children}
    </button>
  )
}

const pickIdOf = (model: DataModel, path: string) =>
  model.outside.has(path) ? outsideId(path) : nodeId(path)

/** A Node's value in its Class's table: a file as a file, anything else as written. */
function ColumnValue({ line }: { line: PropertyLine | undefined }) {
  if (line === undefined) return '—'
  if (line.file) return <FileValue file={line.file} className="font-sans" />
  return line.value
}

/** A Node or an end named as a button that selects it, its Class's icon in its hue before it. */
function EndPick({ props, path, label }: { props: DataPanelProps; path: string; label?: string }) {
  const cls = props.model.classOf.get(path)
  return (
    <span className="whitespace-nowrap">
      {cls && (
        <ClassGlyph link={classLinkOf(cls)} className="mr-[0.3em] inline-block align-[-0.15em]" />
      )}
      <Pick id={pickIdOf(props.model, path)} onSelect={props.onSelect}>
        {label ?? endLabel(props.model, path)}
      </Pick>
    </span>
  )
}

/** The Edges of a Node said from it: each Edge a sentence whose other end selects it. */
function EdgeLines({
  props,
  edges,
  from,
}: {
  props: DataPanelProps
  edges: readonly DataEdge[]
  from: 'source' | 'target'
}) {
  const { model } = props
  return (
    <Fold
      items={edges}
      limit={8}
      render={(edge) => {
        const otherPath = from === 'source' ? edge.to : edge.from
        return (
          <div key={edge.id} data-data-edge={edge.id} className="text-body leading-relaxed">
            {from === 'source' ? 'Points at ' : ''}
            <EndPick props={props} path={otherPath} label={endLabel(model, otherPath)} />{' '}
            {from === 'source' ? 'by' : 'points at it by'}{' '}
            <ClassName link={relationshipLinkOf(edge)} domainId={props.domainId} text={edge.name} />
            .{' '}
            <Pick id={edge.id} onSelect={props.onSelect}>
              <span className="text-meta text-muted-foreground">Edge {edge.index}</span>
            </Pick>
          </div>
        )
      }}
    />
  )
}

// ── pages ──

function NodePage(props: DataPanelProps & { node: DataNode }) {
  const { node, model, domainId } = props
  const cls = model.classOf.get(node.path)!
  const outgoing = model.outgoing.get(node.path) ?? []
  const incoming = (model.incoming.get(node.path) ?? []).filter((edge) => edge.from !== node.path)
  return (
    <>
      <Title
        kicker={`Node · ${classLabel(cls)}`}
        name={node.label}
        icon={<ClassGlyph link={classLinkOf(cls)} />}
        domainId={domainId}
        anchor={node.id}
      >
        <div className="space-y-1">
          <Fact label="Class">
            <ClassName link={classLinkOf(cls)} domainId={domainId} />
          </Fact>
          {node.constant && (
            <Fact label="Constant">
              <span className="whitespace-nowrap" data-data-constant={node.constant.slug}>
                <ConstantGlyph className="mr-[0.3em] inline-block align-[-0.15em]" />
                <Link target={node.constant.id} domainId={domainId}>
                  {node.constant.slug}
                </Link>
              </span>
              <span className="text-muted-foreground">
                {' '}
                · comes with{' '}
                {node.constant.id === undefined ? originShort(node.constant.origin) : 'the Domain'}
              </span>
            </Fact>
          )}
        </div>
      </Title>
      <Section
        label="Properties"
        kind="properties"
        count={node.properties.filter((line) => line.depth === 0).length}
      >
        <PropertyTable
          lines={node.properties}
          {...(props.saveFile ? { saveFile: (line) => props.saveFile!(node, line) } : {})}
        />
      </Section>
      <Section label="Edges" kind="relationships" count={outgoing.length}>
        {outgoing.length === 0 ? (
          <Empty>It points at nothing.</Empty>
        ) : (
          <EdgeLines props={props} edges={outgoing} from="source" />
        )}
      </Section>
      <Section label="Pointed at by" kind="relationships" count={incoming.length}>
        {incoming.length === 0 ? (
          <Empty>Nothing points at it.</Empty>
        ) : (
          <EdgeLines props={props} edges={incoming} from="target" />
        )}
      </Section>
    </>
  )
}

function EdgePage(props: DataPanelProps & { edge: DataEdge }) {
  const { edge, model, domainId } = props
  const relationship = relationshipLinkOf(edge)
  return (
    <>
      <Title
        kicker="Edge"
        name={`${endLabel(model, edge.from)} → ${endLabel(model, edge.to)}`}
        icon={<ClassGlyph link={relationship} />}
        domainId={domainId}
        anchor={edge.id}
      >
        <div className="space-y-1">
          <Fact label="Relationship">
            <ClassName link={relationship} domainId={domainId} />
          </Fact>
          <Fact label="From">
            <EndPick props={props} path={edge.from} />
          </Fact>
          <Fact label="To">
            <EndPick props={props} path={edge.to} />
          </Fact>
        </div>
      </Title>
      <Section
        label="Properties"
        kind="properties"
        count={edge.properties.filter((line) => line.depth === 0).length}
      >
        <PropertyTable lines={edge.properties} />
      </Section>
    </>
  )
}

/** A region, or the card its Nodes past the bound stand behind: its Nodes as a table. */
function ClassPage(props: DataPanelProps & { target: string; held?: readonly string[] }) {
  const { model, target, held, domainId } = props
  const cls = model.classByTarget.get(target)!
  const paths = held ?? cls.nodes
  const rows = useMemo(() => paths.map((path) => model.nodes.get(path)!), [model, paths])
  const keys = useMemo(() => {
    // the properties most of its Nodes set, as columns: at most two
    const seen = new Map<string, { label: string; count: number }>()
    for (const node of rows)
      for (const line of node.properties)
        if (line.depth === 0) {
          const known = seen.get(line.key)
          seen.set(line.key, { label: line.label, count: (known?.count ?? 0) + 1 })
        }
    return [...seen]
      .filter(([, column]) => column.count * 2 >= rows.length)
      .slice(0, 2)
      .map(([key, column]) => ({ key, label: column.label }))
  }, [rows])
  const shown = rows.slice(0, TABLE_ROWS)
  return (
    <>
      <Title
        kicker={held ? `Nodes past the first ${cls.nodes.length - held.length}` : 'Class'}
        name={classLabel(cls)}
        icon={<ClassGlyph link={classLinkOf(cls)} />}
        domainId={domainId}
        anchor={cls.target}
      >
        <div className="space-y-1">
          <Fact label="Schema">
            <ClassName link={classLinkOf(cls)} domainId={domainId} />
          </Fact>
          <Fact label="Nodes">
            {held
              ? `${held.length} of its ${cls.nodes.length} Nodes stand behind this card.`
              : `${cls.nodes.length} in this graph.`}
          </Fact>
        </div>
      </Title>
      <Section
        label="Nodes"
        kind={NODES_SECTION}
        count={rows.length}
        hint={rows.length > TABLE_ROWS ? `first ${TABLE_ROWS}` : undefined}
      >
        <table data-data-table="" className="w-full table-fixed border-collapse text-body">
          <thead>
            <tr className="text-meta text-muted-foreground">
              <th className="pb-1 text-left font-normal">Node</th>
              {keys.map((column) => (
                <th
                  key={column.key}
                  className="truncate pb-1 text-left font-normal"
                  title={column.key}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((node) => (
              <tr key={node.path} className="border-t border-border/60 align-top">
                <td className="truncate py-1.5 pr-2">
                  <Pick id={node.id} onSelect={props.onSelect}>
                    {node.label}
                  </Pick>
                </td>
                {keys.map((column) => (
                  <td
                    key={column.key}
                    className="truncate py-1.5 pr-2 font-mono text-label text-foreground/80"
                  >
                    <ColumnValue line={node.properties.find((line) => line.key === column.key)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > TABLE_ROWS && (
          <Meta>{rows.length - TABLE_ROWS} more: search the Index for one by name or path.</Meta>
        )}
      </Section>
    </>
  )
}

/** A link that carries several Edges of one relationship: each listed. */
function GatheredPage(props: DataPanelProps & { link: string }) {
  const { model, link, projection, domainId } = props
  const indexes = projection.edgesOf.get(link) ?? []
  const edges = indexes.map((index) => model.edgeAt.get(index)!)
  const [first] = edges
  const fromClass = first ? model.classOf.get(first.from) : undefined
  const toClass = first ? model.classOf.get(first.to) : undefined
  return (
    <>
      <Title
        kicker="Edges"
        name={`${first?.name ?? ''} ×${edges.length}`}
        {...(first ? { icon: <ClassGlyph link={relationshipLinkOf(first)} /> } : {})}
        domainId={domainId}
        anchor={link}
      >
        <p className="text-body leading-relaxed text-muted-foreground">
          {edges.length} Edges of{' '}
          {first ? <ClassName link={relationshipLinkOf(first)} domainId={domainId} /> : null}
          {fromClass && (
            <>
              {' '}
              from <ClassName link={classLinkOf(fromClass)} domainId={domainId} />
            </>
          )}
          {toClass && (
            <>
              {' '}
              to <ClassName link={classLinkOf(toClass)} domainId={domainId} />
            </>
          )}{' '}
          travel as one link: open a region to draw each.
        </p>
      </Title>
      <Section label="Edges" kind="relationships" count={edges.length}>
        <Fold
          items={edges}
          limit={TABLE_ROWS}
          rows
          render={(edge) => (
            <div key={edge.id} className="py-1.5 text-body">
              <Pick id={edge.id} onSelect={props.onSelect}>
                {endLabel(model, edge.from)} → {endLabel(model, edge.to)}
              </Pick>
            </div>
          )}
        />
      </Section>
    </>
  )
}

/** An end an Edge names that the graph holds no Node for. */
function EndPage(props: DataPanelProps & { path: string }) {
  const { model, path, domainId } = props
  const end = model.outside.get(path)!
  const edges = [
    ...(model.outgoing.get(path) ?? []),
    ...(model.incoming.get(path) ?? []).filter((edge) => edge.from !== path),
  ]
  return (
    <>
      <Title
        kicker={end.kind === 'domain' ? 'The Domain' : 'Outside the graph'}
        name={end.label}
        domainId={domainId}
        anchor={end.id}
      >
        <p className="text-body leading-relaxed text-muted-foreground">
          {end.kind === 'domain'
            ? `The Domain itself, written ${path}: an Edge names it, and the graph holds no Node for it.`
            : `An Edge names ${path}, and the graph holds no Node at that path.`}
        </p>
      </Title>
      <Section label="Edges" kind="relationships" count={edges.length}>
        <Fold
          items={edges}
          limit={TABLE_ROWS}
          render={(edge) => (
            <div key={edge.id} className="text-body">
              <Pick id={edgeId(edge.index)} onSelect={props.onSelect}>
                {endLabel(model, edge.from)} —{edge.name}→ {endLabel(model, edge.to)}
              </Pick>
            </div>
          )}
        />
      </Section>
    </>
  )
}
