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

/**
 * Keep `run` as what stands at its root, unless the page already holds a later word on it. The
 * reply to an Install click says the run is running; a quick failure can be announced, and land,
 * before that reply does, which would otherwise leave the page installing for good.
 */
export function putInstallRun(queryClient: QueryClient, run: InstallRun): void {
  queryClient.setQueryData<InstallRun[]>(qk.installs, (runs = []) => {
    const held = runs.find((each) => each.root === run.root)
    if (held && supersedes(held, run)) return runs
    return [...runs.filter((each) => each.root !== run.root), run]
  })
}

/** Whether `held` says more than `run` at their root: a later run, or the same one ended. */
function supersedes(held: InstallRun, run: InstallRun): boolean {
  const heldStart = Date.parse(held.startedAt)
  const runStart = Date.parse(run.startedAt)
  if (heldStart !== runStart) return heldStart > runStart
  return held.status !== 'running' && run.status === 'running'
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

function useInstallRuns(): readonly InstallRun[] {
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
  /**
   * Not installed, and no lockfile pins them: Studio installs them when the reader asks, and the
   * install writes the lockfile. `failure` when the last one at the install root failed.
   */
  | {
      kind: 'unpinned'
      state: Extract<DependencyState, { status: 'no-lockfile' }>
      failure?: InstallFailure
    }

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
  const unpinned = state.status === 'no-lockfile' && !state.installed
  const run = runs.find(
    (each) =>
      each.root === state.installRoot &&
      (each.status === 'running' ||
        (each.status === 'succeeded' &&
          (needsInstall(state) || unpinned) &&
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
    case 'no-lockfile': {
      if (state.installed) return { kind: 'ready' }
      const failed = runs.find((each) => each.root === state.installRoot && each.failure)
      return { kind: 'unpinned', state, ...(failed?.failure ? { failure: failed.failure } : {}) }
    }
  }
}

/** Each Domain's view, by id. */
export function useDependencyViews(): ReadonlyMap<string, DependencyView> {
  const runs = useInstallRuns()
  const { data: domains, dataUpdatedAt } = useQuery({
    queryKey: qk.projectDomains,
    queryFn: api.projectDomains,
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

/** What an install asks for: the Domains (every one that needs it when none), and whether it may
 *  write the lockfile of those no lockfile pins. */
interface InstallRequest {
  domainIds: readonly string[] | undefined
  writeLockfile?: boolean
}

/** Install the dependencies of Domains; the runs come back through the events. */
export function useInstall() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ domainIds, writeLockfile }: InstallRequest) =>
      api.installDependencies(domainIds, writeLockfile),
    onSuccess: (start: InstallStart) => {
      for (const run of start.runs) putInstallRun(queryClient, run)
      void queryClient.invalidateQueries({ queryKey: qk.projectDomains })
    },
    onError: (error) => toast.error(`Could not start the install — ${String(error)}`),
  })
}
