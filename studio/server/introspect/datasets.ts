/**
 * datasets.ts — the demo Datasets a project references from `astrale.config.ts`. A module that
 * declares a Draw (a Dataset generated at a size) is listed apart, read from its source.
 *
 * References are read STATICALLY from `defineProject` in the configuration (never executed), then each
 * module is extracted in its own Bun island (see dataset-extractor.ts) and projected into
 * the Node and Edge shape the Data level reads. Never throws: every failure is data.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import type {
  ReadFailure,
  StudioCoreEdge,
  StudioCoreNode,
  StudioDataset,
  StudioDatasetFailure,
  StudioDatasets,
  StudioSchemaBundle,
} from '../../shared/contracts/schema'
import type { DomainHandle } from '../domain/registry'

import { asJsonArray, asJsonRecord, asString, asStringArray } from '../../shared/json'
import { parseClassRefKey, parseSchemaRefKey, schemaRefKey } from '../../shared/schema/identity'
import {
  dependencyState,
  readableDependencies,
  type ReadableDependencies,
} from '../domain/dependencies'
import { analyzeProjectConfig } from '../domain/registry'
import { dependencyFailure, studioFailure } from './read-failure'
import { readIsland } from './runtime'

const EXTRACTOR = new URL('./dataset-extractor.ts', import.meta.url).pathname

/** The portable Dataset bytes the SDK emits (`astrale.sdk.dataset` v1), structurally checked. */
interface DatasetJson {
  id: string
  title?: string
  description?: string
  domain: { origin: string; revision: string }
  graph: {
    nodes: { id: string; class: string; props: Record<string, unknown> }[]
    edges: {
      source: string
      target: string
      class: string
      slug?: string
      props: Record<string, unknown>
    }[]
  }
  variables: Record<string, string[]>
  references: Record<string, string>
}

type DatasetExtractResult = { ok: true; dataset: DatasetJson } | { ok: false; error: ReadFailure }

/** The Dataset module coordinates `astrale.config.ts` declares through `defineProject`, in order. */
function datasetReferences(handle: DomainHandle): readonly string[] {
  return analyzeProjectConfig(handle.root).datasets
}

export function decodeDatasetJson(value: unknown): DatasetJson | undefined {
  const record = asJsonRecord(value)
  if (!record || record.format !== 'astrale.sdk.dataset' || record.version !== 1) return undefined
  const id = asString(record.id)
  const domain = asJsonRecord(record.domain)
  const origin = asString(domain?.origin)
  const revision = asString(domain?.revision)
  const graph = asJsonRecord(record.graph)
  const nodes = asJsonArray(graph?.nodes)
  const edges = asJsonArray(graph?.edges)
  const variables = asJsonRecord(record.variables)
  const references = asJsonRecord(record.references)
  if (!id || !origin || !revision || !nodes || !edges || !variables || !references) return undefined

  const decodedNodes: DatasetJson['graph']['nodes'] = []
  for (const entry of nodes) {
    const node = asJsonRecord(entry)
    const nodeId = asString(node?.id)
    const className = asString(node?.class)
    const props = asJsonRecord(node?.props)
    if (!nodeId || !className || !props) return undefined
    decodedNodes.push({ id: nodeId, class: className, props })
  }
  const decodedEdges: DatasetJson['graph']['edges'] = []
  for (const entry of edges) {
    const edge = asJsonRecord(entry)
    const source = asString(edge?.source)
    const target = asString(edge?.target)
    const className = asString(edge?.class)
    const props = asJsonRecord(edge?.props)
    const slug = asString(edge?.slug)
    if (!source || !target || !className || !props) return undefined
    decodedEdges.push({ source, target, class: className, props, ...(slug ? { slug } : {}) })
  }
  const decodedVariables: Record<string, string[]> = {}
  for (const [name, entry] of Object.entries(variables)) {
    const variable = asJsonRecord(entry)
    const one = asString(variable?.node)
    const many = asStringArray(variable?.nodes)
    if (one) decodedVariables[name] = [one]
    else if (many) decodedVariables[name] = many
    else return undefined
  }
  const decodedReferences: Record<string, string> = {}
  const nodeIds = new Set(decodedNodes.map(({ id }) => id))
  for (const [path, value] of Object.entries(references)) {
    if (typeof value !== 'string' || !nodeIds.has(value)) return undefined
    const ref = path.startsWith('/:') ? parseSchemaRefKey(path.slice(2)) : undefined
    if (!ref || /[/:\s]/u.test(ref.origin) || /[/:\s]/u.test(ref.name)) return undefined
    decodedReferences[schemaRefKey(ref)] = value
  }
  const title = asString(record.title)
  const description = asString(record.description)
  return {
    id,
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    domain: { origin, revision },
    graph: { nodes: decodedNodes, edges: decodedEdges },
    variables: decodedVariables,
    references: decodedReferences,
  }
}

/** Spawn the Dataset extractor island for one module, from a neutral directory. */
async function runtimeExtractDataset(
  modulePath: string,
  dependencies: ReadableDependencies,
  timeoutMs = 60_000,
): Promise<DatasetExtractResult> {
  const read = await readIsland(
    '__studio-datasets',
    EXTRACTOR,
    [modulePath, dependencies.domainRoot],
    dependencies,
    timeoutMs,
  )
  if (!read.ok) return { ok: false, error: read.failure }
  const dataset = decodeDatasetJson(read.answer.dataset)
  if (!dataset) {
    return {
      ok: false,
      error: studioFailure('its Dataset reader answered an invalid Dataset envelope.'),
    }
  }
  return { ok: true, dataset }
}

/** Local Class name for the Dataset's own Schema; the exact key for imported Classes. */
function localClassName(key: string, origin: string): string {
  const ref = parseClassRefKey(key)
  return ref && ref.origin === origin ? ref.name : key
}

/** Project portable Dataset bytes into the Node and Edge shape the Data level reads. */
export function projectDataset(
  path: string,
  dataset: DatasetJson,
  bundle: StudioSchemaBundle | null,
): StudioDataset {
  const origin = dataset.domain.origin
  const nodes: StudioCoreNode[] = dataset.graph.nodes.map((node) => ({
    path: node.id,
    className: localClassName(node.class, origin),
    data: node.props,
  }))
  const edges: StudioCoreEdge[] = dataset.graph.edges.map((edge) => ({
    from: edge.source,
    to: edge.target,
    edgeName: localClassName(edge.class, origin),
    ...(Object.keys(edge.props).length > 0 ? { data: edge.props } : {}),
  }))
  return {
    status: 'ready',
    path,
    id: dataset.id,
    ...(dataset.title ? { title: dataset.title } : {}),
    ...(dataset.description ? { description: dataset.description } : {}),
    origin,
    revision: dataset.domain.revision,
    schemaMatch: bundle?.schemaRevision === dataset.domain.revision,
    nodes,
    edges,
    variables: dataset.variables,
    references: dataset.references,
  }
}

/**
 * Whether a referenced module declares a Draw, not a Dataset: how it is declared says which kind
 * it is. A Draw is never run to be listed.
 */
export function declaresDraw(written: string): boolean {
  return /\bdefineDraw\s*\(/u.test(codeOf(written))
}

/**
 * The source as written, position for position, with its comments and strings blanked: a Draw
 * named in a comment or a string declares nothing.
 */
function codeOf(source: string): string {
  let code = ''
  const blank = (char: string) => (char === '\n' ? char : ' ')
  let quote: string | undefined
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!
    if (quote) {
      const escaped = char === '\\' ? (source[index + 1] ?? '') : ''
      const written = char + escaped
      index += escaped.length
      if (char === quote) quote = undefined
      code += quote ? [...written].map(blank).join('') : char
      continue
    }
    const end = commentEnd(source, index)
    if (end !== undefined) {
      code += [...source.slice(index, end)].map(blank).join('')
      index = end - 1
      continue
    }
    if (char === '"' || char === "'" || char === '`') quote = char
    code += char
  }
  return code
}

/** Where the comment opening at `index` ends, if one opens there; a line comment keeps its newline. */
function commentEnd(source: string, index: number): number | undefined {
  if (source[index] !== '/') return undefined
  const next = source[index + 1]
  if (next === '/') {
    const end = source.indexOf('\n', index)
    return end < 0 ? source.length : end
  }
  if (next === '*') {
    const end = source.indexOf('*/', index + 2)
    return end < 0 ? source.length : end + 2
  }
  return undefined
}

function readSource(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/** Extract every referenced Dataset of one domain. Missing or broken modules become failures. */
export async function buildDatasets(
  handle: DomainHandle,
  bundle: StudioSchemaBundle | null,
  timeoutMs = 60_000,
): Promise<StudioDatasets> {
  const datasets: (StudioDataset | StudioDatasetFailure)[] = []
  const seen = new Map<string, string>()
  const state = dependencyState(handle.root)
  const dependencies = readableDependencies(handle.root, state)
  for (const path of datasetReferences(handle)) {
    const absolute = resolve(dirname(handle.configFile), path)
    if (!existsSync(absolute)) {
      datasets.push({
        status: 'failed',
        path,
        error: { kind: 'source', message: `Dataset module not found at ${absolute}` },
      })
      continue
    }
    if (declaresDraw(readSource(absolute))) continue
    if (!dependencies) {
      datasets.push({ status: 'failed', path, error: dependencyFailure(state) })
      continue
    }
    const extracted = await runtimeExtractDataset(absolute, dependencies, timeoutMs)
    if (!extracted.ok) {
      datasets.push({ status: 'failed', path, error: extracted.error })
      continue
    }
    const previous = seen.get(extracted.dataset.id)
    if (previous !== undefined) {
      datasets.push({
        status: 'failed',
        path,
        error: {
          kind: 'source',
          message: `Dataset id ${extracted.dataset.id} is already defined by ${previous}`,
        },
      })
      continue
    }
    seen.set(extracted.dataset.id, path)
    datasets.push(projectDataset(path, extracted.dataset, bundle))
  }
  return { datasets }
}
