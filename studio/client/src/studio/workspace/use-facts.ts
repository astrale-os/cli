/**
 * What the Workspace level reads. Each fact loads, fails and refreshes on its own, and a failed
 * registry never blanks the sources on disk.
 *
 * - Every workspace Domain's local facts, its standing and its dependencies are one read, the
 *   Project read (`projectQueryOptions`): the server answers at once with what it holds, each fact
 *   in its own state, and says when it holds more.
 * - The change report and the compatibility matrix are heavy (one platform command, one compare
 *   per Schema revision): they are read for every Domain only in a small workspace, otherwise for
 *   the Domains the reader asks about, two at a time. Each is keyed by what the sources are now
 *   (revision, version, commit), so an edit on disk is a new question, never a stale answer.
 */

import type { DomainLocal, ProjectRead, Reading } from '@shared/contracts/versions'
import type { DomainSummary } from '@shared/contracts/workspace'

import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'

import { versionsApi, versionsKeys } from '@/lib/api'
import { answerLifetime, projectQueryOptions, readAgain } from '@/lib/domain-queries'

import type { WorkspaceTarget } from './project'

import { type DomainFacts, type Fact, LOADING, factOf, ready } from './facts'

/** A workspace this small has every Domain judged at once. */
export const EAGER_JUDGE_LIMIT = 8

/** Heavy judgements running at once, across the whole Workspace level. */
export const JUDGE_SLOTS = 2

/** A queue of tasks, `slots` at a time; an urgent task goes ahead of the waiting ones. */
export function createLimiter(slots: number) {
  let running = 0
  const waiting: Array<() => void> = []
  return async function run<T>(task: () => Promise<T>, urgent = false): Promise<T> {
    if (running >= slots) {
      // a finishing task hands its slot over: `running` already counts this one when it wakes
      await new Promise<void>((resolve) =>
        urgent ? waiting.unshift(resolve) : waiting.push(resolve),
      )
    } else running += 1
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running -= 1
    }
  }
}

const judge = createLimiter(JUDGE_SLOTS)

/** What the sources are now, as far as an answer about them depends on it. */
export function sourceMark(local: DomainLocal | undefined): string {
  if (!local) return 'unread'
  const git =
    local.git === null ? 'no-git' : `${local.git.commit}${local.git.dirty ? '+dirty' : ''}`
  const dependencies = local.dependencies
    .map((entry) => `${entry.alias}=${entry.revision}`)
    .join(',')
  return [local.revision ?? 'no-revision', local.declared ?? 'no-version', git, dependencies].join(
    '|',
  )
}

/**
 * The workspace Domains whose heavy facts are read: all of them in a small workspace or when
 * asked, otherwise the selected Domain, the dependent of a selected link, and every dependent
 * of a selected Domain outside the workspace.
 */
export function judgedDomains(
  domains: readonly DomainSummary[],
  locals: readonly DomainLocal[] | undefined,
  target: WorkspaceTarget | undefined,
  everything: boolean,
): ReadonlySet<string> {
  if (everything || domains.length <= EAGER_JUDGE_LIMIT)
    return new Set(domains.map((domain) => domain.id))
  const judged = new Set<string>()
  if (target?.kind === 'domain' || target?.kind === 'dependency') judged.add(target.domainId)
  if (target?.kind === 'origin') {
    for (const local of locals ?? []) {
      if (local.dependencies.some((entry) => entry.origin === target.origin))
        judged.add(local.domainId)
    }
  }
  return judged
}

export type FactName = 'standing' | 'dependencies' | 'changes' | 'compatibility'

/**
 * A fact of the Project read as the page shows it; a read held stale is a ready fact being read
 * again.
 */
export function factOfReading<T>(reading: Reading<T> | undefined): Fact<T> {
  switch (reading?.state) {
    case undefined:
    case 'reading':
      return LOADING
    case 'known':
      return ready(reading.value)
    case 'stale':
      return ready(reading.value, true)
    case 'unreadable':
      return { status: 'error', message: reading.message }
  }
}

export interface WorkspaceFacts {
  domains: DomainFacts[]
  /** The Domains whose change report and compatibility are read. */
  judged: ReadonlySet<string>
  /** The Project read itself: whether the Studio answered it. */
  project: Fact<ProjectRead>
  /** Reads facts of one Domain again, past every cache: the registry's and the server's. */
  refresh: (domainId: string, facts?: readonly FactName[]) => Promise<void>
  /** Asks for the Project read again. */
  rereadProject: () => Promise<void>
}

/** Every fact of `domains`; the heavy ones as `judgedDomains` chooses. */
export function useWorkspaceFacts(
  domains: readonly DomainSummary[],
  target: WorkspaceTarget | undefined,
  everything: boolean,
): WorkspaceFacts {
  const queryClient = useQueryClient()
  const projectQuery = useQuery(projectQueryOptions)
  const projectFact = factOf(projectQuery, true)
  const readOf = useCallback(
    (domainId: string) => projectQuery.data?.domains.find((entry) => entry.domainId === domainId),
    [projectQuery.data],
  )
  const localOf = (domainId: string): DomainLocal | undefined => {
    const local = readOf(domainId)?.local
    return local?.state === 'known' || local?.state === 'stale' ? local.value : undefined
  }
  const marks = domains.map((domain) => sourceMark(localOf(domain.id)))
  const locals = domains.flatMap((domain) => localOf(domain.id) ?? [])
  const judged = judgedDomains(domains, locals, target, everything)
  // the reader's own question goes ahead of the background ones
  const urgent = (domainId: string) =>
    target !== undefined && 'domainId' in target && target.domainId === domainId
  // a heavy fact is asked of sources once they are read
  const askable = (domainId: string) => localOf(domainId) !== undefined && judged.has(domainId)

  const changes = useQueries({
    queries: domains.map((domain, index) => ({
      queryKey: [...versionsKeys.changes(domain.id), marks[index]],
      queryFn: () => judge(() => versionsApi.changes(domain.id), urgent(domain.id)),
      enabled: askable(domain.id),
      ...answerLifetime(Number.POSITIVE_INFINITY),
      retry: false,
    })),
  })
  const compatibility = useQueries({
    queries: domains.map((domain, index) => ({
      queryKey: [...versionsKeys.compatibility(domain.id), marks[index]],
      queryFn: () => judge(() => versionsApi.compatibility(domain.id), urgent(domain.id)),
      enabled: askable(domain.id),
      ...answerLifetime(Number.POSITIVE_INFINITY),
      retry: false,
    })),
  })

  const facts = domains.map((summary, index): DomainFacts => {
    const read = readOf(summary.id)
    // the Studio gave no answer: every fact of the Project read says why
    const failed = projectFact.status === 'error' ? projectFact : undefined
    return {
      summary,
      local: failed ?? factOfReading(read?.local),
      standing: failed ?? factOfReading(read?.standing),
      dependencies: failed ?? factOfReading(read?.dependencies),
      changes: factOf(changes[index]!, askable(summary.id)),
      compatibility: factOf(compatibility[index]!, askable(summary.id)),
    }
  })
  // One array per answer, so the map lays out again only when something it draws changed.
  const signature = facts
    .map((fact) =>
      [
        fact.summary.id,
        fact.local,
        fact.standing,
        fact.dependencies,
        fact.changes,
        fact.compatibility,
      ]
        .map((part) => (typeof part === 'string' ? part : factSignature(part)))
        .join(':'),
    )
    .join('/')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature stands for `facts`
  const stable = useMemo(() => facts, [signature])

  const refresh = useCallback(
    async (
      domainId: string,
      which: readonly FactName[] = ['standing', 'dependencies', 'changes', 'compatibility'],
    ) => {
      const local = queryClient
        .getQueryData<ProjectRead>(versionsKeys.project)
        ?.domains.find((entry) => entry.domainId === domainId)?.local
      const mark = sourceMark(
        local?.state === 'known' || local?.state === 'stale' ? local.value : undefined,
      )
      // where it stands and its dependencies are one read of the Project's
      const project = async () =>
        queryClient.setQueryData(
          versionsKeys.project,
          await versionsApi.refreshProject({ domainIds: [domainId], fresh: true }),
        )
      const reads: Record<FactName, () => Promise<unknown>> = {
        standing: project,
        dependencies: project,
        changes: () =>
          readAgain(queryClient, {
            queryKey: [...versionsKeys.changes(domainId), mark],
            queryFn: () => judge(() => versionsApi.changes(domainId, true), true),
            staleTime: 0,
            retry: false,
          }),
        compatibility: () =>
          readAgain(queryClient, {
            queryKey: [...versionsKeys.compatibility(domainId), mark],
            queryFn: () => judge(() => versionsApi.compatibility(domainId, true), true),
            staleTime: 0,
            retry: false,
          }),
      }
      // a failed read is shown where its fact is shown; nothing more to do with it here
      await Promise.allSettled([...new Set(which.map((name) => reads[name]))].map((read) => read()))
    },
    [queryClient],
  )

  const rereadProject = useCallback(
    () => queryClient.invalidateQueries({ queryKey: versionsKeys.project }),
    [queryClient],
  )

  return { domains: stable, judged, project: projectFact, refresh, rereadProject }
}

/** A fact's identity for memoisation: its state and, once read, the answer's own object. */
const answerIds = new WeakMap<object, number>()
let nextAnswerId = 0
function factSignature(fact: Fact<unknown>): string {
  if (fact.status === 'ready') {
    const value = fact.value as object
    let id = answerIds.get(value)
    if (id === undefined) {
      id = nextAnswerId += 1
      answerIds.set(value, id)
    }
    return `ready${fact.refreshing ? '~' : ''}#${id}`
  }
  return fact.status === 'error' ? `error#${fact.message}` : fact.status
}
