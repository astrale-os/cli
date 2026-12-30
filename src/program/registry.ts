import { type Command, Option } from 'commander'

import type { CommandDefinition, CommandGroup } from './command'

type CommanderAction = Parameters<Command['action']>[0]

/**
 * Register a single command on a Commander program or subcommand.
 */
export function registerCommand(parent: Command, def: CommandDefinition, isDefault = false): void {
  const cmd = parent
    .command(def.name, { hidden: def.hidden ?? false, isDefault })
    .description(def.description)

  if (def.summary) cmd.summary(def.summary)

  for (const alias of def.aliases ?? []) cmd.alias(alias)
  for (const arg of def.arguments ?? []) {
    const name = arg.variadic ? `${arg.name}...` : arg.name
    cmd.argument(arg.required !== false ? `<${name}>` : `[${name}]`, arg.description)
  }

  const valuedByEquals: string[] = []
  const identities: string[] = []
  for (const opt of def.options ?? []) {
    const option = new Option(opt.flags, opt.description)
    if (opt.choices) option.choices(opt.choices)
    if (opt.default !== undefined) option.default(opt.default)
    if (opt.hidden) option.hideHelp()
    if (opt.required) option.makeOptionMandatory()
    if (opt.repeatable) {
      // Commander stores `true` for an optional value written bare, replacing what was collected
      // before; a preset value keeps every occurrence in the array.
      if (option.optional) option.preset('')
      option.argParser((value: string, previous: unknown) => [
        ...(Array.isArray(previous) ? (previous as string[]) : []),
        value,
      ])
      if (option.optional && option.long !== undefined) valuedByEquals.push(option.long)
    }
    if (opt.identity) identities.push(option.attributeName())
    cmd.addOption(option)
  }
  if (identities.length > 0) {
    cmd.hook('preAction', async (_, action) => {
      for (const key of identities) {
        const value: unknown = action.getOptionValue(key)
        // Only an email needs the registry, whose modules a command without one never loads.
        if (typeof value !== 'string' || !value.includes('@')) continue
        const { resolveIdentityName } = await import('../identity/registry')
        action.setOptionValue(key, await resolveIdentityName(value))
      }
    })
  }
  if (valuedByEquals.length > 0) {
    // Commander gives an optional value the next argument when it is not an option; these
    // options take theirs only after `=`, so a bare occurrence is written `--flag=` (value '').
    const parseOptions = cmd.parseOptions.bind(cmd)
    cmd.parseOptions = (argv: string[]) =>
      parseOptions(bindOptionalValuesByEquals(argv, valuedByEquals))
  }

  // CommandDefinition keeps each callback tuple opaque; Commander materializes
  // that tuple only after this definition has registered its arguments/options.
  cmd.action(def.action as CommanderAction)

  if (def.afterHelpText) cmd.addHelpText('after', def.afterHelpText)

  if (def.commands !== undefined && def.commands.length > 0) {
    for (const sub of def.commands) registerCommand(cmd, sub)
    // Commander reads the command's options before its subcommand's, wherever they were written:
    // an option both take (`studio status --json`) is the subcommand's, as written.
    cmd.hook('preAction', (command, action) => {
      if (action === command) return
      for (const option of action.options) {
        const key = option.attributeName()
        if (action.getOptionValue(key) === undefined && command.getOptionValue(key) !== undefined)
          action.setOptionValue(key, command.getOptionValue(key))
      }
    })
  }
}

/**
 * Rewrite each bare occurrence of the named long options, before a `--` literal, to `--flag=`, so
 * Commander never binds the next argument to them.
 */
export function bindOptionalValuesByEquals(
  argv: readonly string[],
  longFlags: readonly string[],
): string[] {
  const end = argv.indexOf('--')
  return argv.map((token, index) =>
    (end === -1 || index < end) && longFlags.includes(token) ? `${token}=` : token,
  )
}

/**
 * Register a command group (subcommand with nested commands). Supports
 * one level of nested subgroups via `group.subgroups`.
 */
export function registerGroup(parent: Command, group: CommandGroup): void {
  const sub = parent
    .command(group.name, { hidden: group.hidden ?? false })
    .description(group.description)
  if (group.summary) sub.summary(group.summary)
  for (const def of group.commands) registerCommand(sub, def, def.name === group.defaultCommand)
  for (const nested of group.subgroups ?? []) registerGroup(sub, nested)
}
