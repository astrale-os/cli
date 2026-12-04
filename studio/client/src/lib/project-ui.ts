import type { ProjectUiState } from '@shared/contracts/project'

import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { api, qk, unreadableOf } from './api'
import { sayOnScreen } from './notices'
import { hydrateProjectUi, uiProjectSnapshot, useUI } from './store'

/** `readerDomainId`: null forgets the last Domain read, none keeps it. */
type ProjectUiUpdate = Omit<ProjectUiState, 'readerDomainId' | 'project'> & {
  readerDomainId?: string | null
}

function snapshot(): ProjectUiUpdate {
  return { version: 1, ...uiProjectSnapshot() }
}

/**
 * Hydrate the UI store from the workspace's machine-side file, then keep its persistent
 * projection in that file. A brief debounce coalesces a panel resize without delaying ordinary
 * navigation noticeably.
 */
export function useProjectUiSync(): boolean {
  const query = useQuery({
    queryKey: qk.projectState,
    queryFn: api.projectState,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const hydrated = useRef(false)

  // a file not read whole: the Studio opens on its defaults, saves nothing over it, and says so
  const unreadable = unreadableOf(query.error)?.sentence
  useEffect(() => {
    if (unreadable) sayOnScreen(unreadable)
  }, [unreadable])

  useEffect(() => {
    if (!query.data || hydrated.current) return
    hydrateProjectUi(query.data)
    hydrated.current = true
  }, [query.data])

  useEffect(() => {
    if (!query.data) return
    let last = JSON.stringify(snapshot())
    let pending: ProjectUiUpdate | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    // the Project this page read its state from: what it saves is that Project's alone
    const project = query.data.project

    const flush = () => {
      timer = undefined
      if (!pending) return
      const next = pending
      pending = undefined
      void api.updateProjectState(next, project).catch((error: unknown) => {
        console.error('Could not persist the Project UI state', error)
      })
    }
    const changed = () => {
      const next = snapshot()
      const serialized = JSON.stringify(next)
      if (serialized === last) return
      last = serialized
      pending = next
      if (timer) clearTimeout(timer)
      timer = setTimeout(flush, 120)
    }

    const stop = useUI.subscribe(changed)
    return () => {
      stop()
      if (timer) clearTimeout(timer)
      flush()
    }
  }, [query.data])

  return query.data !== undefined || query.isError
}
