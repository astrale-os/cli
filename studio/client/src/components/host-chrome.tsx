/**
 * The window an app shows the page in. An app that draws the page under its own window controls
 * (an overlay title bar, macOS's traffic lights over its top-left corner) says so on `<html>`
 * before the page's script runs: `data-studio-host-chrome`, and `--studio-host-inset-start`, the
 * room its controls take at the start of the top bar. The page's top bar then leaves that room and
 * drags the window by its empty stretches (`data-tauri-drag-region`, which the app's own script
 * reads on the element pressed; `-webkit-app-region` for an engine that reads that), never by a
 * control. Without them, as in a browser, nothing changes.
 */

/** Whether the app draws its window controls over the page. Read once: the app sets it first. */
const underHostChrome = document.documentElement.hasAttribute('data-studio-host-chrome')

/**
 * What a top bar, or an empty stretch of one, carries: the room for the app's controls, and the
 * window dragged by it. Spread on the element itself; a control inside it is never a drag.
 */
export const titlebar = (): Record<string, string> =>
  underHostChrome ? { 'data-studio-titlebar': '', 'data-tauri-drag-region': '' } : {}

/** An empty stretch of the top bar the window is dragged by, and nothing else. */
export const dragRegion = (): Record<string, string> =>
  underHostChrome ? { 'data-tauri-drag-region': '' } : {}

/**
 * The top bar of a page that draws none (the Projects home with no Project, a refusal): an empty
 * strip, as high as the Studio's own, that the window is dragged by. Drawn under an app's chrome
 * alone: over a page that centres what it says, or `inFlow`, above one whose top holds controls.
 */
export function HostTitlebar({ inFlow = false }: { inFlow?: boolean }) {
  if (!underHostChrome) return null
  return (
    <div
      {...titlebar()}
      aria-hidden
      className={inFlow ? 'h-12 shrink-0' : 'absolute inset-x-0 top-0 h-12'}
    />
  )
}
