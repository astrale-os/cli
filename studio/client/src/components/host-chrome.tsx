/**
 * The window an app shows the page in. An app that draws its window controls over the page (an
 * overlay title bar, macOS's traffic lights over its top-left corner) says so before the page's
 * script runs, in the window global `STUDIO_HOST_CHROME` (shared/contracts/launch.ts): the room
 * its controls take at the start of the top bar. The page marks `<html>` with
 * `data-studio-host-chrome` and `--studio-host-inset-start`; its top bar then leaves that room and
 * drags the window by its empty stretches (`data-tauri-drag-region`, which the app's own script
 * reads on the element pressed; `app-region` for an engine that reads that), never by a control.
 * Without the global, as in a browser, nothing changes.
 */
import { STUDIO_HOST_CHROME, type StudioHostChrome } from '@shared/contracts/launch'

/**
 * The app's window controls, as it declared them; none when it declared nothing usable, or where
 * there is no window (a module test).
 */
function declaredChrome(): StudioHostChrome | undefined {
  if (typeof window === 'undefined') return undefined
  const declared: unknown = Reflect.get(window, STUDIO_HOST_CHROME)
  if (typeof declared !== 'object' || declared === null) return undefined
  const inset: unknown = Reflect.get(declared, 'insetStart')
  return {
    insetStart:
      typeof inset === 'number' && Number.isFinite(inset) ? Math.min(Math.max(inset, 0), 400) : 0,
  }
}

const chrome = declaredChrome()
if (chrome) {
  document.documentElement.dataset.studioHostChrome = ''
  document.documentElement.style.setProperty('--studio-host-inset-start', `${chrome.insetStart}px`)
}

/**
 * What a top bar carries: the room for the app's controls, and the window dragged by it. Spread
 * on the bar itself; a control inside it is never a drag.
 */
export const titlebar = (): Record<string, string> =>
  chrome ? { 'data-studio-titlebar': '', 'data-tauri-drag-region': '' } : {}

/** An empty stretch of the top bar the window is dragged by, and nothing else. */
export const dragRegion = (): Record<string, string> =>
  chrome ? { 'data-tauri-drag-region': '' } : {}

/**
 * The top bar of a page that draws none (the Projects home with no Project, a refusal): an empty
 * strip, as high as the Studio's own, that the window is dragged by. Drawn under an app's chrome
 * alone: over a page that centres what it says, or `inFlow`, above one whose top holds controls.
 */
export function HostTitlebar({ inFlow = false }: { inFlow?: boolean }) {
  if (!chrome) return null
  return (
    <div
      {...titlebar()}
      aria-hidden
      className={inFlow ? 'h-12 shrink-0' : 'absolute inset-x-0 top-0 h-12'}
    />
  )
}
