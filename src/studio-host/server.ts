/**
 * Studio's server with this CLI as its host: what `astrale __studio-server` runs, and what a dev
 * launch and the browser suites run from source. Unlike the CLI's entry, it reads no generated
 * archive, so a checkout that never built one serves too.
 *
 *   bun src/studio-host/server.ts [path | --no-project] [--port n] [--open] [--parent stdin]
 */

import { cliStudioHost } from '.'
import { runStudioServer } from '../../studio/server/launch/studio'

void runStudioServer(process.argv.slice(2), process.env, cliStudioHost)
