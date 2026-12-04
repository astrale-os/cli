import type { EnvName } from '@shared/contracts/schema'
import type { DomainSourceRef } from '@shared/contracts/source'
import type { DomainSummary } from '@shared/contracts/workspace'

import { BUILD_SOURCE, liveSource } from '@shared/contracts/source'
import { publicationOf } from '@shared/contracts/versions'
import { KERNEL_DOMAIN_ID, KERNEL_ORIGIN, WORKSPACE_MAP_ID } from '@shared/contracts/workspace'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { useProjectView } from '@/studio/project/store'

import { api, qk, refusalOf, unreadableOf } from './api'
import { anatomyQueryOptions, bundleQueryOptions, invalidateDomainReads } from './domain-queries'
import { useUI } from './store'
import { type ViewsModel, buildViewsModel } from './views'

/** However slow the schema is, nothing waits on it longer than this. */
const DEFER_CEILING_MS = 5_000

/**
 * Has the canvas got its schema yet — or is there no domain to wait for?
 *
 * A browser opens six connections to one origin, and several studio reads shell out
 * to the CLI: a process start each, seconds apiece. Fired alongside the canvas
 * queries they took the slots the canvas was waiting on, so the schema landed AFTER
 * the update badge and the harness probe. They wait their turn now — but only for a
 * few seconds: the instance switcher and the agent are not the canvas's dependants,
 * and a domain being indexed for the first time can keep it waiting a while.
 *
 * Exported for the model catalog, which lives in `chats.ts` and is the heaviest of
 * these reads — one ACP session per installed agent.
 */
export function useSchemaSettled(enabled = true): boolean {
  const selectedDomainId = useUI((state) => state.selectionDomainId)
  const workspace = useWorkspace()
  const domainId = selectedDomainId ?? workspace.data?.[0]?.id
  const source = useDomainSource()
  const bundle = useQuery({
    ...bundleQueryOptions(domainId ?? '', source),
    enabled: enabled && !!domainId,
  })
  const anatomy = useQuery({
    ...anatomyQueryOptions(domainId ?? '', source),
    enabled: enabled && !!domainId,
  })
  const [expiredDomainId, setExpiredDomainId] = useState<string>()
  useEffect(() => {
    if (!enabled || !domainId) return undefined
    const timer = setTimeout(() => setExpiredDomainId(domainId), DEFER_CEILING_MS)
    return () => clearTimeout(timer)
  }, [domainId, enabled])
  return (
    !enabled || !domainId || expiredDomainId === domainId || (settled(bundle) && settled(anatomy))
  )
}

/** A query has answered, one way or the other. */
const settled = (q: { data?: unknown; isError: boolean }) => q.data !== undefined || q.isError

export function useWorkspace() {
  return useQuery({ queryKey: qk.workspace, queryFn: api.workspace })
}

/** How often the folder's git state is read again while the Studio is in front. */
const REPOSITORY_REFRESH_MS = 15_000

/**
 * The Workspace's folder and its git repository. Git changes outside the Studio (a commit, a
 * checkout, a new worktree), so it is read again when the window comes back to the front and at
 * a slow beat while it stays there; a change the Studio sees in a Domain's sources reads it too.
 */
export function useRepository() {
  return useQuery({
    queryKey: qk.repository,
    queryFn: api.repository,
    refetchOnWindowFocus: true,
    refetchInterval: REPOSITORY_REFRESH_MS,
  })
}

/** The instance this Project reads in Live, by name, once one was chosen. */
export function useLiveInstanceName(): string | undefined {
  const { data: repository } = useRepository()
  const root = repository?.root
  return useProjectView((state) => (root ? state.instances[root] : undefined))
}

/**
 * Where the Domains on screen are read from: the Live instance while Live is on and one is
 * chosen, else the Project's code. Every read of a Domain's Schema and anatomy takes it.
 */
export function useDomainSource(): DomainSourceRef {
  const instance = useLiveInstanceName()
  const live = useProjectView((state) => state.mode === 'live')
  return useMemo(
    () => (live && instance !== undefined ? liveSource(instance) : BUILD_SOURCE),
    [instance, live],
  )
}

/** The read-only Kernel, as the schema canvas lists it beside the workspace's Domains. */
export const KERNEL_DOMAIN: DomainSummary = {
  id: KERNEL_DOMAIN_ID,
  origin: KERNEL_ORIGIN,
  path: '',
  schemaDir: '',
  dependencies: null,
  hasGit: false,
  configFile: '',
}

/** A Publication read in Studio, by its Domain id: read-only, and nothing of it on disk. */
export function publicationSummary(domainId: string): DomainSummary | undefined {
  const publication = publicationOf(domainId)
  if (!publication) return undefined
  return {
    id: domainId,
    origin: publication.origin,
    path: '',
    schemaDir: '',
    dependencies: null,
    hasGit: false,
    configFile: '',
  }
}

/**
 * The Domains the schema canvas can draw: the Publication being read, if one is, then the
 * Kernel, then the workspace's. The Publication comes first: it is the Domain of its own origin
 * the reader asked for, ahead of a Project copy of it. Only the schema canvas reads the Kernel
 * and Publications; the agent, comments, Core, Tests and Process keep to the workspace. A
 * workspace that holds the Kernel's own sources already draws it from there.
 */
export function useSchemaDomains(): { data: DomainSummary[] | undefined } {
  const { data: workspace } = useWorkspace()
  const readerDomainId = useUI((state) => state.readerDomainId)
  const data = useMemo(() => {
    if (!workspace) return undefined
    const publication = readerDomainId ? publicationSummary(readerDomainId) : undefined
    const kernel = workspace.some((domain) => domain.origin === KERNEL_ORIGIN)
      ? []
      : [KERNEL_DOMAIN]
    return [...(publication ? [publication] : []), ...kernel, ...workspace]
  }, [readerDomainId, workspace])
  return { data }
}
export function useStudioRuntime() {
  return useQuery({
    queryKey: qk.studioRuntime,
    queryFn: api.studioRuntime,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  })
}
export function useCatalog() {
  return useQuery({ queryKey: qk.catalog, queryFn: api.catalog })
}
export function useInstances() {
  const settled = useSchemaSettled()
  const { data: settings } = useSettings()
  return useQuery({
    queryKey: qk.instances,
    queryFn: api.instances,
    enabled: settled,
    staleTime: 30_000,
    refetchInterval: settings?.instancePollMs ?? 30_000,
  })
}
/** What runs on one instance. Each read spawns the CLI and reaches its Kernel: fetched on demand. */
export function useInstanceDomains(name: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.instanceDomains(name ?? ''),
    queryFn: () => api.instanceDomains(name!),
    enabled: !!name && enabled,
    staleTime: 60_000,
  })
}
/** A Domain's Schema bundle, from the source on screen. */
export function useBundle(id?: string) {
  const source = useDomainSource()
  return useQuery({ ...bundleQueryOptions(id ?? '', source), enabled: !!id })
}
/** A Domain's anatomy, from the source on screen. */
export function useAnatomy(id?: string) {
  const source = useDomainSource()
  return useQuery({ ...anatomyQueryOptions(id ?? '', source), enabled: !!id })
}
/** Lazily start the domain frontend and resolve target candidates for one view. */
export function useViewRuntime(id?: string, slug?: string, enabled = true) {
  return useQuery({
    queryKey: qk.viewRuntime(id ?? '', slug ?? ''),
    queryFn: () => api.viewRuntime(id!, slug!),
    enabled: enabled && !!id && !!slug,
    staleTime: 60_000,
    refetchInterval: false,
  })
}
/** Declared views cross-referenced with the schema + client routes (binding + drift). */
export function useViewsModel(id?: string): ViewsModel {
  const { data: anatomy } = useAnatomy(id)
  const { data: bundle } = useBundle(id)
  return useMemo(() => buildViewsModel(anatomy, bundle), [anatomy, bundle])
}
/** Staleness for the header Update badge — checked on load, then occasionally
 *  (the check shells out to the CLI + registry, so keep the cadence relaxed). */
export function useUpdates(id?: string) {
  const { data: settings } = useSettings()
  const settled = useSchemaSettled()
  return useQuery({
    queryKey: qk.updates(id ?? ''),
    queryFn: () => api.updates(id!),
    enabled: !!id && settled,
    staleTime: 5 * 60_000,
    refetchInterval: settings?.updatesPollMs ?? 10 * 60_000,
  })
}

export function useAgentSession(chatId?: string) {
  return useQuery({ queryKey: qk.agentSession(chatId), queryFn: () => api.agentSession(chatId) })
}
export function useAgentSystemPrompt(enabled = true) {
  return useQuery({
    queryKey: qk.agentSystemPrompt,
    queryFn: api.agentSystemPrompt,
    enabled,
    staleTime: 300_000,
  })
}

export function useHarness(enabled = true) {
  return useQuery({
    queryKey: qk.harness,
    queryFn: api.harness,
    enabled,
    staleTime: 15_000,
  })
}
export function useHarnessGateway(enabled = true) {
  return useQuery({
    queryKey: qk.harnessGateway,
    queryFn: api.harnessGateway,
    enabled,
  })
}
export function useLoadout(chatId?: string, enabled = true) {
  // Probes the chat's own local harness — behind the canvas, and cached for a
  // while. `enabled` is for the caller that must not probe before it knows WHICH
  // chat: the key carries the chat id, so a render that has not learned it yet
  // would spend a whole ACP session on a query nothing reads again.
  const settled = useSchemaSettled()
  return useQuery({
    queryKey: qk.loadout(chatId),
    queryFn: () => api.loadout(false, chatId),
    enabled: enabled && settled,
    staleTime: 60_000,
  })
}
export function useUsage() {
  return useQuery({ queryKey: qk.usage, queryFn: api.usage })
}
export function useEnv(id: string, env: EnvName) {
  // refetches on any domain SSE (env.ts edits invalidate 'env') — see useInvalidateDomain
  return useQuery({ queryKey: qk.env(id, env), queryFn: () => api.env(id, env) })
}
/**
 * A Domain's comments. The Workspace map names no Domain and keeps no comments file: each
 * of its cards files its threads under the Domain it stands for, so the map's id reads none.
 */
export function useComments(id?: string) {
  return useQuery({
    queryKey: qk.comments(id ?? ''),
    queryFn: () => api.comments(id!),
    enabled: !!id && id !== WORKSPACE_MAP_ID,
  })
}

/**
 * One per-domain read fanned out over every workspace domain, keeping each result
 * beside the domain that owns it. A background read waits behind the selected schema;
 * a `foreground` one is on screen now and does not.
 */
function useWorkspaceResource<T>(
  foreground: boolean,
  queryKey: (id: string) => readonly unknown[],
  queryFn: (id: string) => Promise<T>,
) {
  const workspace = useWorkspace()
  const domains = workspace.data ?? []
  const schemaSettled = useSchemaSettled(!foreground)
  const enabled = foreground || schemaSettled
  const results = useQueries({
    queries: domains.map((domain) => ({
      queryKey: queryKey(domain.id),
      queryFn: () => queryFn(domain.id),
      enabled,
    })),
  })
  const entries = domains.map((domain, index) => {
    const result = results[index]
    return {
      domain,
      data: result?.data,
      error: result?.error ?? undefined,
      refetch: result?.refetch,
      loading: enabled && !(result && settled(result)),
    }
  })
  return {
    entries,
    // A background read never owns another surface's loader. Once any store is
    // usable the tab renders it progressively rather than blanking all.
    isLoading:
      workspace.isLoading || (enabled && results.length > 0 && results.every((r) => !settled(r))),
    pending: entries.filter((entry) => entry.loading).length,
  }
}

/** Every domain's comments, retaining the owner needed for mutations and navigation. */
export function useWorkspaceComments({ foreground = false } = {}) {
  const { entries, isLoading, pending } = useWorkspaceResource(
    foreground,
    qk.comments,
    api.comments,
  )
  return {
    data: entries.map(({ domain, data, error, refetch, loading }) => {
      const unreadable = unreadableOf(error)
      return {
        domain,
        store: data,
        loading,
        // the Domain's comments file, when it is not read whole: nothing is saved over it
        ...(unreadable ? { unreadable, retry: () => void refetch?.() } : {}),
      }
    }),
    isLoading,
    pending,
  }
}
export function useSettings() {
  return useQuery({ queryKey: qk.settings, queryFn: api.settings })
}
/** A Domain's Datasets, as one query: the hook below and a fetch outside React share it. */
export const datasetsQueryOptions = (id: string) => ({
  queryKey: qk.datasets(id),
  queryFn: () => api.datasets(id),
})

/** A Domain's Datasets. They are extracted on demand: `enabled: false` waits to be asked. */
export function useDatasets(id?: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...datasetsQueryOptions(id ?? ''), enabled: !!id && enabled })
}

/** Every domain's attached context, retaining where each document is stored. */
export function useWorkspaceDocuments() {
  const { entries, isLoading, pending } = useWorkspaceResource(false, qk.documents, api.documents)
  return {
    data: entries.map(({ domain, data, error, loading }) => {
      const unreadable = unreadableOf(error)
      // the Domain's document index, when it is not read whole: nothing is saved over it
      return { domain, documents: data, loading, ...(unreadable ? { unreadable } : {}) }
    }),
    isLoading,
    pending,
  }
}

/** Invalidate a domain's derived reads (used by the SSE bridge). Memoized so its
 *  identity is stable — otherwise it churns the SSE onEvent callback, which would
 *  tear down and reopen the events stream on every render and drop live frames. */
export function useInvalidateDomain() {
  const qc = useQueryClient()
  return useCallback((id: string) => invalidateDomainReads(qc, id), [qc])
}

export function useCommentMutations(id: string) {
  const qc = useQueryClient()
  const inval = () => qc.invalidateQueries({ queryKey: qk.comments(id) })
  // A dropped write must never look like it worked: every comment mutation
  // surfaces its failure, so the UI never silently discards what was typed.
  const onError = (error: unknown) => {
    toast.error(refusalOf(error))
    // a store not read whole is shown as such where its threads would be
    if (unreadableOf(error)) void inval()
  }
  return {
    create: useMutation({
      onError,
      mutationFn: (b: Parameters<typeof api.createComment>[1]) => api.createComment(id, b),
      onSuccess: inval,
    }),
    reply: useMutation({
      onError,
      mutationFn: (v: { commentId: string; entry: Parameters<typeof api.replyComment>[2] }) =>
        api.replyComment(id, v.commentId, v.entry),
      onSuccess: inval,
    }),
    setStatus: useMutation({
      onError,
      mutationFn: (v: { commentId: string; status: 'open' | 'closed'; closeNote?: string }) =>
        api.setCommentStatus(id, v.commentId, v.status, v.closeNote),
      onSuccess: inval,
    }),
    remove: useMutation({
      onError,
      mutationFn: (commentId: string) => api.deleteComment(id, commentId),
      onSuccess: inval,
    }),
    merge: useMutation({
      onError,
      mutationFn: (text: string) => api.mergeReply(id, text),
      onSuccess: inval,
    }),
  }
}
