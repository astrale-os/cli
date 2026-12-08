/**
 * Test support: the server as a process, as the CLI runs it, on a test's host. A test that starts
 * one reaches no CLI.
 */
import { runStudioServer } from './launch/studio'
import { installTestHost } from './test-host'

void runStudioServer(process.argv.slice(2), process.env, installTestHost())
