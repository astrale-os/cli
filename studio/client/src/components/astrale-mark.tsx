import type { SVGProps } from 'react'

/*
 * The Astrale symbol, in the current text color. Its geometry is the UI library's
 * (`@astrale-os/ui/brand/geometry`, the `symbol` lockup), copied: the Studio does not depend on
 * that package. `astrale-mark.test.ts` fails when the copy drifts from the version this
 * repository installs. The symbol and the Astrale name are trademarks of Astrale.
 */
export const ASTRALE_SYMBOL = {
  viewBox: '0 0 87.68 87.68',
  transform: 'translate(-6.16 -2.21)',
  path: 'M68.72 10.18A150 150 0 0 0 93.84 53.7A44 44 0 0 1 75.13 86.12A150 150 0 0 0 24.87 86.12A44 44 0 0 1 6.16 53.7A150 150 0 0 0 31.28 10.18A44 44 0 0 1 68.72 10.18ZM28 50A22 22 0 1 0 72 50A22 22 0 1 0 28 50Z',
} as const

export function AstraleMark(props: Omit<SVGProps<SVGSVGElement>, 'viewBox' | 'children'>) {
  return (
    <svg viewBox={ASTRALE_SYMBOL.viewBox} fill="currentColor" aria-hidden="true" {...props}>
      <path fillRule="evenodd" transform={ASTRALE_SYMBOL.transform} d={ASTRALE_SYMBOL.path} />
    </svg>
  )
}
