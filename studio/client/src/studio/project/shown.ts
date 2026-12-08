/**
 * What this page shows, said to its Studio for `astrale studio status`: Build or Live, and in Live
 * the instance, whom it is viewed as, and the Project's Domains the instance runs behind their
 * code. Said when it changes while the page is in front, and each time the page comes to the
 * front: the Studio shows what its page last in front said. It reads only what Live reads anyway,
 * the Project read and the instance's listing, never a judgement.
 */

import type { StudioShown } from '@shared/contracts/launch'

import { isReadOnlyDomainId } from '@shared/contracts/project'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'

import { api } from '@/lib/api'
import { projectQueryOptions } from '@/lib/domain-queries'
import { useProjectDomains } from '@/lib/hooks'
import { PAGE_ID } from '@/lib/page'

import { type DomainFacts, LOADING } from './facts'
import { behindOf } from './live'
import { useProjectView } from './store'
import { factOfReading } from './use-facts'
import { useLiveInstance } from './use-project'

/** Says what the page shows; `home`: the Projects home is on screen, which shows no Project. */
export function useShownReport(home: boolean): void {
  const live = useProjectView((state) => state.mode === 'live')
  const { name, installed } = useLiveInstance()
  const viewer = useProjectView((state) =>
    state.viewer !== undefined && state.viewer.instance === name ? state.viewer.name : undefined,
  )
  const { data: summaries } = useProjectDomains()
  const project = useQuery({ ...projectQueryOptions, enabled: live })
  const behind = useMemo(() => {
    if (!live || installed.status !== 'ready' || !summaries || !project.data) return null
    const read = project.data
    const domains = summaries
      .filter((summary) => !isReadOnlyDomainId(summary.id))
      .map((summary): DomainFacts => {
        const facts = read.domains.find((entry) => entry.domainId === summary.id)
        return {
          summary,
          local: factOfReading(facts?.local),
          standing: factOfReading(facts?.standing),
          dependencies: factOfReading(facts?.dependencies),
          changes: LOADING,
          compatibility: LOADING,
        }
      })
    return behindOf(domains, installed.domains, installed.partial) ?? null
  }, [live, installed, summaries, project.data])

  const shown: StudioShown | null = home
    ? null
    : live
      ? {
          mode: 'live',
          ...(name === undefined ? {} : { instance: name }),
          ...(viewer === undefined ? {} : { viewAs: viewer }),
          behind,
        }
      : { mode: 'build' }
  const said = JSON.stringify(shown)
  useEffect(() => {
    const now = JSON.parse(said) as StudioShown | null
    const say = () => {
      if (document.visibilityState === 'visible') void api.shown(PAGE_ID, now).catch(() => {})
    }
    say()
    window.addEventListener('focus', say)
    document.addEventListener('visibilitychange', say)
    return () => {
      window.removeEventListener('focus', say)
      document.removeEventListener('visibilitychange', say)
    }
  }, [said])
}
