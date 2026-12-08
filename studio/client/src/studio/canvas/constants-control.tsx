/**
 * The Structure canvas's Constants button: it shows or hides the module that holds what the
 * Domain ships with its Schema, its constants by Class. Beside the Domains button, worn alike:
 * its glyph, its word, its count.
 */

import { Diamond } from 'lucide-react'

import { CanvasModeToggle } from './toolbar'

export function ConstantsControl({
  count,
  shown,
  onChange,
}: {
  count: number
  shown: boolean
  onChange: (shown: boolean) => void
}) {
  return (
    <CanvasModeToggle
      icon={<Diamond />}
      label="Constants"
      count={count}
      pressed={shown}
      title={shown ? 'Hide the constants' : 'Show the constants'}
      onClass="bg-schema-core/12 text-schema-core"
      testId="constants-control"
      onClick={() => onChange(!shown)}
    />
  )
}
