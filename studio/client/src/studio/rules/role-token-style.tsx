import { useRule } from '@astrale-os/visual/react'
import { useId, useMemo } from 'react'

import { roleAnaphorsOf, roleTokenCss, roleTokensOf } from './role-tokens'

/** A class that names one rule's scope, for the stylesheet drawn inside it. */
export const useScopeClass = (): string => `rule-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

/** The Role tokens of the reading in the scope around it (`roleTokensOf`), drawn for it alone. */
export function RoleTokenStyle({ scope }: { scope: string }) {
  const { text, rule } = useRule()
  const css = useMemo(
    () =>
      roleTokenCss(scope, roleTokensOf(text, rule.catalogue), roleAnaphorsOf(text, rule.catalogue)),
    [scope, text, rule],
  )
  return css === '' ? null : <style data-role-tokens="">{css}</style>
}
