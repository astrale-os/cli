/**
 * Beside the Domain the bar reads, in Live, once: its deployment does not say what its functions
 * do, so the Behavior it shows is unknown where it would be read. The places it is missing say so
 * each in a word; why, and what to do, is said here on hover.
 */
import { noBehaviorOf } from '@shared/contracts/source'
import { useQuery } from '@tanstack/react-query'

import { bundleQueryOptions } from '@/lib/domain-queries'
import { useDomainSource } from '@/lib/hooks'

import { StateChip } from '../state-chip'
import { BEHAVIOR_UNKNOWN } from '../states'

export function BehaviorUnknownChip({ domainId }: { domainId: string }) {
  const source = useDomainSource()
  // read from what the Studio already holds for the Domain on screen, never asked for
  const { data } = useQuery({ ...bundleQueryOptions(domainId, source), enabled: false })
  if (source.kind !== 'live' || data === undefined || noBehaviorOf(data) !== 'instance') return null
  return (
    <StateChip state={BEHAVIOR_UNKNOWN} className="ml-1 shrink-0" data-domain-behavior="unknown" />
  )
}
