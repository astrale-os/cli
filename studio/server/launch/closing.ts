/**
 * The close an app asked for (`POST /api/launch/close`, shared/contracts/launch.ts): once granted,
 * the Studio starts no new work (an agent turn, a Publish, another folder) until the hold runs
 * out (`STUDIO_CLOSE_HOLD_MS`) or the app takes the close back. Each place that starts work asks
 * `closingRefusal()` in the same synchronous step that counts the work as under way, so what the
 * app was answered stays true until it ends the launch.
 */
import {
  STUDIO_CLOSE_HOLD_MS,
  type StudioClose,
  type StudioWork,
} from '../../shared/contracts/launch'

/** Why new work is refused while a close holds. */
export const CLOSING = 'The app is closing this Studio: nothing new starts here now.'

let heldUntil = 0
let clock: () => number = Date.now

/**
 * The close disposition, for the work under way now: granted when there is none or the app said
 * to interrupt it, and then held from this moment; else refused, and nothing changes.
 */
export function askClose(work: StudioWork[], interrupt: boolean): StudioClose {
  if (work.length > 0 && !interrupt) return { closing: false, work }
  heldUntil = clock() + STUDIO_CLOSE_HOLD_MS
  return { closing: true, work }
}

/** The app takes its close back: work starts again. */
export function takeBackClose(): void {
  heldUntil = 0
}

/** Why new work may not start now, or undefined when it may. */
export function closingRefusal(): string | undefined {
  return clock() < heldUntil ? CLOSING : undefined
}

/** Tests: the clock the hold is read on. */
export function setCloseClock(next: () => number = Date.now): void {
  clock = next
}
