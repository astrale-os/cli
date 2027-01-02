import type { Command } from 'commander'

import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DEFAULT_TIMEOUT_MS, DEFAULT_WAIT_MS } from '../../connection/timeouts'
import { buildProgram, normalizeRootVersionArgv } from '../index'

const cliRoot = join(import.meta.dir, '../../..')

function find(program: Command, path: string): Command {
  return path
    .split(' ')
    .reduce((command, name) => command.commands.find((child) => child.name() === name)!, program)
}

/** @evidence TEST-CLI-PROGRAM-VERSION-SINGLE-SOURCE */
test('the program version is the package and release-please version', async () => {
  const pkg = JSON.parse(readFileSync(join(cliRoot, 'package.json'), 'utf8')) as {
    version: string
  }
  const manifest = JSON.parse(
    readFileSync(join(cliRoot, '.release-please-manifest.json'), 'utf8'),
  ) as Record<string, string>
  expect((await buildProgram()).version()).toBe(pkg.version)
  expect(manifest['.']).toBe(pkg.version)
})

test('building the program loads no TypeScript: every command starts without it', () => {
  // Bun's module registry lists the CommonJS packages a program loaded: TypeScript and ts-morph are
  // read only by a command that reads code, never by the program every command starts from.
  const run = Bun.spawnSync([
    process.execPath,
    '-e',
    `const { buildProgram } = await import(${JSON.stringify(join(cliRoot, 'src/program/index.ts'))})
await buildProgram()
console.log(JSON.stringify(Object.keys(require.cache).filter((path) => /[\\\\/]node_modules[\\\\/](?:typescript|ts-morph)[\\\\/]/.test(path))))`,
  ])
  expect(run.stderr.toString()).toBe('')
  expect(JSON.parse(run.stdout.toString())).toEqual([])
}, 30_000)

test('root --version prints the CLI version while subcommands keep their own --version', async () => {
  const program = await buildProgram()
  let stdout = ''
  program.exitOverride().configureOutput({ writeOut: (chunk) => void (stdout += chunk) })
  await expect(
    program.parseAsync(normalizeRootVersionArgv(['node', 'astrale', '--ci', '--version'])),
  ).rejects.toMatchObject({ code: 'commander.version' })
  expect(stdout.trim()).toBe(program.version() ?? '')

  const seen: unknown[] = []
  find(program, 'ui init').action((path, options) => void seen.push(path, options.version))
  find(program, 'update').action((options) => void seen.push(options.version))
  for (const argv of [
    ['node', 'astrale', 'ui', 'init', './app', '--version', '0.3.0-beta.1', '--ci', '--no-prompt'],
    ['node', 'astrale', 'update', '--version', '1.0.0-beta.13'],
  ]) {
    await program.parseAsync(normalizeRootVersionArgv(argv))
  }
  expect(seen).toEqual(['./app', '0.3.0-beta.1', '1.0.0-beta.13'])
})

test("a command's subcommand runs when named, reading an option both take wherever it is written", async () => {
  const program = await buildProgram()
  const seen: unknown[] = []
  find(program, 'studio').action((path, options) => void seen.push(['studio', path, options]))
  find(program, 'studio status').action((options) => void seen.push(['status', options]))
  find(program, 'studio stop').action((path, options) => void seen.push(['stop', path, options]))
  find(program, 'studio legacy').action(
    (path, options) => void seen.push(['legacy', path, options]),
  )
  find(program, 'studio legacy status').action(
    (options) => void seen.push(['legacy status', options]),
  )
  find(program, 'studio legacy stop').action(
    (path, options) => void seen.push(['legacy stop', path, options]),
  )
  for (const argv of [
    ['studio', 'status', '--json'],
    ['studio', '--json', 'status'],
    ['studio', 'status'],
    ['studio', 'stop', './billing', '--force'],
    ['studio', 'stop', '--all', '--json'],
    ['studio', './billing', '--port', '4400', '--background'],
    ['studio', '--json'],
    ['studio', 'legacy', './billing', '--port', '4400', '--background'],
    ['studio', 'legacy', '--json'],
    ['studio', 'legacy', 'status', '--json'],
    ['studio', 'legacy', 'stop', './billing', '--force'],
  ])
    await program.parseAsync(['node', 'astrale', ...argv])
  expect(seen).toEqual([
    ['status', { json: true }],
    ['status', { json: true }],
    ['status', {}],
    ['stop', './billing', { force: true }],
    ['stop', undefined, { all: true, json: true }],
    ['studio', './billing', { browser: true, port: '4400', background: true }],
    ['studio', undefined, { browser: true, json: true }],
    ['legacy', './billing', { port: '4400', background: true }],
    ['legacy', undefined, { json: true }],
    ['legacy status', { json: true }],
    ['legacy stop', './billing', { force: true }],
  ])
})

/** @evidence TEST-CLI-PROGRAM-BUILDS-ISOLATED-ROOTS */
test('builds a fresh Commander root for each consumer', async () => {
  const first = await buildProgram()
  first.command('__temporary-test-command')
  const second = await buildProgram()
  expect(second.commands.some((command) => command.name() === '__temporary-test-command')).toBe(
    false,
  )
})

test('--root is offered where a command reaches an instance, never where it calls Admin alone', async () => {
  const program = await buildProgram()
  const offers = (path: string) =>
    find(program, path).options.some((option) => option.long === '--root')
  for (const path of [
    'call',
    'get',
    'query',
    'mutate',
    'introspect',
    'upload',
    'download',
    'token',
    'logs',
    'view',
    'execution status',
    'execution result',
    'execution signal',
    'repo clone',
    'domain list',
    'domain install',
    'domain uninstall',
    'domain installation apply',
    'instance invite',
    'identity register',
  ]) {
    expect([path, offers(path)]).toEqual([path, true])
  }
  for (const path of [
    'instance list',
    'instance create',
    'instance delete',
    'instance status',
    'instance root import',
    'domain versions',
    'admin hosts',
    'issue report',
    'issue list',
  ]) {
    expect([path, offers(path)]).toEqual([path, false])
  }
})

test('instance root import fails and names --root, without reading or writing anything', () => {
  const home = mkdtempSync(join(tmpdir(), 'astrale-root-import-'))
  try {
    const run = Bun.spawnSync(
      [
        process.execPath,
        join(cliRoot, 'bin/astrale.ts'),
        'instance',
        'root',
        'import',
        'demo.on.astrale.cloud',
        '--yes',
        '--json',
      ],
      { env: { ...process.env, ASTRALE_HOME: home, NO_UPDATE_NOTIFIER: '1' } },
    )
    expect(run.exitCode).toBe(1)
    expect(run.stdout.toString()).toBe('')
    expect(JSON.parse(run.stderr.toString().trim().split('\n').at(-1)!)).toMatchObject({
      error: 'ROOT_IMPORT_REMOVED',
      hint: expect.stringContaining('-i demo.on.astrale.cloud --root'),
    })
    expect(existsSync(join(home, 'identities.json'))).toBe(false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('--timeout says what it bounds: the request, and the wait of a command that waits', async () => {
  const program = await buildProgram()
  const timeout = (path: string) => {
    const options = find(program, path).options.filter((option) => option.long === '--timeout')
    expect(options).toHaveLength(1)
    return options[0]!.description
  }
  for (const path of ['domain install', 'domain uninstall', 'call', 'execution result'])
    expect(timeout(path)).toBe(
      `Request timeout in ms (default: ${DEFAULT_TIMEOUT_MS}); while waiting for the outcome, it bounds the request and the wait together (default wait: ${DEFAULT_WAIT_MS})`,
    )
  for (const path of ['query', 'execution status', 'domain list'])
    expect(timeout(path)).toBe(`Request timeout in ms (default: ${DEFAULT_TIMEOUT_MS})`)
})

/** Everything of a command Commander parses argv and prints help with, its subcommands included. */
function shape(command: Command): unknown {
  const internal = command as unknown as {
    _hidden: boolean
    _defaultCommandName: string | null
    _actionHandler: unknown
    _lifeCycleHooks: Record<string, unknown[]>
  }
  return {
    name: command.name(),
    aliases: command.aliases(),
    description: command.description(),
    summary: command.summary(),
    usage: command.usage(),
    hidden: internal._hidden,
    defaultCommand: internal._defaultCommandName,
    action: internal._actionHandler !== null,
    hooks: Object.fromEntries(
      Object.entries(internal._lifeCycleHooks).map(([event, hooks]) => [event, hooks.length]),
    ),
    help: command.helpInformation(),
    options: command.options.map((option) => ({
      flags: option.flags,
      description: option.description,
      defaultValue: option.defaultValue,
      presetArg: option.presetArg,
      mandatory: option.mandatory,
      hidden: option.hidden,
      choices: option.argChoices,
    })),
    arguments: command.registeredArguments.map((argument) => ({
      name: argument.name(),
      description: argument.description,
      required: argument.required,
      variadic: argument.variadic,
    })),
    commands: command.commands.map(shape),
  }
}

/** @evidence TEST-CLI-PROGRAM-ADDRESSED-COMMAND-ONLY */
test('a program built for argv holds only the root command it names, exactly as complete', async () => {
  const complete = await buildProgram()
  expect(complete.commands.length).toBeGreaterThan(20)
  for (const command of complete.commands) {
    for (const name of [command.name(), ...command.aliases()]) {
      for (const argv of [
        ['node', 'astrale', name],
        ['node', 'astrale', '--ci', '--no-prompt', name, '--help'],
      ]) {
        const addressed = await buildProgram(argv)
        expect(addressed.commands).toHaveLength(1)
        expect(shape(addressed.commands[0]!)).toEqual(shape(command))
        expect(addressed.version()).toBe(complete.version())
        expect(addressed.options.map((option) => option.flags)).toEqual(
          complete.options.map((option) => option.flags),
        )
      }
    }
  }
})

/** @evidence TEST-CLI-PROGRAM-ADDRESSED-COMMAND-ONLY */
test('an argv that reaches the root itself gets the complete program', async () => {
  const names = (await buildProgram()).commands.map((command) => command.name())
  for (const argv of [
    [],
    ['--help'],
    ['-h'],
    ['--ci'],
    ['--no-prompt', '--ci'],
    ['help'],
    ['help', 'query'],
    ['quer'],
    ['Query'],
    ['--unknown', 'query'],
    ['--', 'query'],
    ['-Vh'],
    ['--cli-version', '--help'],
  ]) {
    const program = await buildProgram(['node', 'astrale', ...argv])
    expect(program.commands.map((command) => command.name())).toEqual(names)
  }
})

test('the root version alone loads no command and still prints the version', async () => {
  for (const flags of [['--cli-version'], ['-V'], ['--ci', '--cli-version', '--no-prompt']]) {
    const argv = normalizeRootVersionArgv(['node', 'astrale', ...flags])
    const program = await buildProgram(argv)
    expect(program.commands).toHaveLength(0)
    let stdout = ''
    program.exitOverride().configureOutput({ writeOut: (chunk) => void (stdout += chunk) })
    await expect(program.parseAsync(argv)).rejects.toMatchObject({ code: 'commander.version' })
    expect(stdout.trim()).toBe(program.version() ?? '')
  }
  const argv = normalizeRootVersionArgv(['node', 'astrale', '--version'])
  expect((await buildProgram(argv)).commands).toHaveLength(0)
})

test('argv parses on the program built for it as on the complete program', async () => {
  const reached = async (program: Command, argv: readonly string[]) => {
    const seen: unknown[] = []
    const visit = (command: Command, path: readonly string[]) => {
      command.exitOverride()
      command.configureOutput({ writeOut: () => {}, writeErr: () => {} })
      command.action((...args: unknown[]) => {
        const own = args.at(-1) as Command
        seen.push([path.join(' '), args.slice(0, -2), own.opts(), own.optsWithGlobals()])
      })
      for (const child of command.commands) visit(child, [...path, child.name()])
    }
    visit(program, [])
    try {
      await program.parseAsync(['node', 'astrale', ...argv])
    } catch (error) {
      seen.push(['error', (error as { code?: string }).code, (error as Error).message])
    }
    return seen
  }
  for (const argv of [
    ['query', '--file', 'query.v7.json', '--limit', '5', '--format', 'json'],
    ['--ci', 'call', '/:kernel.astrale.ai:function.whoami', '--params', '{}'],
    ['get', '@abc', '--ci', '-i', 'staging'],
    ['issue', 'Title', '--body', 'Details'],
    ['instance', 'invitation', 'status', 'demo'],
    ['domain', 'install', 'crm.example', '--yes'],
    ['studio', '--json', 'status'],
    ['idp', 'rm', 'corp'],
    ['whoami', '--json'],
    ['query'],
    ['query', 'a', 'b', 'c'],
    ['query', '--frmat', 'json'],
    ['query', '--format', 'xml', '/:a'],
    ['instance', 'lst'],
    ['domain'],
  ]) {
    const addressed = await buildProgram(['node', 'astrale', ...argv])
    expect(await reached(addressed, argv)).toEqual(await reached(await buildProgram(), argv))
  }
})

test("the binary reports a parse error against the complete program, naming every command's neighbours", async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const home = mkdtempSync(join(tmpdir(), 'astrale-program-errors-'))
  try {
    const run = (...args: string[]) => {
      const child = Bun.spawnSync([process.execPath, join(cliRoot, 'bin/astrale.ts'), ...args], {
        env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1' },
        stdin: 'ignore',
      })
      return { code: child.exitCode, stderr: child.stderr.toString() }
    }
    const unknown = run('quer', '--ci')
    expect(unknown.code).toBe(1)
    expect(unknown.stderr).toContain('astrale query')
    // a group's unknown subcommand: the program built for `instance` alone, the report from all
    const nested = run('instance', 'lst', '--ci')
    expect(nested.code).toBe(1)
    expect(nested.stderr).toContain('astrale instance list')
    const missing = run('get', '--ci')
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('astrale get')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}, 60_000)
