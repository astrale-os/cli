/**
 * The dependencies of the Project's Domains, as the page shows them: each Domain's state (from
 * the Project's list) with the install run under way at its install root (from the events).
 *
 * The runs live in one query: read once, then kept by the `install` and `install-output` events.
 * `dependencyView` is the one decision of what a Domain's dependencies ask of the reader; every
 * surface (the Project's line, a card's badge, the setup page, the bar) reads it.
 */
import type {
  DependencyState,
  InstallFailure,
  InstallRun,
  InstallStart,
} from '@shared/contracts/dependencies'

import { needsInstall } from '@shared/contracts/dependencies'
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { toast } from 'sonner'

import { api, qk } from './api'

/** How many lines of a run the page keeps. */
const KEPT_LINES = 200

export function putInstallRun(queryClient: QueryClient, run: InstallRun): void {
  queryClient.setQueryData<InstallRun[]>(qk.installs, (runs = []) => [
    ...runs.filter((each) => each.root !== run.root),
    run,
  ])
}

export function putInstallOutput(
  queryClient: QueryClient,
  root: string,
  lines: readonly string[],
): void {
  queryClient.setQueryData<InstallRun[]>(qk.installs, (runs) =>
    runs?.map((run) =>
      run.root === root && run.status === 'running'
        ? { ...run, output: [...run.output, ...lines].slice(-KEPT_LINES) }
        : run,
    ),
  )
}

export function useInstallRuns(): readonly InstallRun[] {
  const { data } = useQuery({
    queryKey: qk.installs,
    queryFn: api.installRuns,
    // the events keep it; a reconnect reads it again
    staleTime: Number.POSITIVE_INFINITY,
  })
  return data ?? NO_RUNS
}

const NO_RUNS: readonly InstallRun[] = []

/** What a Domain's dependencies ask of the reader. */
export type DependencyView =
  /** Nothing: they are installed as pinned, or the Domain has nothing on disk to install. */
  | { kind: 'ready' }
  /** An install runs at the Domain's install root. */
  | { kind: 'installing'; state: DependencyState; run: InstallRun }
  /** Not installed, or not as pinned: Studio can install them. */
  | { kind: 'install'; state: Extract<DependencyState, { status: 'missing' | 'stale' }> }
  /** The last install failed: Studio can try again. */
  | {
      kind: 'failed'
      state: Extract<DependencyState, { status: 'install-failed' }>
      failure: InstallFailure
    }
  /** Not installed, and no lockfile pins them: Studio does not install, the reader does. */
  | { kind: 'unpinned'; state: Extract<DependencyState, { status: 'no-lockfile' }> }

/**
 * What `state`, read at `readAt` (ms), asks of the reader while `runs` stand. A run that
 * succeeded after the state was read still counts as under way: the state that follows it is on
 * its way.
 */
export function dependencyView(
  state: DependencyState | null,
  runs: readonly InstallRun[],
  readAt = Number.POSITIVE_INFINITY,
): DependencyView {
  if (!state) return { kind: 'ready' }
  const run = runs.find(
    (each) =>
      each.root === state.installRoot &&
      (each.status === 'running' ||
        (each.status === 'succeeded' &&
          needsInstall(state) &&
          Date.parse(each.endedAt ?? '') > readAt)),
  )
  if (run) return { kind: 'installing', state, run }
  switch (state.status) {
    case 'ok':
      return { kind: 'ready' }
    case 'missing':
    case 'stale':
      return { kind: 'install', state }
    case 'install-failed':
      return { kind: 'failed', state, failure: state.failure }
    case 'no-lockfile':
      return state.installed ? { kind: 'ready' } : { kind: 'unpinned', state }
  }
}

/** Each Domain's view, by id. */
export function useDependencyViews(): ReadonlyMap<string, DependencyView> {
  const runs = useInstallRuns()
  const { data: domains, dataUpdatedAt } = useQuery({
    queryKey: qk.workspace,
    queryFn: api.workspace,
  })
  return useMemo(
    () =>
      new Map(
        (domains ?? []).map((domain) => [
          domain.id,
          dependencyView(domain.dependencies, runs, dataUpdatedAt),
        ]),
      ),
    [dataUpdatedAt, domains, runs],
  )
}

/** One Domain's view. */
export function useDependencyView(domainId: string): DependencyView {
  return useDependencyViews().get(domainId) ?? READY
}

const READY: DependencyView = { kind: 'ready' }

/** Install the dependencies of Domains; the runs come back through the events. */
export function useInstall() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (domainIds: readonly string[] | undefined) => api.installDependencies(domainIds),
    onSuccess: (start: InstallStart) => {
      for (const run of start.runs) putInstallRun(queryClient, run)
      void queryClient.invalidateQueries({ queryKey: qk.workspace })
    },
    onError: (error) => toast.error(`Could not start the install — ${String(error)}`),
  })
}
