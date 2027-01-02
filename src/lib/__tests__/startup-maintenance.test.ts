import { describe, expect, test } from 'bun:test'

import {
  agentReleaseNotice,
  releaseUpdateArgs,
  shouldNotifyAgent,
  shouldRunStartupMaintenance,
} from '../startup-maintenance'

describe('startup maintenance admission', () => {
  test('runs only for ordinary interactive commands', () => {
    expect(shouldRunStartupMaintenance(['astrale', 'bin', 'get'], {}, true)).toBe(true)
    expect(shouldRunStartupMaintenance(['astrale', 'bin'], {}, true)).toBe(false)
    expect(shouldRunStartupMaintenance(['astrale', 'bin', 'get'], {}, false)).toBe(false)
  })

  test('never interferes with explicit maintenance, help, or machine mode', () => {
    for (const args of [
      ['update'],
      ['skills', 'status'],
      ['setup'],
      ['get', '--json'],
      ['get', '--no-prompt'],
      ['--help'],
      ['--version'],
    ]) {
      expect(shouldRunStartupMaintenance(['astrale', 'bin', ...args], {}, true)).toBe(false)
    }
    expect(shouldRunStartupMaintenance(['astrale', 'bin', 'get'], { CI: '1' }, true)).toBe(false)
    expect(
      shouldRunStartupMaintenance(['astrale', 'bin', 'get'], { ASTRALE_UPDATE_REEXEC: '1' }, true),
    ).toBe(false)
  })
})

describe('update notice for a coding agent', () => {
  const command = ['astrale', 'bin', 'get', '--json']

  test('reaches an agent, whatever the output format', () => {
    for (const environment of [{ AI_AGENT: 'pi' }, { CLAUDECODE: '1' }, { OPENCODE: '1' }]) {
      expect(shouldNotifyAgent(command, environment, false)).toBe(true)
      expect(shouldNotifyAgent(command.slice(0, 3), environment, false)).toBe(true)
    }
  })

  test('stays out of scripts, CI, maintenance commands and a terminal that gets the question', () => {
    const agent = { AI_AGENT: 'pi' }
    expect(shouldNotifyAgent(command, {}, false)).toBe(false)
    expect(shouldNotifyAgent(command, { ...agent, CI: '1' }, false)).toBe(false)
    expect(shouldNotifyAgent([...command, '--ci'], agent, false)).toBe(false)
    expect(shouldNotifyAgent(['astrale', 'bin', 'update'], agent, false)).toBe(false)
    expect(shouldNotifyAgent(['astrale', 'bin', '--version'], agent, false)).toBe(false)
    expect(shouldNotifyAgent(['astrale', 'bin', 'get'], agent, true)).toBe(false)
  })

  test('names both versions and the command for the installed channel', () => {
    expect(
      agentReleaseNotice({ channel: 'beta', currentVersion: '1.0.0', latestVersion: '1.1.0' }),
    ).toBe(
      'Astrale CLI 1.1.0 is available (current: 1.0.0). Run `astrale update --no-deps --channel beta` to update it.',
    )
  })
})

describe('startup release update', () => {
  test('applies the offered release from the channel it was read on', () => {
    expect(releaseUpdateArgs({ channel: 'beta' })).toEqual([
      'update',
      '--no-deps',
      '--channel',
      'beta',
    ])
  })
})
