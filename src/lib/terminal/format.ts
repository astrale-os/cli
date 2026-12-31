import type { IdentityProfile } from '../../state/index'

// ESC[…m — built without a control char in the source so no lint disable is needed.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

/** Drop every SGR escape, leaving what the terminal actually prints. */
export function stripAnsi(s: string): string {
  return s.replace(ANSI, '')
}

/** Printable width of a string, ignoring ANSI color codes. */
export function visibleWidth(s: string): number {
  return stripAnsi(s).length
}

/** An account the way a mail client shows one: `Name <email>`, or whichever of the two is known. */
export function mailbox(profile: IdentityProfile): string {
  // WorkOS gives an account without a name its email as one.
  if (profile.name === undefined || profile.name === profile.email) return profile.email ?? ''
  return profile.email === undefined ? profile.name : `${profile.name} <${profile.email}>`
}

export function formatElapsed(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(2)}s`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1_024) return `${bytes} B`
  const units = ['KiB', 'MiB', 'GiB']
  let value = bytes / 1_024
  let unit = 0
  while (value >= 1_024 && unit < units.length - 1) {
    value /= 1_024
    unit++
  }
  return `${Number.isInteger(value) ? value : value.toFixed(1)} ${units[unit]}`
}
