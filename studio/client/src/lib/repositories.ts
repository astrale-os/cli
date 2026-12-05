/**
 * The Project's repositories, as the page follows them: what the Studio last read of each, a look
 * again when the page regains focus, and the Domains whose code a fast-forward just moved.
 *
 * The Studio keeps them current by itself (`server/workspace/repositories/keeper.ts`); the page
 * only says what keeping them current takes the person, and nothing else.
 */

import type { ProjectRepositories } from '@shared/contracts/repositories'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { create } from 'zustand'

import { api, qk } from './api'

/** The Project's repositories, as the Studio last read them; refreshed by its events. */
export function useRepositories(enabled = true) {
  return useQuery({
    queryKey: qk.repositories,
    queryFn: api.repositories,
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/**
 * Regaining focus, the page asks the Studio to look again: what was not fetched lately is. The
 * Studio answers at once with what it knows, and tells the page again once it looked.
 */
export function useRepositoriesOnFocus(enabled: boolean): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    const look = () => {
      if (document.visibilityState !== 'visible') return
      api
        .syncRepositories()
        .then((standing: ProjectRepositories) =>
          queryClient.setQueryData(qk.repositories, standing),
        )
        // a Studio that cannot answer now is asked again at the next focus
        .catch(() => {})
    }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [enabled, queryClient])
}

/** How long a Domain whose code just moved stays marked: one glow, then nothing. */
export const REFRESHED_MS = 1_600

/**
 * The Domains whose code a fast-forward just moved under the person: their card on the Project's
 * map, or their frame on a canvas, glows once.
 */
export const useRefreshed = create<{
  readonly domains: ReadonlySet<string>
  mark: (domainIds: readonly string[]) => void
}>((set) => ({
  domains: new Set(),
  mark: (domainIds) => {
    if (domainIds.length === 0) return
    set((state) => ({ domains: new Set([...state.domains, ...domainIds]) }))
    setTimeout(
      () =>
        set((state) => ({
          domains: new Set([...state.domains].filter((id) => !domainIds.includes(id))),
        })),
      REFRESHED_MS,
    )
  },
}))
