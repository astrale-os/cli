import type { GraphApi } from '@astrale-os/sdk/client'
import type { NodeId } from '@astrale-os/sdk/graph/node'
import type { QueryDocument } from '@astrale-os/sdk/query'

import { ClassKey } from '@astrale-os/sdk/graph/class'
import { z } from 'zod'

import { AstraleError } from '../errors'
import { ISSUE_BODY, ISSUE_TITLE } from './submit'

const ISSUES = 'issues.astrale.ai'
const PROPERTY = {
  reference: `${ISSUES}:class.Issue.property.reference`,
  status: `${ISSUES}:class.Issue.property.status`,
  priority: `${ISSUES}:class.Issue.property.priority`,
  archived: `${ISSUES}:class.Issue.property.archived`,
  body: `${ISSUES}:class.Comment.property.body`,
  title: 'kernel.astrale.ai:class.Named.property.name',
  /** The Issue description since Issues 0.4.5; Markdown, up to 50,000 characters. */
  issueBody: `${ISSUES}:class.Issue.property.body`,
  /** Where an Issue stored before 0.4.5 keeps its description until its next revision. */
  description: 'kernel.astrale.ai:class.Descriptable.property.description',
  createdAt: 'kernel.astrale.ai:class.Timestamped.property.createdAt',
  updatedAt: 'kernel.astrale.ai:class.Timestamped.property.updatedAt',
} as const
const PAGE_SIZE = 256
const MAXIMUM_PAGES = 64

export function reportedIssueMethodPath(id: string, method: 'edit' | 'archive'): string {
  return `@${id}::${ISSUES}:class.Issue.method.${method}`
}

const issueProps = z.object({
  [PROPERTY.reference]: z.string().min(1),
  [PROPERTY.title]: z.string(),
  [PROPERTY.issueBody]: z.string().optional(),
  [PROPERTY.description]: z.string().optional(),
  [PROPERTY.status]: z.string(),
  [PROPERTY.priority]: z.number(),
  [PROPERTY.archived]: z.boolean(),
  [PROPERTY.updatedAt]: z.string(),
})
const commentProps = z.object({
  [PROPERTY.body]: z.string(),
  [PROPERTY.createdAt]: z.string(),
})

export interface ReportedIssue {
  readonly id: string
  readonly reference: string
  readonly title: string
  readonly description: string
  readonly status: string
  readonly priority: number
  readonly archived: boolean
  readonly comments: readonly { readonly id: string; readonly body: string }[]
}

export const reportedIssueChangesSchema = z
  .strictObject({
    title: z
      .string()
      .min(1)
      .max(ISSUE_TITLE.maximum)
      .refine((value) => value.trim().length > 0)
      .optional(),
    description: z.string().max(ISSUE_BODY.maximum).optional(),
  })
  .refine((value) => value.title !== undefined || value.description !== undefined)

/**
 * The reporter's own Issues and their Comment threads, read under its own authority: from its
 * Identity through `issue_reported_by`, then `issue_has_comment`. The Issues read rules decide what
 * the caller sees; nothing is filtered here.
 */
export async function readReportedIssues(
  graph: Pick<GraphApi, 'query'>,
  reporterId: string,
): Promise<ReportedIssue[]> {
  const reported = {
    op: 'exists',
    via: [classKey('issue_reported_by')],
    direction: 'incoming',
    node: { op: 'id', ids: [reporterId as NodeId] },
  } as const
  const [issues, comments] = await Promise.all([
    allItems(graph, {
      query: 'astrale.query/7',
      list: { nodes: [classKey('Issue')], where: reported, select: 'value' },
    }),
    allItems(graph, {
      query: 'astrale.query/7',
      list: {
        edges: [classKey('issue_has_comment')],
        where: { op: 'source', operand: reported },
        select: { edge: 'reference', source: 'reference', target: 'value' },
      },
    }),
  ])
  const threads = new Map<string, { id: string; body: string; createdAt: string }[]>()
  for (const { item, valuesOf } of comments) {
    const issue = nodeId(item.source?.fact)
    const id = nodeId(item.target?.fact)
    const props = commentProps.parse(valuesOf(id))
    const thread = threads.get(issue) ?? []
    thread.push({ id, body: props[PROPERTY.body], createdAt: props[PROPERTY.createdAt] })
    threads.set(issue, thread)
  }
  return issues
    .map(({ item, valuesOf }) => {
      const id = nodeId(item.fact)
      const props = issueProps.parse(valuesOf(id))
      return {
        id,
        reference: props[PROPERTY.reference],
        title: props[PROPERTY.title],
        description: props[PROPERTY.issueBody] ?? props[PROPERTY.description] ?? '',
        status: props[PROPERTY.status],
        priority: props[PROPERTY.priority],
        archived: props[PROPERTY.archived],
        updatedAt: props[PROPERTY.updatedAt],
        comments: (threads.get(id) ?? [])
          .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
          .map(({ id, body }) => ({ id, body })),
      }
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map(({ updatedAt: _updatedAt, ...issue }) => issue)
}

/** Resolve a reference such as `DEV-12` among the caller's own reports. */
export function findReportedIssue(
  issues: readonly ReportedIssue[],
  reference: string,
): ReportedIssue {
  const wanted = reference.trim().toUpperCase()
  const issue = issues.find((candidate) => candidate.reference.toUpperCase() === wanted)
  if (issue === undefined)
    throw new AstraleError(
      'ISSUE_NOT_REPORTED',
      `You have not reported an issue ${wanted}.`,
      'List your reports with: astrale issue list',
    )
  return issue
}

type ListDocument = Extract<QueryDocument, { readonly list: unknown }>
type ListAnswer = Awaited<ReturnType<typeof readPage>>

const readPage = (graph: Pick<GraphApi, 'query'>, document: ListDocument, after?: string) =>
  graph.query(document, {
    paging: {
      sizes: [{ at: [], size: PAGE_SIZE }],
      ...(after === undefined ? {} : { after }),
    },
  })

/** Every item of a list, each with the values its own page's table holds. */
async function allItems(graph: Pick<GraphApi, 'query'>, document: ListDocument) {
  const items: {
    readonly item: ListAnswer['list']['items'][number]
    readonly valuesOf: (id: string) => unknown
  }[] = []
  let after: string | undefined
  for (let pages = 0; pages < MAXIMUM_PAGES; pages += 1) {
    const { list, facts } = await readPage(graph, document, after)
    const values = new Map(facts.map((entry) => [String(entry.fact), entry.values]))
    const valuesOf = (id: string) => values.get(id)
    items.push(...list.items.map((item) => ({ item, valuesOf })))
    if (list.complete) return items
    after = list.cursor
  }
  throw new AstraleError(
    'ISSUE_LIST_TOO_LARGE',
    `More than ${PAGE_SIZE * MAXIMUM_PAGES} reported issues or comments to read.`,
  )
}

function nodeId(fact: unknown): string {
  if (typeof fact !== 'string') throw new TypeError('A reported Issue read answered no Node.')
  return fact
}

function classKey(name: string) {
  return ClassKey.of({ origin: ISSUES, kind: 'class', name })
}
