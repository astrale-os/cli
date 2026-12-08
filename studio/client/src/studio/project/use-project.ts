/** What the Project's header and its map both read: the same queries, shared. */

import type { InstanceInfo, InstanceMapDomain } from '@shared/contracts/project'

import { isReadOnlyDomainId } from '@shared/contracts/project'
import { useMemo } from 'react'

import {
  useInstanceDomains,
  useInstanceMap,
  useInstances,
  useLiveInstanceName,
  useLiveReader,
  useFolder,
  useProjectDomains,
} from '@/lib/hooks'

import { type InstalledDomain, installedDomains } from './live'
import { targetOf } from './map'
import { useMapView } from './selection'
import { useProjectView } from './store'
import { useFacts } from './use-facts'

/** Every Domain of the Project, with where each stands against what is published. */
export function useProjectFacts() {
  const { data } = useProjectDomains()
  const projectDomains = useMemo(
    () => (data ?? []).filter((domain) => !isReadOnlyDomainId(domain.id)),
    [data],
  )
  const selected = useMapView((state) => state.selected)
  const everything = useMapView((state) => state.everything)
  const facts = useFacts(projectDomains, targetOf(selected), everything)
  return { ...facts, projectDomains }
}

type Installed =
  | { status: 'none' }
  | { status: 'reading' }
  | { status: 'failed'; message: string }
  | {
      status: 'ready'
      /** what the instance's listing names, and every Domain it gave the Schema of */
      domains: InstalledDomain[]
      /** the listing may leave Domains out: one it does not name is not listed, never not installed */
      partial: boolean
      /**
       * what each Domain the instance gave the Schema of depends on, and its icon; undefined until
       * it answers, or when it cannot (`InstanceMapDomain`)
       */
      map?: readonly InstanceMapDomain[]
    }

export interface LiveInstance {
  /** the Project's folder, which its choice is remembered by */
  root: string | undefined
  name: string | undefined
  /** its entry in the CLI's list, once listed */
  info: InstanceInfo | undefined
  installed: Installed
  reread: () => void
}

/**
 * The instance the Project is read Live on, and what is installed there. Only Live reads it: in
 * Build the name is the Project's remembered choice, and nothing of the instance is asked.
 */
export function useLiveInstance(): LiveInstance {
  const { data: folder } = useFolder()
  const root = folder?.root
  const live = useProjectView((state) => state.mode === 'live')
  const name = useLiveInstanceName()
  const reader = useLiveReader()
  const { data: instances } = useInstances(live)
  const query = useInstanceDomains(live ? name : undefined)
  const mapQuery = useInstanceMap(live ? reader : undefined)
  const map = mapQuery.data?.ok ? mapQuery.data.domains : undefined
  const installed = useMemo((): Installed => {
    if (!live || !name) return { status: 'none' }
    if (query.data?.ok)
      return {
        status: 'ready',
        domains: installedDomains(query.data.domains, map),
        partial: query.data.partial !== false,
        ...(map ? { map } : {}),
      }
    if (query.data) return { status: 'failed', message: query.data.error ?? 'No answer.' }
    if (query.error) return { status: 'failed', message: String(query.error) }
    return { status: 'reading' }
  }, [live, name, query.data, query.error, map])
  return {
    root,
    name,
    info: instances?.instances.find((instance) => instance.name === name),
    installed,
    reread: () => {
      void query.refetch()
      void mapQuery.refetch()
    },
  }
}
