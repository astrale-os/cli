/**
 * A Kernel client session, in the SDK's terms, as Domain Studio's Live reads an instance as one of
 * its identities:
 * - a session authenticated by credentials minted on demand (`client/session`);
 * - the graph a session serves (`client`);
 * - what a minted credential says of itself (`auth`).
 * Domain Studio reads the CLI's dependencies through the CLI (`studio-server-deps.test.ts`).
 */
export { credential } from '@astrale-os/sdk/auth'
export { createGraph } from '@astrale-os/sdk/client'
export { ClientSession, credentials } from '@astrale-os/sdk/client/session'
export type {
  ClientSessionOptions,
  CredentialsMint,
  SessionAuth,
  SessionCredential,
} from '@astrale-os/sdk/client/session'
export type { NodeId } from '@astrale-os/sdk/graph/node'
