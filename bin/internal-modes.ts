/**
 * The CLI's own child processes, which run outside the command program and its failure report:
 * the Studio server, its islands and its agent bridges. A CLI command that has prepared what they
 * read starts them, so they are dispatched before the source checkout's asset check and before the
 * program loads. A Studio starts an island for every Domain it reads, and an island needs a few
 * modules, not the program's hundreds.
 */
const INTERNAL_MODES = new Map<string, () => Promise<unknown>>([
  ['__studio-server', () => import('../studio/server/index')],
  ['__studio-extractor', () => import('../studio/server/introspect/extractor')],
  ['__studio-datasets', () => import('../studio/server/introspect/dataset-extractor')],
  ['__studio-bridge', () => import('../studio/server/agent/bridge/stdio')],
  ['__studio-acp-codex', () => import('@agentclientprotocol/codex-acp')],
  ['__studio-acp-claude', () => import('@agentclientprotocol/claude-agent-acp/dist/index.js')],
  [
    '__studio-agents-prefetch',
    async () =>
      (await import('../studio/server/agent/harness/acp/prefetch')).prefetchAgentBinaries(),
  ],
])

/**
 * The internal mode a command line names, to run with the arguments that follow its name; none
 * when it names a command.
 */
export function internalMode(argv: string[] = process.argv): (() => Promise<unknown>) | undefined {
  const run = INTERNAL_MODES.get(argv[2] ?? '')
  if (run === undefined) return undefined
  return () => {
    argv.splice(2, 1)
    return run()
  }
}
