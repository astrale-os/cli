/**
 * `@astrale-os/studio/modes`: Studio's own processes, which the CLI's executable runs as
 * `astrale <mode> …`, outside its command program. Each mode is loaded only when it runs, and only
 * the server asks for the host, so no other mode loads the CLI's connection code.
 */
// the ACP adapters' entrypoints ship no types, wherever this entry is checked from
/// <reference path="./acp-agent-entrypoints.d.ts" />
import type { StudioHost } from '../host'

/** One of Studio's processes, its arguments in `process.argv` after the mode's name. */
export type StudioMode = (host: () => Promise<StudioHost>) => Promise<void>

/** Studio's server, with the CLI that runs it as its host. */
export const studioServer: StudioMode = async (host) => {
  const cli = await host()
  const { runStudioServer } = await import('../server/launch/studio')
  void runStudioServer(process.argv.slice(2), process.env, cli)
}

export const STUDIO_MODES: ReadonlyMap<string, StudioMode> = new Map<string, StudioMode>([
  ['__studio-server', studioServer],
  [
    '__studio-extractor',
    async () => {
      await import('../server/introspect/extractor')
    },
  ],
  [
    '__studio-engine',
    async () => {
      await import('../server/engine/worker')
    },
  ],
  [
    '__studio-datasets',
    async () => {
      await import('../server/introspect/dataset-extractor')
    },
  ],
  [
    '__studio-bridge',
    async () => {
      await import('../server/agent/bridge/stdio')
    },
  ],
  [
    '__studio-acp-codex',
    async () => {
      await import('@agentclientprotocol/codex-acp')
    },
  ],
  [
    '__studio-acp-claude',
    async () => {
      await import('@agentclientprotocol/claude-agent-acp/dist/index.js')
    },
  ],
  [
    '__studio-agents-prefetch',
    async () => (await import('../server/agent/harness/acp/prefetch')).prefetchAgentBinaries(),
  ],
])
