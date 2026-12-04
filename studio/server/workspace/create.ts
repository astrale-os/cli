/**
 * Scaffold a brand-new domain into the workspace and bring it
 * online. This is the studio's ONE write that ADDS a domain (every other state
 * module operates on an existing one).
 *
 * Flow: validate the slug → `create-astrale-domain <slug> --yes` in the
 * workspace root, through the Studio's own Bun, so a Mac without Node or npx scaffolds
 * too (the managed `astrale` adapter is its default; the scaffold
 * names no instance, the operator picks one when installing the URL a deploy
 * prints) → its first `pnpm install`, through the Studio's install runner, which
 * writes the lockfile every later install keeps → register + (re)boot it (the live
 * watcher may have already booted it, with its dependencies missing, while we were
 * installing; we stop that and boot fresh) → warm its bundle. The caller broadcasts the
 * `workspace` event so every client refetches the domain list.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { SCAFFOLDER } from '../../../src/lib/scaffolder'
import { bootDomain } from '../domain/boot'
import { runInstall } from '../domain/install'
import { registerDomain } from '../domain/registry'
import { findSchemaDefinition } from '../introspect/anatomy/schema-definition'
import { getBundle } from '../introspect/cache'
import { captureProcess } from '../process'
import { stoppers, workspaceRoot } from './root'

/** Mirrors create-astrale-domain's `isValidSlug`: lowercase letters, digits, dots, dashes;
 *  must start/end alphanumeric. Also guards the filesystem target (no `/`, no `..`, no leading dot). */
const SLUG = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/

interface CreateDomainResult {
  ok: boolean
  id?: string
  origin?: string
  error?: string
  output: string
}

/** How long the scaffold may take; past it, its process group ends. */
const SCAFFOLD_TIMEOUT_MS = 5 * 60_000

/**
 * The scaffold, run by the Bun this server runs on (`bun x`): a compiled CLI is that Bun once
 * `BUN_BE_BUN` is set, and a plain Bun ignores it.
 */
export function scaffoldCommand(name: string, runtime = process.execPath): readonly string[] {
  return [runtime, 'x', SCAFFOLDER, name, '--yes']
}

/** One step of the flow, through the Studio's runner: its exit code and both streams. */
async function run(
  command: readonly string[],
  cwd: string,
  timeoutMs: number,
  env?: Record<string, string>,
): Promise<{ code: number; output: string }> {
  const ran = await captureProcess(command, { cwd, timeoutMs, ...(env ? { env } : {}) })
  if (ran.spawnError) return { code: 1, output: `failed to run ${command[0]}: ${ran.spawnError}` }
  const output = `${ran.stdout}\n${ran.stderr}`.trim()
  if (ran.timedOut)
    return {
      code: 1,
      output: `${output}\n${command[0]} did not finish within ${timeoutMs}ms`.trim(),
    }
  return { code: ran.exitCode, output }
}

export async function createDomain(
  rawName: string,
  runtime = process.execPath,
): Promise<CreateDomainResult> {
  const name = rawName.trim().toLowerCase()
  if (!name || name.length > 64 || !SLUG.test(name)) {
    return {
      ok: false,
      error: 'Use lowercase letters, digits, dots and dashes (e.g. “crm” or “crm.acme.dev”).',
      output: '',
    }
  }
  const root = workspaceRoot()
  if (!root) return { ok: false, error: 'No workspace root is configured.', output: '' }
  const dir = join(root, name)
  if (existsSync(dir)) {
    return {
      ok: false,
      error: `A folder named “${name}” already exists in the workspace.`,
      output: '',
    }
  }

  // 1. Scaffold (non-interactive). `--yes` accepts defaults (astrale adapter, template).
  const scaffold = await run(scaffoldCommand(name, runtime), root, SCAFFOLD_TIMEOUT_MS, {
    BUN_BE_BUN: '1',
  })
  const scaffolded = registerDomain(dir)
  if (!scaffolded) {
    return {
      ok: false,
      error:
        'Scaffolding did not produce a domain with a schema binding Studio can read. See the log.',
      output: scaffold.output.slice(-6000),
    }
  }

  // 1b. Flag the placeholder origin for the agent (we ask for the name only, so the
  //     origin is `<name>.example.dev` until someone — or the agent — sets the real one).
  annotateOrigin(dir, scaffolded.schemaDirName)

  // 2. The Domain's first install, which writes its lockfile (every later one is frozen to it).
  //    Best-effort: a Domain whose install failed still opens, and says what its dependencies
  //    need, so a failed install is a soft warning, not a hard failure.
  const lines: string[] = []
  const failed = await runInstall(
    { cwd: dir, argv: ['pnpm', 'install'] },
    { onLine: (line) => lines.push(line) },
  )
  const install = { output: [...lines, ...(failed ? [failed.message] : [])].join('\n') }

  // 3. Register + boot with deps present. The live watcher may have already booted a
  //    deps-less fallback for this dir mid-install — stop it and boot fresh.
  const handle = registerDomain(dir)
  if (!handle) {
    return {
      ok: false,
      error: 'Scaffold incomplete — the config or the schema binding is missing.',
      output: combine(scaffold, install),
    }
  }
  stoppers.get(handle.id)?.()
  const { origin, stop } = await bootDomain(handle)
  stoppers.set(handle.id, stop)
  await getBundle(handle.id, true) // refresh the cache now that deps are installed

  return { ok: true, id: handle.id, origin, output: combine(scaffold, install) }
}

function combine(a: { output: string }, b: { output: string }): string {
  return `$ create-astrale-domain\n${a.output}\n\n$ pnpm install\n${b.output}`.trim().slice(-6000)
}

/**
 * Drop an agent-actionable marker on the origin line of the scaffolded schema.
 * The public schema/index.ts is now commonly a barrel, so the definition is
 * located statically below it. We only ask for the NAME, so the origin starts as the
 * `<name>.example.dev` placeholder — this comment tells a human (or the studio's
 * agent) it's a placeholder to change, and that the studio re-parses the literal
 * as the source of truth so the rename takes effect on save. Best-effort: the
 * template already explains the origin, so a parse miss is harmless.
 */
export function annotateOrigin(dir: string, schemaDirName = 'schema'): void {
  const definition = findSchemaDefinition(dir, schemaDirName)
  if (!definition) return
  const file = definition.file
  try {
    const src = readFileSync(file, 'utf8')
    if (src.includes('ORIGIN —')) return // already annotated (idempotent)
    const lines = src.split('\n')
    const index = Math.max(0, definition.line - 1)
    const pad = lines[index]?.match(/^[ \t]*/)?.[0] ?? ''
    const note =
      `${pad}// ORIGIN — the domain's permanent identity in the graph. It was set from the name as a\n` +
      `${pad}// PLACEHOLDER; change the literal or constant used here (e.g. to "crm.acme.dev"), ideally BEFORE\n` +
      `${pad}// the first deploy (the origin is hard to change once installed). The studio parses this\n` +
      `${pad}// schema statically as the source of truth, so the rename refreshes on save.\n`
    lines.splice(index, 0, note.trimEnd())
    writeFileSync(file, lines.join('\n'))
  } catch {
    /* best-effort */
  }
}
