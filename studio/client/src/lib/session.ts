/**
 * The session of a page an app loaded (an embedded Studio, shared/contracts/launch.ts).
 *
 * The document a bootstrap loaded carries the session in a `<meta>`. It is taken from there once,
 * the element removed, and kept in memory and in this tab's session storage, which is this
 * origin's alone (a View preview on another port has its own) and outlives a reload of the same
 * tab. Every request this page makes to its own API carries it, the events stream included, and
 * only there: same origin, and a redirect fails the request rather than carry the header on. A
 * Studio started without a token hands no session, and the page sends none.
 */
import {
  SESSION_ROUTES,
  STUDIO_SCREEN_ATTRIBUTE,
  STUDIO_SESSION_HEADER,
  STUDIO_SESSION_META,
  type StudioScreen,
} from '@shared/contracts/launch'

const KEPT = 'astrale.studio.session'

function keep(value: string): void {
  try {
    sessionStorage.setItem(KEPT, value)
  } catch {
    /* storage refused: memory still holds it for this load */
  }
}

/** Take the session from the document, else from this tab's earlier load. */
function takeSession(): string | null {
  const meta = document.querySelector<HTMLMetaElement>(`meta[name="${STUDIO_SESSION_META}"]`)
  if (meta) {
    const handed = meta.content
    meta.remove()
    if (handed) {
      keep(handed)
      return handed
    }
  }
  try {
    return sessionStorage.getItem(KEPT)
  } catch {
    return null
  }
}

/** Whether `url` is this page's own API. */
function ownApi(url: URL): boolean {
  return url.origin === location.origin && url.pathname.startsWith('/api/')
}

/**
 * Hold this page's session and send it with every request to the page's own API. Called once,
 * before anything is fetched.
 */
export function installSession(): void {
  const held = takeSession()
  if (held === null) return
  launchedByApp = true
  const send = window.fetch.bind(window)
  const sendWithSession = (input: RequestInfo | URL, init?: RequestInit) => {
    const target = input instanceof Request ? input.url : String(input)
    if (!ownApi(new URL(target, location.href))) return send(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}))
    headers.set(STUDIO_SESSION_HEADER, held)
    // the header goes to this origin alone: no redirect carries it anywhere else. A referrer to
    // its own origin keeps a write's `Origin` real, which the guard answers (api/guard.ts), however
    // the document that holds the page names its referrer.
    return send(input, {
      ...init,
      headers,
      mode: 'same-origin',
      redirect: 'error',
      referrerPolicy: 'same-origin',
    })
  }
  window.fetch = Object.assign(sendWithSession, window.fetch)
}

/** Whether an app loaded this page: it holds a session, which only an app's bootstrap hands. */
let launchedByApp = false

/**
 * Whether an app loaded this page, and so shows it in a webview of its own: what the page hands
 * the app (a document as a download, not a tab) differs from what it does in a browser.
 */
export const underApp = (): boolean => launchedByApp

let told = false

/** Tell the app that loaded this page: a page no app loaded (a terminal's, a browser tab's) tells no one. */
function tell(route: string): void {
  if (launchedByApp) void fetch(route, { method: 'POST' }).catch(() => {})
}

/**
 * Say the page's first screen is shown, once per load, in two steps. Called from the effect of the
 * commit that put it in the document: at once, `committed` (`<html data-studio-committed>`), what
 * the app waits on to show its window, so it comes whether the window is visible or not. Then,
 * after the frame that paints it, `rendered` (`<html data-studio-rendered>`): telemetry, which a
 * hidden window, whose frames do not run, says only once shown. `<html data-studio-screen>` names
 * which first screen it is (`StudioScreen`); a `refused` one is no usable Studio, and tells the app
 * nothing: it holds no session the server would hear it with.
 */
export function markFirstScreen(screen: StudioScreen): void {
  if (told) return
  told = true
  const root = document.documentElement
  root.setAttribute(STUDIO_SCREEN_ATTRIBUTE, screen)
  root.dataset.studioCommitted = 'true'
  const usable = screen !== 'refused'
  if (usable) tell(SESSION_ROUTES.committed)
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      root.dataset.studioRendered = 'true'
      if (usable) tell(SESSION_ROUTES.rendered)
    }),
  )
}
