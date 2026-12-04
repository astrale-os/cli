/** What the Project's header and its map both read: the same queries, shared. */

import type { InstanceInfo } from '@shared/contracts/workspace'

import { isReadOnlyDomainId } from '@shared/contracts/workspace'
import { useMemo } from 'react'

import { useInstanceDomains, useInstances, useRepository, useWorkspace } from '@/lib/hooks'

import { targetOf } from '../workspace/project'
import { useWorkspaceView } from '../workspace/selection'
import { useWorkspaceFacts } from '../workspace/use-facts'
import { type InstalledDomain, installedDomains } from './live'
import { useProjectView } from './store'

/** Every Domain of the Project, with where each stands against what is published. */
export function useProjectFacts() {
  const { data } = useWorkspace()
  const workspaceDomains = useMemo(
    () => (data ?? []).filter((domain) => !isReadOnlyDomainId(domain.id)),
    [data],
  )
  const selected = useWorkspaceView((state) => state.selected)
  const everything = useWorkspaceView((state) => state.everything)
  const facts = useWorkspaceFacts(workspaceDomains, targetOf(selected), everything)
  return { ...facts, workspaceDomains }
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
/** The instance this Project reads in Live, by name, once one was chosen. */
export function useLiveInstanceName(): string | undefined {
  const { data: repository } = useRepository()
  const root = repository?.root
  return useProjectView((state) => (root ? state.instances[root] : undefined))
}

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
