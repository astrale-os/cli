import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { noCodeOf } from '@shared/contracts/source'
import { type ReactNode, useCallback, useContext, useMemo } from 'react'

import { originShort } from '../lenses/structure'
import { CodeProvider } from './code'
import { codeMarksOf } from './code-marks'
import { InspectorPlaceContext, openTarget } from './parts'

/**
 * A Domain's code around a page about it: readable in Build, where the Studio holds its sources,
 * the calls marked, and what a marked call names opened where the page opens its links.
 */
export function DomainCode({
  bundle,
  children,
}: {
  bundle: StudioSchemaBundle
  children: ReactNode
}) {
  const domain = bundle.ir === null ? undefined : originShort(bundle.ir.domain)
  const place = useContext(InspectorPlaceContext)
  const marks = useMemo(() => codeMarksOf(bundle, domain), [bundle, domain])
  const go = useCallback(
    (target: string) => (place?.open ?? openTarget)(target, bundle.domainId),
    [place, bundle.domainId],
  )
  return (
    <CodeProvider
      domainId={bundle.domainId}
      {...(domain === undefined ? {} : { domain })}
      readable={bundle.ir !== null && noCodeOf(bundle) === undefined}
      marks={marks}
      go={go}
    >
      {children}
    </CodeProvider>
  )
}
