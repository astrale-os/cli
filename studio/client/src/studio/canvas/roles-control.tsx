/**
 * The Rules canvas's Roles button: it turns the canvas to the Roles the Domain's release binds,
 * and back to its rules. Worn as the Constants button is on Structure: its glyph, its word, how
 * many Roles, or `?` where they cannot be read.
 */

import { KeyRound } from 'lucide-react'

import { CanvasModeToggle } from './toolbar'

export function RolesControl({
  count,
  on,
  onChange,
}: {
  /** the Roles bound; undefined where they cannot be read */
  count: number | undefined
  on: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <CanvasModeToggle
      icon={<KeyRound />}
      label="Roles"
      count={count ?? '?'}
      pressed={on}
      title={on ? 'Back to the rules' : 'Show the Roles it binds'}
      onClass="bg-rule-who/12 text-rule-who"
      testId="roles-control"
      onClick={() => onChange(!on)}
    />
  )
}
