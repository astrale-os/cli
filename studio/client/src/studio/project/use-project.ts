/** What the Project's header and its map both read: the same queries, shared. */

import type { InstanceInfo } from '@shared/contracts/project'

import { isReadOnlyDomainId } from '@shared/contracts/project'
import { useMemo } from 'react'

import {
  useInstanceDomains,
  useInstances,
  useLiveInstanceName,
  useRepository,
  useProjectDomains,
} from '@/lib/hooks'

import { type InstalledDomain, installedDomains } from './live'
import { targetOf } from './map'
import { useMapView } from './selection'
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

export type Installed =
  | { status: 'none' }
  | { status: 'reading' }
  | { status: 'failed'; message: string }
  | { status: 'ready'; domains: InstalledDomain[] }

export interface LiveInstance {
  /** the Project's folder, which its choice is remembered by */
  root: string | undefined
  name: string | undefined
  /** its entry in the CLI's list, once listed */
  info: InstanceInfo | undefined
  installed: Installed
  reread: () => void
}

/** The instance the Project is read Live on, and what is installed there. */
export function useLiveInstance(): LiveInstance {
  const { data: repository } = useRepository()
  const root = repository?.root
  const name = useLiveInstanceName()
  const { data: instances } = useInstances()
  const query = useInstanceDomains(name)
  const installed = useMemo((): Installed => {
    if (!name) return { status: 'none' }
    if (query.data?.ok) return { status: 'ready', domains: installedDomains(query.data.domains) }
    if (query.data) return { status: 'failed', message: query.data.error ?? 'No answer.' }
    if (query.error) return { status: 'failed', message: String(query.error) }
    return { status: 'reading' }
  }, [name, query.data, query.error])
  return {
    root,
    name,
    info: instances?.instances.find((instance) => instance.name === name),
    installed,
    reread: () => void query.refetch(),
  }
}
