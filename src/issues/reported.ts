import type { GraphApi } from '@astrale-os/sdk/client'
import type { NodeId } from '@astrale-os/sdk/graph/node'
import type { QueryDocument } from '@astrale-os/sdk/query'

import { ResponseError } from '@astrale-os/sdk/client'
import { ClassKey } from '@astrale-os/sdk/graph/class'
import { z } from 'zod'

import { AstraleError } from '../errors'
import { ISSUE_BODY, ISSUE_TITLE } from './submit'

/**
 * The Issues Domain on Admin, and its name before it moved to `astrale.app`: an Admin that has not
 * moved yet declares only the former one.
 */
export const ISSUES_ORIGIN = 'issues.astrale.app'
export const FORMER_ISSUES_ORIGIN = 'issues.astrale.ai'
export type IssuesOrigin = typeof ISSUES_ORIGIN | typeof FORMER_ISSUES_ORIGIN

const KERNEL_PROPERTY = {
  title: 'kernel.astrale.ai:class.Named.property.name',
  /** Where an Issue stored before 0.4.5 keeps its description until its next revision. */
  description: 'kernel.astrale.ai:class.Descriptable.property.description',
  createdAt: 'kernel.astrale.ai:class.Timestamped.property.createdAt',
  updatedAt: 'kernel.astrale.ai:class.Timestamped.property.updatedAt',
} as const
const PAGE_SIZE = 256
const MAXIMUM_PAGES = 64

export function reportedIssueMethodPath(
  origin: IssuesOrigin,
  id: string,
  method: 'edit' | 'archive',
): string {
  return `@${id}::${origin}:class.Issue.method.${method}`
}

const issueProps = (origin: IssuesOrigin) => {
  const own = `${origin}:class.Issue.property` as const
  return z
    .object({
      [`${own}.reference`]: z.string().min(1),
      [KERNEL_PROPERTY.title]: z.string(),
      /** The Issue description since Issues 0.4.5; Markdown, up to 50,000 characters. */
      [`${own}.body`]: z.string().optional(),
      [KERNEL_PROPERTY.description]: z.string().optional(),
      [`${own}.status`]: z.string(),
      [`${own}.priority`]: z.number(),
      [`${own}.archived`]: z.boolean(),
      [KERNEL_PROPERTY.updatedAt]: z.string(),
    })
    .transform((props) => ({
      reference: props[`${own}.reference`] as string,
      title: props[KERNEL_PROPERTY.title] as string,
      description: (props[`${own}.body`] ?? props[KERNEL_PROPERTY.description] ?? '') as string,
      status: props[`${own}.status`] as string,
      priority: props[`${own}.priority`] as number,
      archived: props[`${own}.archived`] as boolean,
      updatedAt: props[KERNEL_PROPERTY.updatedAt] as string,
    }))
}
const commentProps = (origin: IssuesOrigin) => {
  const body = `${origin}:class.Comment.property.body` as const
  return z
    .object({ [body]: z.string(), [KERNEL_PROPERTY.createdAt]: z.string() })
    .transform((props) => ({
      body: props[body] as string,
      createdAt: props[KERNEL_PROPERTY.createdAt] as string,
    }))
}

/** The reports of a caller, and the name under which its Admin holds them. */
export interface ReportedIssues {
  readonly origin: IssuesOrigin
  readonly issues: readonly ReportedIssue[]
}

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
): Promise<ReportedIssues> {
  const read = async (origin: IssuesOrigin): Promise<ReportedIssues> => ({
    origin,
    issues: await readUnder(origin, graph, reporterId),
  })
  try {
    return await read(ISSUES_ORIGIN)
  } catch (cause) {
    if (!classNotDeclared(cause)) throw cause
    return read(FORMER_ISSUES_ORIGIN)
  }
}

/** Whether the Kernel refused a Query because its schema declares no such Class. */
function classNotDeclared(cause: unknown): boolean {
  if (!(cause instanceof ResponseError) || cause.reason?.code !== 'QUERY_INPUT_INVALID')
    return false
  return undeclaredClass.safeParse(cause.reason.details).success
}
const undeclaredClass = z.object({
  refusals: z.tuple([z.object({ code: z.literal('QUERY_CLASS') })], z.unknown()),
})

async function readUnder(
  origin: IssuesOrigin,
  graph: Pick<GraphApi, 'query'>,
  reporterId: string,
): Promise<ReportedIssue[]> {
  const classKey = (name: string) => ClassKey.of({ origin, kind: 'class', name })
  const issueValues = issueProps(origin)
  const commentValues = commentProps(origin)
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
    const props = commentValues.parse(valuesOf(id))
    const thread = threads.get(issue) ?? []
    thread.push({ id, ...props })
    threads.set(issue, thread)
  }
  return issues
    .map(({ item, valuesOf }) => {
      const id = nodeId(item.fact)
      return {
        id,
        ...issueValues.parse(valuesOf(id)),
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
