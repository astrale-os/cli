/**
 * The session Live reads an instance through, and whom it acts as: the port every Live read goes
 * through. Two adapters open one:
 *
 * - `rootSession`: the instance's root identity, through the CLI, as `astrale -i <instance> --as
 *   <root>` would open it. The default.
 * - `impersonatedSession`: an identity of the instance, through the Kernel's own impersonation
 *   (`identity.impersonate`, which only a holder of `identity.impersonator`, such as the root, may
 *   call). The root mints a short-lived credential as that identity, and the session reads with it:
 *   every read is that identity's own, and the Kernel decides what it may see, as for that identity
 *   anywhere. The Kernel journals each impersonation under the root.
 *
 * A session hands Live its Schema service, its graph narrowed to Queries (`readOnlyGraph`), its
 * content service narrowed to downloads (`readOnlyContent`) and the Kernel's Policy decisions for
 * its identity (`Identity.can`, which executes nothing): no mutation, upload, call or credential
 * leaves it. An impersonated credential lives in this process alone:
 * minted on demand, never written (the session's routes stay in memory), and dropped with the
 * session.
 */

import type { NodeId } from '@astrale-os/sdk/graph/node'

import { credential } from '@astrale-os/sdk/auth'
import { createGraph } from '@astrale-os/sdk/client'
import {
  ClientSession,
  type ClientSessionOptions,
  credentials,
  type CredentialsMint,
  type SessionAuth,
  type SessionCredential,
} from '@astrale-os/sdk/client/session'

import type { ConnectionTarget } from '../../../src/connection/target'
import type { LivePolicyCheck } from '../../shared/contracts/live'

import { type ConnectionContext, withClientSession } from '../../../src/connection'
import { createClientSessionOptions, resolveTimeoutMs } from '../../../src/connection/session'
import { fetchWithCaFile } from '../../../src/lib/ca-fetch'
import { type GraphClient, readOnlyGraph } from './live-query'

/** The delegation each impersonated credential must still cover when the session serves it. */
export const DELEGATION_TTL_SECONDS = 60
/**
 * An impersonated credential: it renews once it no longer covers one delegation, so about once a
 * minute while it is read through, and never while it is not.
 */
const IMPERSONATION_TTL_SECONDS = 2 * DELEGATION_TTL_SECONDS

/** What Live reads an instance through, whoever it acts as. */
export interface LiveSession {
  /** the Kernel it reaches, as the CLI resolved it */
  readonly target: ConnectionTarget
  /** the Kernel's Schema service: what is installed, and one installed Domain's Schema */
  readonly schema: ConnectionContext['session']['schema']
  /** the session's graph, narrowed to Queries */
  readonly graph: GraphClient
  /** the session's content service, narrowed to the file a Node holds */
  readonly content: LiveContent
  /** whether its identity satisfies each Policy check, as the Kernel decides: nothing is executed */
  readonly can: LiveCan
  /** a credential as `identity`, minted as this session's principal: the root's session alone */
  readonly impersonate?: (identity: string, signal: AbortSignal) => Promise<SessionCredential>
}

/** The Kernel's Policy decisions for a session's identity (`Identity.can`), one per check. */
export type LiveCan = (
  checks: readonly LivePolicyCheck[],
  signal: AbortSignal,
) => Promise<readonly boolean[]>

/** A batch of checks as the Kernel client takes them: Definitions by reference, Nodes by id. */
type PolicyDecisionBatch = Extract<Parameters<ClientSession['auth']['can']>[0], readonly unknown[]>

/** `auth` narrowed to its Policy decisions: no impersonation, credential or call leaves it. */
function policyDecisions(auth: Pick<ClientSession['auth'], 'can'>): LiveCan {
  return (checks, signal) =>
    checks.length === 0
      ? Promise.resolve([])
      : auth.can(checks as unknown as PolicyDecisionBatch, { signal })
}

/** Where a file is held: a Node, and the key of its blob Property. */
export interface FileLocation {
  readonly node: string
  readonly property: string
}

/** The bytes of one file, as the Kernel's content service serves them: whole, or as a stream. */
export interface FileBytes {
  readonly body: Uint8Array | AsyncIterable<Uint8Array>
  /** its exact length, when the Kernel declared it */
  readonly length?: number
}

/** A session's content service narrowed to reading what a Node holds: nothing is uploaded. */
interface LiveContent {
  download(location: FileLocation, signal: AbortSignal): Promise<FileBytes>
}

/** `content` narrowed to downloads by location: no upload, nor a receipt read. */
function readOnlyContent(content: Pick<ClientSession['content'], 'download'>): LiveContent {
  return Object.freeze({
    download: ({ node, property }: FileLocation, signal: AbortSignal) =>
      content.download({ node, property }, { signal }),
  })
}

/**
 * A session held open until `close`. `opened` rejects with why it never opened; `ended` settles once
 * the session closed.
 */
export interface HeldSession {
  readonly opened: Promise<LiveSession>
  readonly ended: Promise<void>
  close(): void
}

/** Open a session as `identity`, the instance's proven root, and hold it until it is closed. */
export function rootSession(instance: string, identity: string): HeldSession {
  let open!: (session: LiveSession) => void
  const ready = new Promise<LiveSession>((resolve) => {
    open = resolve
  })
  let closed = false
  let done: (() => void) | undefined
  const ended = withClientSession(
    { instance, as: identity },
    (context) =>
      new Promise<void>((resolve) => {
        done = resolve
        open({
          target: context.target,
          schema: context.session.schema,
          graph: readOnlyGraph(context.graph as unknown as GraphClient),
          content: readOnlyContent(context.session.content),
          can: policyDecisions(context.auth),
          impersonate: (as, signal) => impersonation(context.auth, as, signal),
        })
        if (closed) resolve()
      }),
    // the root's own credential must outlive every credential it mints: the Kernel caps an
    // impersonation at the expiry of the proof that asked it
    { principal: 'caller', nestedTtlSeconds: IMPERSONATION_TTL_SECONDS },
  )
  return {
    // a session that never opened refuses with its reason
    opened: Promise.race([ready, ended.then(() => ready)]),
    ended,
    close() {
      closed = true
      done?.()
    },
  }
}

/**
 * A credential as `identity`, minted by the root through the Kernel's impersonation: its subject is
 * `identity` itself, and it expires within `IMPERSONATION_TTL_SECONDS`.
 */
async function impersonation(
  auth: ConnectionContext['auth'],
  identity: string,
  signal: AbortSignal,
): Promise<SessionCredential> {
  const minted = await auth.impersonate(
    { identity: identity as NodeId, ttlSeconds: IMPERSONATION_TTL_SECONDS },
    { signal },
  )
  const inspected = credential.inspect(minted)
  if (inspected.sub !== identity)
    throw new TypeError('The impersonation credential names another identity.')
  const expires = inspected.claims.exp
  if (typeof expires !== 'number' || !Number.isSafeInteger(expires))
    throw new TypeError('The impersonation credential has no expiry.')
  return { credential: minted, expiresAt: expires * 1_000 }
}

/** A Kernel session authenticated by `auth` alone, to close once read. */
export interface EphemeralSession {
  readonly schema: ConnectionContext['session']['schema']
  readonly content: Pick<ClientSession['content'], 'download'>
  readonly auth: Pick<ClientSession['auth'], 'can'>
  call: ClientSession['call']
  close(): void
}

/**
 * The options of a session on `target` with `auth`, as the CLI's own, but its routes held in memory:
 * nothing of a session it serves reaches the CLI's state on disk.
 */
export function ephemeralOptions(
  target: ConnectionTarget,
  auth: SessionAuth,
): ClientSessionOptions {
  const fetch = target.caFile === undefined ? globalThis.fetch : fetchWithCaFile(target.caFile)
  const { routeStore: _persisted, ...options } = createClientSessionOptions(
    target,
    fetch,
    auth,
    resolveTimeoutMs(undefined),
  )
  return options
}

/** A session on `target` with `auth` alone, held in memory (`ephemeralOptions`). */
function ephemeralSession(target: ConnectionTarget, auth: SessionAuth): EphemeralSession {
  return new ClientSession(ephemeralOptions(target, auth))
}

/**
 * A session on `target` as the identity `mint` gives credentials of. Nothing is minted before the
 * first read; the credential is renewed on demand only, and dropped when the session closes.
 */
export function impersonatedSession(
  target: ConnectionTarget,
  mint: CredentialsMint,
  open: (target: ConnectionTarget, auth: SessionAuth) => EphemeralSession = ephemeralSession,
): HeldSession {
  const session = open(target, credentials({ ttlSeconds: DELEGATION_TTL_SECONDS, mint }))
  let done!: () => void
  const ended = new Promise<void>((resolve) => {
    done = resolve
  })
  const graph = createGraph((call, request) => session.call(call, request))
  return {
    opened: Promise.resolve({
      target,
      schema: session.schema,
      graph: readOnlyGraph(graph as unknown as GraphClient),
      content: readOnlyContent(session.content),
      can: policyDecisions(session.auth),
    }),
    ended,
    close() {
      session.close()
      done()
    },
  }
}
