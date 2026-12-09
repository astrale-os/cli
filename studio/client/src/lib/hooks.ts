import type { LiveReader } from '@shared/contracts/live'
import type { DomainSummary, InstanceSchedules, ScheduleAction } from '@shared/contracts/project'
import type { EnvName } from '@shared/contracts/schema'
import type { DomainSourceRef } from '@shared/contracts/source'

import { KERNEL_DOMAIN_ID, KERNEL_ORIGIN, PROJECT_MAP_ID } from '@shared/contracts/project'
import { BUILD_SOURCE, liveSource } from '@shared/contracts/source'
import { publicationOf } from '@shared/contracts/versions'
import { errorMessage } from '@shared/error-message'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { useProjectView } from '@/studio/project/store'

import { api, qk, refusalOf, unreadableOf } from './api'
import { anatomyQueryOptions, bundleQueryOptions, invalidateDomainReads } from './domain-queries'
import { useUI } from './store'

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
  const workspace = useProjectDomains()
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

export function useProjectDomains() {
  return useQuery({ queryKey: qk.projectDomains, queryFn: api.projectDomains })
}

/**
 * The Project's folder. Opening another folder starts the page again (the `folder` event), so it
 * is read once per page, and again on a reconnect, since the Studio may have been started anew.
 */
export function useFolder() {
  return useQuery({ queryKey: qk.folder, queryFn: api.folder, staleTime: Infinity })
}

/** The instance this Project reads in Live, by name, once one was chosen. */
export function useLiveInstanceName(): string | undefined {
  const { data: folder } = useFolder()
  const root = folder?.root
  return useProjectView((state) => (root ? state.instances[root] : undefined))
}

/**
 * Whom Live reads the Project's instance as: the identity View as chose on it, else its root.
 * Undefined until an instance is chosen. Every Live read takes it.
 */
export function useLiveReader(): LiveReader | undefined {
  const instance = useLiveInstanceName()
  const as = useProjectView((state) =>
    state.viewer && state.viewer.instance === instance ? state.viewer.id : undefined,
  )
  return useMemo(
    () => (instance === undefined ? undefined : as === undefined ? { instance } : { instance, as }),
    [instance, as],
  )
}

/**
 * Where the Domains on screen are read from: the Live instance, as its reader, while Live is on
 * and one is chosen, else the Project's code. Every read of a Domain's Schema and anatomy takes it.
 */
export function useDomainSource(): DomainSourceRef {
  const reader = useLiveReader()
  const live = useProjectView((state) => state.mode === 'live')
  return useMemo(
    () => (live && reader ? liveSource(reader.instance, reader.as) : BUILD_SOURCE),
    [reader, live],
  )
}

/** The read-only Kernel, as the schema canvas lists it beside the workspace's Domains. */
const KERNEL_DOMAIN: DomainSummary = {
  id: KERNEL_DOMAIN_ID,
  origin: KERNEL_ORIGIN,
  path: '',
  schemaDir: '',
  dependencies: null,
  configFile: '',
}

/** A Publication read in Studio, by its Domain id: read-only, and nothing of it on disk. */
function publicationSummary(domainId: string): DomainSummary | undefined {
  const publication = publicationOf(domainId)
  if (!publication) return undefined
  return {
    id: domainId,
    origin: publication.origin,
    path: '',
    schemaDir: '',
    dependencies: null,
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
  const { data: workspace } = useProjectDomains()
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
/**
 * Every instance the CLI lists, kept fresh while `enabled`: Live, and the picker that enters it.
 * Disabled, it reads nothing and answers what an earlier listing left in the cache.
 */
export function useInstances(enabled = true) {
  const settled = useSchemaSettled(enabled)
  const { data: settings } = useSettings()
  return useQuery({
    queryKey: qk.instances,
    queryFn: api.instances,
    enabled: enabled && settled,
    staleTime: 30_000,
    refetchInterval: settings?.instancePollMs ?? 30_000,
  })
}
/** What runs on one instance. Each read spawns the CLI and reaches its Kernel: fetched on demand. */
export function useInstanceDomains(name: string | null | undefined) {
  return useQuery({
    queryKey: qk.instanceDomains(name ?? ''),
    queryFn: () => api.instanceDomains(name!),
    enabled: !!name,
    staleTime: 60_000,
  })
}
/**
 * What each Domain the Live reader sees on its instance depends on, and its icon, read from what
 * runs there: what Live's Overview draws its links from.
 */
export function useInstanceMap(reader: LiveReader | undefined) {
  return useQuery({
    queryKey: qk.instanceMap(reader ?? { instance: '' }),
    queryFn: () => api.instanceMap(reader!),
    enabled: reader !== undefined,
    staleTime: 60_000,
  })
}

/**
 * The Schedules of one Domain on one instance. A read spawns the CLI once per Schedule and twice
 * more: fetched only while the popover that shows them is open.
 */
export function useInstanceSchedules(name: string | undefined, origin: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.instanceSchedules(name ?? '', origin),
    queryFn: () => api.instanceSchedules(name!, origin),
    enabled: !!name && enabled,
    staleTime: 30_000,
  })
}

/** Pause or resume one Schedule, or run its callable now, on one instance. */
export function useScheduleActions(name: string, origin: string) {
  const client = useQueryClient()
  const key = qk.instanceSchedules(name, origin)
  const failed = (what: string) => (error: unknown) =>
    toast.error(`Couldn't ${what}: ${errorMessage(error)}`)
  return {
    act: useMutation({
      mutationFn: (v: { schedule: string; action: ScheduleAction }) =>
        api.scheduleAction(name, v.schedule, v.action),
      onError: failed('change the Schedule'),
      onSuccess: (result, { schedule, action }) => {
        if (!result.ok || !result.status) {
          toast.error(`Couldn't ${action} the Schedule: ${result.error ?? 'refused'}`)
          return
        }
        client.setQueryData<InstanceSchedules>(key, (data) =>
          data === undefined
            ? data
            : {
                ...data,
                schedules: data.schedules.map((item) =>
                  item.id === schedule
                    ? { ...item, status: result.status, error: undefined }
                    : item,
                ),
              },
        )
      },
    }),
    run: useMutation({
      mutationFn: (v: { call: string; input: unknown; label: string }) =>
        api.runSchedule(name, v.call, v.input),
      onError: failed('start the run'),
      onSuccess: (result, { label }) => {
        if (result.ok && result.execution) {
          toast.success(`Started ${label} (execution ${result.execution})`)
          return
        }
        toast.error(`Couldn't run ${label}: ${result.error ?? 'refused'}`)
      },
    }),
  }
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
 * A Domain's comments. The Project map names no Domain and keeps no comments file: each
 * of its cards files its threads under the Domain it stands for, so the map's id reads none.
 */
export function useComments(id?: string) {
  return useQuery({
    queryKey: qk.comments(id ?? ''),
    queryFn: () => api.comments(id!),
    enabled: !!id && id !== PROJECT_MAP_ID,
  })
}

/**
 * One per-domain read fanned out over every workspace domain, keeping each result
 * beside the domain that owns it. A background read waits behind the selected schema;
 * a `foreground` one is on screen now and does not.
 */
function useProjectResource<T>(
  foreground: boolean,
  queryKey: (id: string) => readonly unknown[],
  queryFn: (id: string) => Promise<T>,
) {
  const workspace = useProjectDomains()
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
export function useProjectComments({ foreground = false } = {}) {
  const { entries, isLoading, pending } = useProjectResource(foreground, qk.comments, api.comments)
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
export function useProjectDocuments() {
  const { entries } = useProjectResource(false, qk.documents, api.documents)
  return {
    data: entries.map(({ domain, data, error }) => {
      const unreadable = unreadableOf(error)
      // the Domain's document index, when it is not read whole: nothing is saved over it
      return { domain, documents: data, ...(unreadable ? { unreadable } : {}) }
    }),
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
      mutationFn: (v: { commentId: string; status: 'open' | 'closed' }) =>
        api.setCommentStatus(id, v.commentId, v.status),
      onSuccess: inval,
    }),
    remove: useMutation({
      onError,
      mutationFn: (commentId: string) => api.deleteComment(id, commentId),
      onSuccess: inval,
    }),
  }
}
