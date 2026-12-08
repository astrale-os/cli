/**
 * Studio's server with this CLI as its host, as `astrale __studio-server` runs it: what a dev
 * launch and the browser suites run from source. Unlike the CLI's entry, it reads no generated
 * archive, so a checkout that never built one serves too.
 *
 *   bun src/studio-host/server.ts [path | --no-project] [--port n] [--open] [--parent stdin]
 */

import { studioServer } from '@astrale-os/studio/modes'

import { cliStudioHost } from '.'

await studioServer(async () => cliStudioHost)
