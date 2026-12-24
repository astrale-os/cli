import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { basename, delimiter, dirname, join } from 'node:path'

import { selfInvocation } from '../lib/self-invocation'
import { GIT_REMOTE_HELPER_MODE } from './mode'

/** The executable git starts for an `astrale::` remote. */
export const GIT_REMOTE_HELPER_NAME = 'git-remote-astrale'

function quote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * The `git-remote-astrale` script: it runs the CLI's helper mode. Beside an installed `astrale`
 * it starts the `astrale` next to it, so an update of the CLI needs no new script; otherwise it
 * names the CLI that wrote it.
 */
export function gitRemoteHelperScript(command?: { file: string; args: readonly string[] }): string {
  const run =
    command === undefined
      ? '"$(dirname "$0")/astrale"'
      : [command.file, ...command.args].map(quote).join(' ')
  return [
    '#!/bin/sh',
    '# Git remote helper for astrale:: URLs, installed with the Astrale CLI.',
    `exec ${run} ${GIT_REMOTE_HELPER_MODE} "$@"`,
    '',
  ].join('\n')
}

async function writeScript(path: string, content: string): Promise<void> {
  const current = await readFile(path, 'utf8').catch(() => undefined)
  if (current === content) return
  await mkdir(dirname(path), { recursive: true })
  const next = `${path}.next-${process.pid}`
  await writeFile(next, content, { mode: 0o755 })
  await chmod(next, 0o755)
  await rename(next, path)
}

/**
 * Whether `executable` sits in a macOS application bundle (`<name>.app/Contents/MacOS/`), as the
 * Desktop app's sidecar does. A file written there breaks the bundle's signature, which the next
 * launch or update then refuses: such a CLI never writes beside itself.
 */
export function insideAppBundle(executable: string): boolean {
  return /\.app\/Contents\/MacOS\/[^/]+$/u.test(executable)
}

/** Write `git-remote-astrale` beside an installed `astrale`, as the install script does. */
export async function writeGitRemoteHelperBeside(executable: string): Promise<void> {
  await writeScript(join(dirname(executable), GIT_REMOTE_HELPER_NAME), gitRemoteHelperScript())
}

/**
 * Write `git-remote-astrale` beside an installed `astrale` binary when it is missing. Only for a
 * binary named `astrale` (a standalone release), never for a runtime such as bun or node.
 */
export async function ensureHelperBesideExecutable(executable: string): Promise<boolean> {
  if (basename(executable) !== 'astrale' || insideAppBundle(executable)) return false
  if (existsSync(join(dirname(executable), GIT_REMOTE_HELPER_NAME))) return false
  await writeGitRemoteHelperBeside(executable)
  return true
}

export interface HelperInstallation {
  /** The directory holding `git-remote-astrale`. */
  readonly directory: string
  /** Whether that directory is on PATH, so a later `git push` finds the helper by itself. */
  readonly onPath: boolean
}

/**
 * Make sure `git-remote-astrale` exists for this CLI: next to an installed `astrale` executable
 * (the install script writes it there too), else in `fallback`, a directory of the CLI's state, for
 * a CLI run from source or carried in an application bundle.
 */
export async function ensureGitRemoteHelper(
  fallback: string,
  executable: string = process.execPath,
  env: NodeJS.ProcessEnv = process.env,
): Promise<HelperInstallation> {
  const standalone = basename(executable) === 'astrale' && !insideAppBundle(executable)
  const directory = standalone ? dirname(executable) : fallback
  const script = standalone
    ? gitRemoteHelperScript()
    : gitRemoteHelperScript(selfInvocation([], executable))
  try {
    await writeScript(join(directory, GIT_REMOTE_HELPER_NAME), script)
  } catch {
    // A read-only install directory: the fallback still serves this command.
    await writeScript(
      join(fallback, GIT_REMOTE_HELPER_NAME),
      gitRemoteHelperScript(selfInvocation([], executable)),
    )
    return { directory: fallback, onPath: onPath(fallback, env) }
  }
  return { directory, onPath: onPath(directory, env) }
}

function onPath(directory: string, env: NodeJS.ProcessEnv): boolean {
  return (env.PATH ?? '').split(delimiter).includes(directory)
}
