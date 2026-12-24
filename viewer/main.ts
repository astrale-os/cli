import type { MountCredential, MountedWindow, ResolvedView } from '@astrale-os/shell'

import { credentials, type Credentials } from '@astrale-os/sdk/client/session'
import {
  createIframeShellAdapter,
  createNodeSelectorRequests,
  createShell,
  openExternalBrowserWindow,
  rejectIntent,
  replyToIntent,
} from '@astrale-os/shell'

import { viewHostCapabilities } from '../src/lib/view/host-capabilities'
import { installViewOpenHandler } from '../src/lib/view/open-intent'
import { accessibleIframeAdapter, viewTitle } from './frame'

/**
 * The `astrale view` host page: a thin consumer of Shell's exact V2 mount
 * contract. Its nonce-scoped server supplies one Domain-bound Host placement;
 * this page never reconstructs parallel URL, target, key, or handshake inputs.
 * A View it hosts may open another View of a Domain (`view.open`); it never opens
 * a View for a node. It may ask the caller to select Nodes (`graph.select`): the
 * node selector, a React island, is fetched with its stylesheet on the first ask.
 */

type Config = {
  view: ResolvedView
  /** Direct kernel URL (public https) or the nonce-scoped local proxy. */
  kernelUrl: string
  kernelIssuer: string
  identity: string | null
  instance: string | null
  sessionId: string
  externalOrigins: readonly string[]
  /** Delegation every View call must be able to make; the credential threshold derives from it. */
  delegationTtlSeconds: number
  revision: number
  /** Local CLI identities the operator allowed this session to switch between. */
  identities?: readonly string[]
  /** Owner mode: the View may run as Root or as any Identity `/identities` lists. */
  owner?: true
  /** `full`: the View alone, full frame, without the session bar (`astrale studio`). */
  frame?: 'full'
}

/** One identity an owner-mode session may run the View as; `id` is `null` for Root. */
type ListedIdentity = {
  id: string | null
  label: string
  kind: 'root' | 'user' | 'identity'
  className?: string
}

/** The select value standing for Root: Identity node ids are never empty. */
const ROOT_VALUE = ''

const HEARTBEAT_MS = 1_000
const HANDSHAKE_TIMEOUT_MS = 10_000
const MAXIMUM_ROUTE_AGE_MS = 5 * 60_000
const base = location.pathname.replace(/\/+$/, '')
/**
 * This page's hold on the session. The server keeps a session up while any page
 * holds one, so the host that opened this page may name the hold it is going to
 * hand back (`?page=`); every other page, a tab the operator opened the View in
 * among them, owns a hold nobody else can release.
 */
const pageId = new URLSearchParams(location.search).get('page') || crypto.randomUUID()
let revision: number | undefined

async function j<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(base + path, {
    ...init,
    headers: {
      ...init?.headers,
      'x-astrale-view-host': '1',
      ...(revision === undefined ? {} : { 'x-astrale-view-revision': String(revision) }),
    },
  })
  if (!res.ok) throw new Error(`${path} → ${res.status}: ${await res.text()}`)
  return res.json() as Promise<T>
}

function report(state: string, error?: string): void {
  void fetch(`${base}/status`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state, error, page: pageId }),
    keepalive: true,
  })
    .then(async (response) => {
      if (!response.ok) return
      const next = (await response.json()) as { revision: number }
      if (revision !== undefined && next.revision !== revision) location.reload()
    })
    .catch(() => {})
}

/**
 * Leaving is explicit: a released session with no page left shuts down instead
 * of waiting out its idle budget. Registered before the first mount, so a page
 * that never came up still hands its hold back.
 *
 * Only a page that is really going: `pagehide` also fires for the back/forward
 * cache, and that page still holds its session - it resumes reporting the
 * moment the reader comes back to it.
 */
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) report('gone')
})

function el(id: string): HTMLElement {
  return document.getElementById(id)!
}

function setStatus(state: string): void {
  el('status-dot').dataset.state = state
  const label = el('status-label')
  label.textContent =
    {
      connected: 'Connected',
      plain: 'View loaded',
      waiting: 'Connecting…',
      refreshing: 'Renewing session…',
      degraded: 'Session renewal failed',
      expired: 'Session expired',
      failed: 'Disconnected',
    }[state] ?? state
}

function fail(error: unknown): void {
  const message = errorMessage(error)
  setStatus('failed')
  const box = el('error')
  box.style.display = 'block'
  box.textContent = message
  report('failed', message)
}

function showIntentError(error: unknown): void {
  const box = el('error')
  box.style.display = 'block'
  box.textContent = errorMessage(error)
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message
  }
  return String(error)
}

function loadStylesheet(href: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.onload = () => resolve()
    link.onerror = () => {
      link.remove()
      reject(new Error(`${href} did not load.`))
    }
    document.head.append(link)
  })
}

/** `/:issues.astrale.ai` → `issues.astrale.ai`: a View always renders its own Domain. */
function domainOrigin(target: string): string {
  return target.startsWith('/:') ? target.slice(2) : target
}

function showPlacement(view: ResolvedView): void {
  el('view-label').textContent = `/:${view.route.key}`
  el('target-label').textContent = view.target
  document.title = viewTitle(view.route.key)
}

/**
 * Show the identity form, labelled `label`, and switch to the selected value on submit: the server
 * re-resolves the View for it, and the whole page reloads on the new revision. The select stays
 * disabled until its caller has filled it and calls `ready` with the value in force.
 */
function identityForm(
  label: string,
  body: (value: string) => unknown,
): { select: HTMLSelectElement; ready: (current: string) => void } {
  const form = el('identity-form') as HTMLFormElement
  const select = el('identity-select') as HTMLSelectElement
  const button = el('identity-switch') as HTMLButtonElement
  let current: string | undefined
  el('identity-select-label').textContent = label
  form.hidden = false
  select.disabled = button.disabled = true
  select.onchange = () => {
    button.disabled = select.value === current
  }
  form.onsubmit = (event) => {
    event.preventDefault()
    if (current === undefined || select.value === current) return
    select.disabled = button.disabled = true
    button.textContent = 'Switching…'
    el('frame').inert = true
    void j('/identity', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body(select.value)),
    })
      .then(() => location.reload())
      .catch((error: unknown) => {
        showIntentError(error)
        select.disabled = false
        button.disabled = select.value === current
        button.textContent = 'Switch & reload'
        el('frame').inert = false
      })
  }
  return {
    select,
    ready(value) {
      current = value
      select.value = value
      select.disabled = false
    },
  }
}

/** Owner mode: "Open as" Root, a User, or any other Identity of the instance, as root reads them. */
async function showOwnerIdentities(): Promise<void> {
  const { select, ready } = identityForm('Open as', (value) => ({
    identity: value === ROOT_VALUE ? null : value,
  }))
  const loading = new Option('Loading identities…', ROOT_VALUE)
  select.add(loading)
  let listed: { selected: string | null; identities: readonly ListedIdentity[] }
  try {
    listed = await j('/identities')
  } catch (error) {
    loading.text = 'Identities unavailable'
    showIntentError(error)
    return
  }
  loading.remove()
  select.add(new Option('Root', ROOT_VALUE))
  const group = (label: string, kind: ListedIdentity['kind']) => {
    const members = listed.identities.filter((identity) => identity.kind === kind)
    if (members.length === 0) return
    const optgroup = document.createElement('optgroup')
    optgroup.label = label
    for (const identity of members) {
      const text =
        kind === 'identity' && identity.className
          ? `${identity.label} · ${identity.className}`
          : identity.label
      optgroup.append(new Option(text, identity.id ?? ROOT_VALUE))
    }
    select.append(optgroup)
  }
  group('Users', 'user')
  group('Other identities', 'identity')
  ready(listed.selected ?? ROOT_VALUE)
}

async function main(): Promise<void> {
  const cfg = await j<Config>('/config.json')
  revision = cfg.revision
  const hostCapabilities = viewHostCapabilities(cfg.externalOrigins)
  const route = cfg.view.route
  showPlacement(cfg.view)
  if (cfg.frame === 'full') {
    // The bar stays in the document (its status is what tests and agents read), out of sight.
    document.body.dataset.frame = 'full'
    document.title = 'Astrale Studio'
  }
  el('identity-label').textContent = [cfg.identity, cfg.instance].filter(Boolean).join(' @ ')
  if (cfg.owner) {
    // Listing reads the whole instance as root; the View mounts meanwhile.
    void showOwnerIdentities()
  } else if (cfg.identities?.length) {
    const { select, ready } = identityForm('Identity', (value) => ({ identity: value }))
    for (const name of cfg.identities) select.add(new Option(name, name))
    ready(cfg.identity ?? '')
  }

  report('mounting')
  type ViewToken = { token: string; expiresAt: number }
  // A request follows its owner's signal: an answer that never comes must not pin the owner.
  const kernelTokens: Credentials | null =
    route.handshake === 'shell'
      ? credentials({
          ttlSeconds: cfg.delegationTtlSeconds,
          mint: async (signal) => {
            const next = await j<ViewToken>('/kernel-token', { method: 'POST', signal })
            return { credential: next.token, expiresAt: next.expiresAt }
          },
        })
      : null
  /**
   * Every window's credential, which the Shell renews before it expires, and asks for the release
   * the window runs: a window it moves to another release of its View receives that release's.
   */
  const viewCredential: MountCredential = {
    token: '',
    expiresAt: 0,
    refresh: (view, signal) =>
      j<ViewToken>('/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ view }),
        signal,
      }),
  }
  /**
   * The release of the session's View the Kernel serves now, read by the session under the
   * authority that resolved it, which the View's own caller may lack.
   */
  const currentRelease = async (): Promise<ResolvedView | null> =>
    (await j<{ view: ResolvedView | null }>('/current')).view
  const kernelUrl = new URL(cfg.kernelUrl, location.href).href

  // The node selector reads the graph as this session's caller: the Shell's own Kernel client.
  const nodeSelectorRequests = createNodeSelectorRequests()
  let nodeSelector: Promise<void> | undefined
  const showNodeSelector = (): Promise<void> => {
    nodeSelector ??= Promise.all([
      import('./finder/island'),
      loadStylesheet(`${base}/finder.css`),
    ]).then(
      ([island]) =>
        island.mountFinderIsland({
          requests: nodeSelectorRequests,
          kernel: shell.kernel,
          askerOrigin: (sender) => {
            const asker = shell.windows.get(sender)
            return asker === undefined ? undefined : domainOrigin(asker.view.target)
          },
          place: { instance: cfg.instance ?? cfg.kernelIssuer, identity: cfg.identity ?? '' },
        }),
      (error: unknown) => {
        // The next request tries again.
        nodeSelector = undefined
        throw new Error('The node selector did not load.', { cause: error })
      },
    )
    return nodeSelector
  }

  const shell = createShell({
    mode: 'standalone',
    session: {
      url: cfg.kernelIssuer,
      auth: {
        ttlSeconds: cfg.delegationTtlSeconds,
        resolve: async (invoked, signal) =>
          kernelTokens === null ? {} : kernelTokens.resolve(invoked, signal),
      },
      policy: {
        maximumRouteAgeMs: MAXIMUM_ROUTE_AGE_MS,
        ...(new URL(kernelUrl).protocol === 'http:' ? { allowInsecureHttp: true } : {}),
      },
      envelopeTransport: 'http',
    },
    adapter: accessibleIframeAdapter(createIframeShellAdapter()),
    // Every View receives the Shell's fixed browser profile, including nested Views.
    externalOpen: (request) => openExternalBrowserWindow(window, request),
    selectNodes: async (request, context) => {
      try {
        await showNodeSelector()
      } catch (error) {
        showIntentError(error)
        throw error
      }
      return nodeSelectorRequests.select(request, context)
    },
  })
  await shell.init()

  const container = el('frame')
  let mounted: MountedWindow | null = null
  const sessionError = el('session-error')
  const sessionMessage = el('session-message')
  const sessionRetry = el('session-retry') as HTMLButtonElement

  // Shell owns credential expiry, retry, and lifecycle. Project the selected Window's current
  // snapshot; renewing its credential must never replace the frame or discard the user's input.
  const showWindowStatus = () => {
    if (mounted === null) return
    const current = shell.windows.get(mounted.windowId)
    const credential = current?.credential
    let state: string
    let message = ''
    if (current === undefined || current.state === 'failed' || current.state === 'closed') {
      state = 'failed'
      message = 'View disconnected. Reopen the View to reconnect.'
    } else if (current.state !== 'ready') {
      state = 'waiting'
    } else if (credential?.state === 'expired') {
      state = 'expired'
      message = 'Session expired. Reconnecting automatically, or retry now.'
    } else if (credential?.state === 'degraded') {
      state = 'degraded'
      message = 'Session renewal failed. Reconnecting automatically.'
    } else if (credential?.state === 'refreshing') {
      state = credential.expiresAt > Date.now() ? 'refreshing' : 'expired'
      if (state === 'expired') message = 'Session expired. Reconnecting…'
    } else {
      state = mounted.view.route.handshake === 'shell' ? 'connected' : 'plain'
    }
    setStatus(state)
    sessionError.hidden = message === ''
    sessionMessage.textContent = message
    sessionRetry.hidden = state !== 'expired'
    sessionRetry.disabled = credential?.state !== 'expired'
    report(state, message || undefined)
  }
  shell.onWindowChange(showWindowStatus)
  sessionRetry.onclick = () => {
    const credential =
      mounted === null ? undefined : shell.windows.get(mounted.windowId)?.credential
    if (credential?.state === 'expired') {
      // The owner publishes both failure and recovery. Its background retry remains active.
      void credential.retry().catch(() => {})
    }
  }

  // The session's View, followed through its releases; a plain View receives no credential.
  const mount = (view: ResolvedView): Promise<MountedWindow> =>
    shell.mountView({
      host: container,
      view,
      current: currentRelease,
      capabilities: hostCapabilities,
      handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
      ...(view.route.handshake === 'shell' ? { credential: viewCredential } : {}),
    })

  installViewOpenHandler(shell, {
    current: () => mounted,
    setCurrent: (next) => {
      mounted = next
      showWindowStatus()
    },
    // A View the Shell resolves, and reads again before each credential, under its own rights.
    open: (view) =>
      shell.openView({
        host: container,
        view,
        capabilities: hostCapabilities,
        handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
        credential: viewCredential,
      }),
    opened: (next) => {
      showPlacement(next.view)
      el('error').style.display = 'none'
    },
    failed: showIntentError,
    reply: (message, result) => {
      replyToIntent(shell.children, message.envelope.sender.windowId, message, result)
    },
    reject: (message, error) => {
      rejectIntent(shell.children, message.envelope.sender.windowId, message, error)
    },
  })

  // One placement means one mount attempt. Shell-handshake failures remain
  // failures; changing them to `none` would grant a different public contract.
  mounted = await mount(cfg.view)
  showWindowStatus()
  setInterval(() => report('alive'), HEARTBEAT_MS)
}

main().catch(fail)
