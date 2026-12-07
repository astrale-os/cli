/**
 * The environment a browser run's Studio server starts in: the suite's server (`server.ts`) and
 * an embedded launch (`embedded.ts`) alike, each on a home of its own.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { e2eDist, studioRoot } from './dist'

const cliEntry = join(studioRoot, '..', 'bin', 'astrale.ts')
// The Studio's registry, but for the origins a spec serves (see `registry.ts`).
const registryAdapter = join(import.meta.dirname, 'registry-adapter.ts')

/** The canonical browser fixture every run's server opens. */
export const fixture = join(import.meta.dirname, 'fixture')

/**
 * The Astrale skills every launch of a run reads, in place of the machine's `~/.agents/skills`: the
 * Studio's update check reads the skills, and the machine's could show an update badge in the bar
 * part-way through a spec. `prepareSkills` installs them, before any spec runs.
 */
const skills = join(studioRoot, 'test-results', 'skills')
const skillsEnv = {
  ASTRALE_SKILLS_HOME: join(skills, 'home'),
  // the skills lock lives under XDG state when it is set: the machine's, but for this
  XDG_STATE_HOME: join(skills, 'state'),
}

/**
 * Install the CLI's own skills where a run's Studio reads them, so its update check finds them
 * current, as on a machine set up as it should be. Nothing is installed again when they are.
 */
export function prepareSkills(): void {
  mkdirSync(skillsEnv.ASTRALE_SKILLS_HOME, { recursive: true })
  const configured = spawnSync(
    'bun',
    [cliEntry, 'skills', 'configure', '--agent', 'claude-code', '--yes', '--json'],
    {
      cwd: studioRoot,
      env: { ...process.env, ...skillsEnv, ASTRALE_HOME: join(skills, 'astrale-home') },
      encoding: 'utf8',
    },
  )
  if (configured.status !== 0) {
    throw new Error(`the run's Astrale skills could not be installed:\n${configured.stderr}`)
  }
}

/**
 * `executable`: the Bun that runs the CLI for the server's own CLI calls. The production command
 * normally passes this descriptor; a browser run recreates that exact boundary so server-side CLI
 * calls never depend on PATH.
 */
export function studioEnv(input: { executable: string; home: string }): NodeJS.ProcessEnv {
  return {
    ...process.env,
    // Machine-global Studio state must never make an E2E run read or write the user's home.
    ASTRALE_HOME: input.home,
    ...skillsEnv,
    // A browser test must never open a dialog of the system's on the machine it runs on.
    ASTRALE_STUDIO_FOLDER_PICKER: 'off',
    // A browser test must never reach a real Publish: the server refuses every one.
    ASTRALE_STUDIO_PUBLISH: 'off',
    // The build this run made for itself (see `e2e/build.ts`), never the shared `client/dist`.
    DOMAIN_STUDIO_DIST: e2eDist,
    // An install a spec asks for downloads nothing: see `fake-pnpm.sh`.
    DOMAIN_STUDIO_PNPM: join(import.meta.dirname, 'fake-pnpm.sh'),
    // The model picker probes every agent, which would download Studio's pinned
    // builds (~200 MB) into that fresh home on every run. Browser tests drive no
    // real agent, so they keep whatever the PATH has, as before the pin.
    DOMAIN_STUDIO_CLAUDE_BIN: process.env.DOMAIN_STUDIO_CLAUDE_BIN ?? 'claude',
    DOMAIN_STUDIO_CODEX_BIN: process.env.DOMAIN_STUDIO_CODEX_BIN ?? 'codex',
    DOMAIN_STUDIO_REGISTRY: registryAdapter,
    DOMAIN_STUDIO_CLI_DESCRIPTOR: JSON.stringify({
      version: 1,
      executable: input.executable,
      args: [cliEntry],
    }),
  }
}
