import type { Node } from '@astrale-os/sdk/graph/node'

import { ResponseError } from '@astrale-os/sdk/client'
import { NodeId, node } from '@astrale-os/sdk/graph/node'
import { Path } from '@astrale-os/sdk/graph/path'
import { normalizeProperties } from '@astrale-os/sdk/graph/properties'
import { describe, expect, it, mock } from 'bun:test'

import type { ConnectionContext } from '../../connection'

import { nodeListAnswer } from '../../admin/__tests__/fixture'
import { archiveReportedIssueCommand } from '../../commands/issue/archive'
import { editReportedIssueCommand } from '../../commands/issue/edit'
import { listReportedIssuesCommand } from '../../commands/issue/list'
import { showReportedIssueCommand } from '../../commands/issue/show'
import { createPathCall } from '../../connection'
import {
  FORMER_ISSUES_ORIGIN,
  ISSUES_ORIGIN,
  readReportedIssues,
  reportedIssueMethodPath,
} from '../reported'

const ISSUE = 'issues.astrale.app:class.Issue'
const COMMENT = 'issues.astrale.app:class.Comment'
type ListDocument = { readonly list: Readonly<Record<string, unknown>> }

function issueNode(reference: string, updatedAt: string, overrides = {}): Node {
  return node({
    id: NodeId(`${reference.toLowerCase()}-id`),
    class: ISSUE as never,
    props: normalizeProperties({
      [`${ISSUE}.property.reference`]: reference,
      [`${ISSUE}.property.status`]: 'accepted',
      [`${ISSUE}.property.priority`]: 2,
      [`${ISSUE}.property.archived`]: false,
      // Readable by the reporter, but never part of the CLI's view.
      [`${ISSUE}.property.reporterId`]: 'alice',
      'kernel.astrale.ai:class.Named.property.name': `${reference} title`,
      'kernel.astrale.ai:class.Timestamped.property.createdAt': '2026-10-11T08:00:00.000Z',
      'kernel.astrale.ai:class.Timestamped.property.updatedAt': updatedAt,
      ...overrides,
    }),
  })
}

function comment(id: string, body: string, createdAt: string): Node {
  return node({
    id: NodeId(id),
    class: COMMENT as never,
    props: normalizeProperties({
      [`${COMMENT}.property.body`]: body,
      'kernel.astrale.ai:class.Timestamped.property.createdAt': createdAt,
      'kernel.astrale.ai:class.Timestamped.property.updatedAt': createdAt,
    }),
  })
}

/** The answer to the Comment Edges read with their target's values. */
function commentsAnswer(issueId: string, comments: readonly Node[]) {
  const { facts, list } = nodeListAnswer(comments)
  return {
    facts,
    list: {
      complete: true,
      items: list.items.map((target) => ({
        fact: {
          class: 'issues.astrale.app:class.issue_has_comment',
          source: issueId,
          target: target.fact,
        },
        source: { fact: issueId, class: ISSUE, branches: {} },
        target,
        branches: {},
      })),
    },
  }
}

/** A Kernel answering the two reporter Queries: Issue pages, then Comment edge pages. */
function graph() {
  const issues = [
    issueNode('ASTRALE-1', '2026-10-11T09:00:00.000Z', {
      [`${ISSUE}.property.archived`]: true,
    }),
    issueNode('ASTRALE-2', '2026-10-11T10:00:00.000Z', {
      'kernel.astrale.ai:class.Descriptable.property.description': 'Details',
    }),
  ]
  const query = mock(async (document: ListDocument, options: { paging: { after?: string } }) => {
    if ('nodes' in document.list)
      return options.paging.after === undefined
        ? nodeListAnswer([issues[0]!], 'n')
        : nodeListAnswer([issues[1]!])
    return commentsAnswer('astrale-2-id', [
      comment('later', 'Fixed in 0.12.2', '2026-10-11T12:00:00.000Z'),
      comment('earlier', 'Which Host?', '2026-10-11T11:00:00.000Z'),
    ])
  })
  return { query }
}

function fixture(kernel = graph()) {
  const call = mock(async (_request: unknown) => ({ ok: true }))
  const connection = {
    self: async () => ({ id: 'alice' }),
    graph: kernel,
    session: { call },
  } as unknown as ConnectionContext
  const optionsSeen: unknown[] = []
  const credentialsSeen: unknown[] = []
  const dependencies = {
    withAdminClientSession: async <T>(
      options: unknown,
      action: (context: ConnectionContext) => Promise<T>,
      credential?: unknown,
    ) => {
      optionsSeen.push(options)
      credentialsSeen.push(credential)
      return action(connection)
    },
  }
  return { kernel, call, dependencies, optionsSeen, credentialsSeen }
}

describe('reported issues read', () => {
  it('walks from the caller Identity through the reporting and Comment Edges', async () => {
    const kernel = graph()
    const { origin, issues } = await readReportedIssues(kernel as never, 'alice')
    const reported = {
      op: 'exists',
      via: ['issues.astrale.app:class.issue_reported_by'],
      direction: 'incoming',
      node: { op: 'id', ids: ['alice'] },
    }
    expect(kernel.query.mock.calls.slice(0, 2).map(([document]) => document as unknown)).toEqual([
      {
        query: 'astrale.query/7',
        list: { nodes: [ISSUE], where: reported, select: 'value' },
      },
      {
        query: 'astrale.query/7',
        list: {
          edges: ['issues.astrale.app:class.issue_has_comment'],
          where: { op: 'source', operand: reported },
          select: { edge: 'reference', source: 'reference', target: 'value' },
        },
      },
    ])
    expect(origin).toBe(ISSUES_ORIGIN)
    expect(issues).toEqual([
      {
        id: 'astrale-2-id',
        reference: 'ASTRALE-2',
        title: 'ASTRALE-2 title',
        description: 'Details',
        status: 'accepted',
        priority: 2,
        archived: false,
        comments: [
          { id: 'earlier', body: 'Which Host?' },
          { id: 'later', body: 'Fixed in 0.12.2' },
        ],
      },
      {
        id: 'astrale-1-id',
        reference: 'ASTRALE-1',
        title: 'ASTRALE-1 title',
        description: '',
        status: 'accepted',
        priority: 2,
        archived: true,
        comments: [],
      },
    ])
    expect(kernel.query).toHaveBeenCalledTimes(3)
  })

  it('reads the description from the Issue body, or from where an older Issue keeps it', async () => {
    const BODY = `${ISSUE}.property.body`
    const DESCRIPTION = 'kernel.astrale.ai:class.Descriptable.property.description'
    const issues = [
      issueNode('ASTRALE-1', '2026-10-11T14:00:00.000Z', { [BODY]: '# Body only' }),
      issueNode('ASTRALE-2', '2026-10-11T13:00:00.000Z', { [DESCRIPTION]: 'Stored before body' }),
      issueNode('ASTRALE-3', '2026-10-11T12:00:00.000Z', {
        [BODY]: 'Revised',
        [DESCRIPTION]: 'Stale',
      }),
      issueNode('ASTRALE-4', '2026-10-11T11:00:00.000Z'),
    ]
    const query = mock(async (document: ListDocument) =>
      'nodes' in document.list ? nodeListAnswer(issues) : commentsAnswer('astrale-1-id', []),
    )
    const { issues: read } = await readReportedIssues({ query } as never, 'alice')
    expect(read.map(({ reference, description }) => [reference, description])).toEqual([
      ['ASTRALE-1', '# Body only'],
      ['ASTRALE-2', 'Stored before body'],
      ['ASTRALE-3', 'Revised'],
      ['ASTRALE-4', ''],
    ])
  })
})

/** The Kernel's refusal of a Query, as Admin answers it for a Class its schema does not declare. */
function queryRefusal(code: string) {
  return new ResponseError(
    1003 as never,
    'Query is invalid',
    'inv-test' as never,
    {
      code: 'QUERY_INPUT_INVALID',
      details: {
        phase: 'decode',
        refusals: [
          { code, path: '/document/list/nodes/0', fix: 'Use a Class the schema declares.' },
        ],
      },
    } as never,
  )
}

/** An Admin whose Issues Domain still has its former name. */
function formerGraph() {
  const text = (value: unknown) => JSON.stringify(value)
  const kernel = graph()
  const query = mock(async (document: ListDocument, options: { paging: { after?: string } }) => {
    if (text(document).includes(`${ISSUES_ORIGIN}:`)) throw queryRefusal('QUERY_CLASS')
    const answer = await kernel.query(document, options)
    return JSON.parse(text(answer).replaceAll(`${ISSUES_ORIGIN}:`, `${FORMER_ISSUES_ORIGIN}:`))
  })
  return { query }
}

describe('an Admin that has not moved its Issues Domain', () => {
  it('reads the reports under the former name', async () => {
    const moved = await readReportedIssues(graph() as never, 'alice')
    const former = await readReportedIssues(formerGraph() as never, 'alice')
    expect(former).toEqual({ origin: FORMER_ISSUES_ORIGIN, issues: moved.issues })
  })

  it('edits and archives through the former name', async () => {
    const f = fixture(formerGraph())
    await editReportedIssueCommand('ASTRALE-2', { title: 'Clearer title' }, f.dependencies)
    await archiveReportedIssueCommand('ASTRALE-2', {}, f.dependencies)
    expect(f.call.mock.calls).toEqual([
      [
        createPathCall(reportedIssueMethodPath(FORMER_ISSUES_ORIGIN, 'astrale-2-id', 'edit'), {
          title: 'Clearer title',
        }),
      ],
      [
        createPathCall(
          reportedIssueMethodPath(FORMER_ISSUES_ORIGIN, 'astrale-2-id', 'archive'),
          {},
        ),
      ],
    ])
  })

  it('reports any other failure without looking under the former name', async () => {
    for (const failure of [queryRefusal('QUERY_PROPERTY'), new Error('connection lost')]) {
      const query = mock(async () => {
        throw failure
      })
      await expect(readReportedIssues({ query } as never, 'alice')).rejects.toBe(failure)
      expect(query).toHaveBeenCalledTimes(2)
    }
  })
})

describe('reporter issue commands', () => {
  it('lists active reports by default and archived ones on request', async () => {
    const f = fixture()
    expect(
      (await listReportedIssuesCommand({ as: 'alice' }, f.dependencies)).map((i) => i.reference),
    ).toEqual(['ASTRALE-2'])
    expect(
      (await listReportedIssuesCommand({ all: true }, f.dependencies)).map((i) => i.reference),
    ).toEqual(['ASTRALE-2', 'ASTRALE-1'])
    expect(f.optionsSeen).toEqual([{ as: 'alice' }, {}])
    // The reporter reads as itself: through the Admin Domain, its ceiling would hide every Issue.
    expect(f.credentialsSeen).toEqual([{ principal: 'caller' }, { principal: 'caller' }])
    expect(f.call).not.toHaveBeenCalled()
  })

  it('resolves a reference case-insensitively among the caller reports only', async () => {
    const f = fixture()
    await expect(
      showReportedIssueCommand(' astrale-1 ', {}, f.dependencies),
    ).resolves.toMatchObject({ id: 'astrale-1-id', reference: 'ASTRALE-1' })
    await expect(showReportedIssueCommand('ASTRALE-9', {}, f.dependencies)).rejects.toMatchObject({
      code: 'ISSUE_NOT_REPORTED',
    })
  })

  it('edits only the report text through the reporter Method', async () => {
    const f = fixture()
    await editReportedIssueCommand(
      'ASTRALE-2',
      { title: 'Clearer title', body: 'More details', admin: 'control' },
      f.dependencies,
    )
    expect(f.optionsSeen).toEqual([{ admin: 'control' }, { admin: 'control' }])
    expect(f.credentialsSeen).toEqual([
      { principal: 'caller' },
      {
        principal: 'callable',
        path: Path.parse(reportedIssueMethodPath(ISSUES_ORIGIN, 'astrale-2-id', 'edit')),
      },
    ])
    expect(f.call.mock.calls).toEqual([
      [
        createPathCall(reportedIssueMethodPath(ISSUES_ORIGIN, 'astrale-2-id', 'edit'), {
          title: 'Clearer title',
          description: 'More details',
        }),
      ],
    ])
  })

  it('sends only the field an edit gives', async () => {
    const f = fixture()
    await editReportedIssueCommand('ASTRALE-2', { title: 'Clearer title' }, f.dependencies)
    await editReportedIssueCommand('ASTRALE-2', { body: '' }, f.dependencies)
    const path = reportedIssueMethodPath(ISSUES_ORIGIN, 'astrale-2-id', 'edit')
    expect(f.call.mock.calls).toStrictEqual([
      [createPathCall(path, { title: 'Clearer title' })],
      [createPathCall(path, { description: '' })],
    ])
  })

  it('refuses an empty edit before opening an Admin session', async () => {
    const f = fixture()
    await expect(editReportedIssueCommand('ASTRALE-2', {}, f.dependencies)).rejects.toMatchObject({
      code: 'ISSUE_INPUT_INVALID',
    })
    await expect(
      editReportedIssueCommand('ASTRALE-2', { title: '  ' }, f.dependencies),
    ).rejects.toMatchObject({
      code: 'ISSUE_INPUT_INVALID',
      message: '--title is empty; write 1–100 characters.',
    })
    await expect(
      editReportedIssueCommand('ASTRALE-2', { title: 'T'.repeat(101) }, f.dependencies),
    ).rejects.toMatchObject({ message: '--title has 101 characters; the limit is 100.' })
    await expect(
      editReportedIssueCommand('ASTRALE-2', { body: 'B'.repeat(50_001) }, f.dependencies),
    ).rejects.toMatchObject({ message: '--body has 50,001 characters; the limit is 50,000.' })
    expect(f.optionsSeen).toEqual([])
  })

  it('archives the resolved report', async () => {
    const f = fixture()
    await expect(archiveReportedIssueCommand('astrale-2', {}, f.dependencies)).resolves.toEqual({
      reference: 'ASTRALE-2',
      archived: true,
    })
    expect(f.call.mock.calls).toEqual([
      [createPathCall(reportedIssueMethodPath(ISSUES_ORIGIN, 'astrale-2-id', 'archive'), {})],
    ])
  })
})
