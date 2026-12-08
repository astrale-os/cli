import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
/**
 * The Studio's loading, measured end to end the way a person meets it: `astrale studio --json` is
 * started on a Project, its launch events are timed, and a headless Chromium opens the page as soon
 * as the port answers, as the desktop app does. It reports:
 *
 * - server: `listening` and `ready` (every Domain indexed), and when each Domain landed;
 * - page: `committed` and `rendered` (first screen in the document, then painted), the Project
 *   overview on screen, and the overview complete (a card per Domain, every Domain's local facts
 *   read);
 * - switching: each Domain's Schema level opened from the overview, then each lens of one Domain.
 *
 *   bun studio/bench/launch.ts <project> [--port 4471] [--cold] [--runs 1] [--json out.json]
 *     [--switch 3] [--no-browser] [--constrained] [--cli <astrale>]
 *
 * `--cli` runs a built CLI (a release binary, or `dist/astrale.js` from `pnpm build`) instead of
 * this checkout's `bin/astrale.ts`. A release starts every process from its whole program, the
 * islands that read each Domain included, which a source checkout loads module by module.
 *
 * `--constrained` runs the Studio as a small machine would: one Domain read at a time
 * (`DOMAIN_STUDIO_CONCURRENCY=1`), on two cores where the system can pin them (`taskset` on
 * Linux), on the efficiency cores at background priority on macOS (`taskpolicy -c background`).
 * The page's browser is not constrained.
 *
 * `--cold` deletes each Domain's persisted bundle (`.domain-studio/.cache`) before every run: a
 * Studio's derived state only, never a source. Point it at a fixture (`fixture.ts`) or a copy of a
 * Project, never at a folder someone is working in. The Studio home is a fresh folder per run, so
 * the machine's own Studio state is neither read nor written.
 */
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { ProjectRead } from '../shared/contracts/versions'

interface Options {
  project: string
  port: number
  cold: boolean
  runs: number
  json?: string
  switches: number
  browser: boolean
  constrained: boolean
  /** A built CLI to run; this checkout's sources when absent. */
  cli?: string
}

function parseOptions(argv: readonly string[]): Options {
  const options: Options = {
    project: '',
    port: 4471,
    cold: false,
    runs: 1,
    switches: 3,
    browser: true,
    constrained: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const value = () => {
      const next = argv[++i]
      if (next === undefined) throw new Error(`${arg} needs a value`)
      return next
    }
    if (arg === '--port') options.port = Number(value())
    else if (arg === '--cold') options.cold = true
    else if (arg === '--runs') options.runs = Number(value())
    else if (arg === '--json') options.json = value()
    else if (arg === '--switch') options.switches = Number(value())
    else if (arg === '--no-browser') options.browser = false
    else if (arg === '--constrained') options.constrained = true
    else if (arg === '--cli') options.cli = resolve(value())
    else if (arg.startsWith('--')) throw new Error(`unknown flag ${arg}`)
    else options.project = resolve(arg)
  }
  if (!options.project) throw new Error('usage: launch.ts <project> [--cold] [--port n] ...')
  return options
}

const studioRoot = resolve(import.meta.dirname, '..')
const cliEntry = join(studioRoot, '..', 'bin', 'astrale.ts')

interface RunResult {
  mode: 'cold' | 'warm'
  constrained: boolean
  /** The CLI that ran: `source`, or the built CLI's path. */
  cli: string
  domains: number
  server: { listeningMs?: number; readyMs?: number; landedMs: number[] }
  page?: {
    committedMs?: number
    renderedMs?: number
    overviewMs?: number
    overviewCompleteMs?: number
    /** Each Domain opened from the overview, in milliseconds; null when it never drew. */
    domainSwitchMs: Array<number | null>
    lensSwitchMs: Record<string, number | null>
    /** What did not draw within its limit, by address. */
    failures: string[]
  }
}

/** Each Domain's persisted bundle, under a scan of the Project as the Studio scans it. */
async function dropPersistedBundles(project: string): Promise<number> {
  const { resolveTarget } = await import('../server/workspace/scan')
  let dropped = 0
  for (const domain of resolveTarget(project)) {
    const cache = join(domain.root, '.domain-studio', '.cache')
    if (existsSync(cache)) {
      rmSync(cache, { recursive: true, force: true })
      dropped++
    }
  }
  return dropped
}

/** What runs the Studio on a small machine's share of this one; nothing when unconstrained. */
function constraint(options: Options): string[] {
  if (!options.constrained) return []
  if (process.platform === 'darwin') return ['taskpolicy', '-c', 'background']
  if (process.platform === 'linux') return ['taskset', '-c', '0,1']
  return []
}

/** The command that starts the CLI: the built one when given, else this checkout's sources. */
function cliCommand(options: Options): string[] {
  if (options.cli === undefined) return [process.execPath, cliEntry]
  // a bundle for Node is run by this Bun, as `bun dist/astrale.js` would
  return options.cli.endsWith('.js') ? [process.execPath, options.cli] : [options.cli]
}

async function runOnce(options: Options, mode: 'cold' | 'warm'): Promise<RunResult> {
  if (mode === 'cold') await dropPersistedBundles(options.project)
  const home = mkdtempSync(join(tmpdir(), 'studio-bench-home-'))
  const started = performance.now()
  const at = () => Math.round(performance.now() - started)
  const child = Bun.spawn(
    [
      ...constraint(options),
      ...cliCommand(options),
      'studio',
      options.project,
      '--port',
      String(options.port),
    ],
    {
      cwd: studioRoot,
      env: {
        ...process.env,
        ASTRALE_HOME: home,
        ASTRALE_STUDIO_FOLDER_PICKER: 'off',
        ASTRALE_STUDIO_PUBLISH: 'off',
        ...(options.constrained ? { DOMAIN_STUDIO_CONCURRENCY: '1' } : {}),
      },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  const result: RunResult = {
    mode,
    constrained: options.constrained,
    cli: options.cli ?? 'source',
    domains: 0,
    server: { landedMs: [] },
  }
  const output: string[] = []
  // each Domain indexed is one line, `  done/total  origin`, on the server's output
  const follow = async (stream: ReadableStream<Uint8Array>) => {
    let buffered = ''
    for await (const chunk of stream) {
      buffered += new TextDecoder().decode(chunk)
      let newline = buffered.indexOf('\n')
      while (newline >= 0) {
        const line = buffered.slice(0, newline)
        buffered = buffered.slice(newline + 1)
        newline = buffered.indexOf('\n')
        output.push(line)
        const landed = /^\s+(\d+)\/(\d+)\s/.exec(line)
        if (landed) {
          result.domains = Number(landed[2])
          result.server.landedMs.push(at())
        }
      }
    }
  }
  void follow(child.stdout as ReadableStream<Uint8Array>)
  void follow(child.stderr as ReadableStream<Uint8Array>)
  const url = `http://127.0.0.1:${options.port}`
  const launchState = async (): Promise<{ indexed?: boolean } | undefined> => {
    try {
      return (await (await fetch(`${url}/api/launch`)).json()) as { indexed?: boolean }
    } catch {
      return undefined
    }
  }
  const until = async (done: () => Promise<boolean>, what: string, timeoutMs = 1_800_000) => {
    const deadline = performance.now() + timeoutMs
    while (!(await done())) {
      if (child.exitCode !== null)
        throw new Error(`the Studio exited before ${what}:\n${output.join('\n')}`)
      if (performance.now() > deadline) throw new Error(`no ${what} within ${timeoutMs}ms`)
      await Bun.sleep(25)
    }
  }
  const ready = async () => {
    await until(async () => (await launchState())?.indexed === true, 'the index')
    result.server.readyMs ??= at()
  }

  try {
    await until(async () => (await launchState()) !== undefined, 'the port')
    result.server.listeningMs = at()
    if (options.browser) result.page = await measurePage(url, at, ready)
    await ready()
  } finally {
    child.kill('SIGTERM')
    await Promise.race([child.exited, Bun.sleep(10_000)])
    child.kill('SIGKILL')
    rmSync(home, { recursive: true, force: true })
  }
  return result
}

async function measurePage(
  url: string,
  at: () => number,
  ready: () => Promise<void>,
): Promise<NonNullable<RunResult['page']>> {
  const require = createRequire(join(studioRoot, 'package.json'))
  const { chromium } = require('@playwright/test') as typeof import('@playwright/test')
  const browser = await chromium.launch({ headless: true })
  const page: NonNullable<RunResult['page']> = {
    domainSwitchMs: [],
    lensSwitchMs: {},
    failures: [],
  }
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const tab = await context.newPage()
    const marks = {
      committed: tab
        .waitForSelector('html[data-studio-committed="true"]', { state: 'attached', timeout: 0 })
        .then(() => (page.committedMs = at())),
      rendered: tab
        .waitForSelector('html[data-studio-rendered="true"]', { state: 'attached', timeout: 0 })
        .then(() => (page.renderedMs = at())),
    }
    await tab.goto(`${url}/project`)
    await Promise.all([marks.committed, marks.rendered])
    await tab.getByTestId('project-level').waitFor({ timeout: 0 })
    page.overviewMs = at()
    // complete: every Domain's local facts read, and a card drawn for each
    for (;;) {
      const read = (await (await fetch(`${url}/api/project`)).json()) as ProjectRead
      const pending = read.domains.filter((domain) => domain.local.state === 'reading').length
      const cards = await tab.locator('.scene-box[data-box-id^="domain:"]').count()
      if (pending === 0 && cards >= read.domains.length) break
      await Bun.sleep(100)
    }
    page.overviewCompleteMs = at()
    await ready()

    const domains = (await (await fetch(`${url}/api/project/domains`)).json()) as Array<{
      id: string
    }>
    // in the page, as Back/Forward moves it: no reload, the queries it holds stay
    const go = (path: string) =>
      tab.evaluate((to) => {
        window.history.pushState(null, '', to)
        window.dispatchEvent(new PopStateEvent('popstate'))
      }, path)
    /** How long `step` takes to draw what `drawn` waits for; null, and noted, past its limit. */
    const timed = async (what: string, step: () => Promise<unknown>): Promise<number | null> => {
      const before = performance.now()
      try {
        await step()
        return Math.round(performance.now() - before)
      } catch (error) {
        page.failures.push(`${what}: ${(error as Error).message.split('\n')[0]}`)
        return null
      }
    }
    for (const domain of domains.slice(0, Number(process.env.BENCH_SWITCHES ?? 3))) {
      const address = `/domain/${encodeURIComponent(domain.id)}?lens=structure`
      page.domainSwitchMs.push(
        await timed(address, async () => {
          await go(address)
          await tab.getByTestId('schema-level').waitFor({ timeout: 120_000 })
          await tab.locator('.scene-box').first().waitFor({ timeout: 120_000 })
        }),
      )
      await go('/project')
      await tab.getByTestId('project-level').waitFor({ timeout: 60_000 })
    }
    const first = `/domain/${encodeURIComponent(domains[0]!.id)}?lens=structure`
    await go(first)
    await tab.locator('.scene-box').first().waitFor({ timeout: 120_000 })
    for (const lens of ['behavior', 'rules', 'views', 'structure']) {
      page.lensSwitchMs[lens] = await timed(`${first} → ${lens}`, async () => {
        await tab.getByTestId('lens-switch').locator(`button[data-lens="${lens}"]`).click()
        await tab.waitForURL(new RegExp(`lens=${lens}`), { timeout: 60_000 })
        // every lens draws on the canvas
        await tab
          .locator(`[data-testid="schema-level"][data-lens="${lens}"] .scene-box`)
          .first()
          .waitFor({ timeout: 60_000 })
      })
    }
  } finally {
    await browser.close()
  }
  return page
}

const options = parseOptions(process.argv.slice(2))
process.env.BENCH_SWITCHES = String(options.switches)
const results: RunResult[] = []
for (let run = 0; run < options.runs; run++) {
  // a cold run first when asked, then the same launch warm
  if (options.cold) {
    const cold = await runOnce(options, 'cold')
    results.push(cold)
    console.log(JSON.stringify(cold))
  }
  const warm = await runOnce(options, 'warm')
  results.push(warm)
  console.log(JSON.stringify(warm))
}
if (options.json) writeFileSync(options.json, `${JSON.stringify(results, null, 2)}\n`)
