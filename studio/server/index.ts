#!/usr/bin/env bun
/**
 * index.ts — the Domain Studio server entrypoint.
 *
 *   bun server/index.ts [path | --workspace dir | --no-project] [--port n] [--open] [--parent stdin]
 *
 * `path` may be an astrale.config.ts, a domain dir, or a workspace to scan; without one, the
 * current directory. Start-up and shutdown are `launch/studio.ts`'s.
 */
import { runStudioServer } from './launch/studio'

void runStudioServer(process.argv.slice(2), process.env)
