/**
 * The session of a page an app loaded (an embedded Studio, shared/contracts/launch.ts).
 *
 * The document a bootstrap loaded carries the session in a `<meta>`. It is taken from there once,
 * the element removed, and kept in memory and in this tab's session storage, which is this
 * origin's alone (a View preview on another port has its own) and outlives a reload of the same
 * tab. Every request this page makes to its own API carries it, the events stream included; a
 * Studio started without a token hands no session, and the page sends none.
 */
import {
  SESSION_ROUTES,
  STUDIO_SESSION_HEADER,
  STUDIO_SESSION_META,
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
    return send(input, { ...init, headers })
  }
  window.fetch = Object.assign(sendWithSession, window.fetch)
}

/** Whether an app loaded this page: it holds a session, which only an app's bootstrap hands. */
let launchedByApp = false

let told = false

/**
 * Say the page has drawn its first screen: once per load, after the frame that shows it, on
 * `<html data-studio-rendered>`. The app that loaded the page also hears it as `rendered`; a page
 * no app loaded (a terminal's Studio, a browser tab) sends nothing.
 */
export function markRendered(): void {
  if (told) return
  told = true
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      document.documentElement.dataset.studioRendered = 'true'
      if (launchedByApp) void fetch(SESSION_ROUTES.rendered, { method: 'POST' }).catch(() => {})
    }),
  )
}
