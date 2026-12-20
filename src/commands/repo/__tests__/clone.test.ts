import { ResponseError } from '@astrale-os/sdk/client'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'

import { repoCloneCommand, type CloneDependencies } from '../clone'

class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`)
  }
}

const PATH = '/:repositories.astrale.ai~"repositories.astrale.ai:class.repository"(domains)'
let errors: string[]
let restore: (() => void)[]

beforeEach(() => {
  errors = []
  restore = [
    spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Exit(code ?? 0)
    }) as never),
    spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '))
    }),
    spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
      errors.push(String(chunk))
      return true
    }) as never),
    spyOn(console, 'log').mockImplementation(() => undefined),
    spyOn(process.stdout, 'write').mockImplementation((() => true) as never),
  ].map((spy) => () => spy.mockRestore())
})
afterEach(() => restore.forEach((undo) => undo()))

function deps(overrides: Partial<CloneDependencies> = {}) {
  const clones: { url: string; directory: string; path: string | undefined }[] = []
  const located: { options: object; path: string }[] = []
  const value: CloneDependencies = {
    gitVersion: () => 'git version 2.43.0',
    locate: async (options, path) => {
      located.push({ options, path })
      return 'https://marc.eu.astrale.ai/api'
    },
    installHelper: async () => ({ directory: '/home/me/.astrale/git', onPath: false }),
    clone: async (url, directory, env) => {
      clones.push({ url, directory, path: env.PATH })
      return 0
    },
    ...overrides,
  }
  return { value, clones, located }
}

test('clones the Domains repository of the named instance with its astrale:: URL', async () => {
  const { value, clones, located } = deps()
  const plan = await repoCloneCommand('marc', undefined, {}, value)
  expect(located).toEqual([{ options: { instance: 'marc' }, path: PATH }])
  expect(plan).toEqual({
    instanceUrl: 'https://marc.eu.astrale.ai',
    path: PATH,
    url: `astrale::https://marc.eu.astrale.ai${PATH}`,
    directory: 'domains',
  })
  expect(clones).toHaveLength(1)
  expect(clones[0]!.url).toBe(plan.url)
  expect(clones[0]!.path?.startsWith('/home/me/.astrale/git:')).toBe(true)
})

test('without an instance, the current one is cloned, into the directory given', async () => {
  const { value, clones, located } = deps()
  await repoCloneCommand(undefined, 'app', { repository: 'tools' }, value)
  expect(located[0]).toEqual({
    options: { repository: 'tools' },
    path: '/:repositories.astrale.ai~"repositories.astrale.ai:class.repository"(tools)',
  })
  expect(clones[0]!.directory).toBe('app')
})

test('git missing: say how to install it, per system', async () => {
  const { value } = deps({ gitVersion: () => undefined })
  await expect(repoCloneCommand('marc', undefined, {}, value)).rejects.toThrow(Exit)
  expect(errors.join('\n')).toContain('GIT_MISSING')
  expect(errors.join('\n')).toContain('xcode-select --install')
})

test.each([
  [3002, 'Repository not found'],
  [2004, 'cannot read this repository'],
  [2001, 'Run `astrale auth login`'],
])('a Kernel refusal %d is worded before git runs', async (code, message) => {
  const { value, clones } = deps({
    locate: async () => {
      throw new ResponseError(code as never, 'refused', 'invocation' as never)
    },
  })
  await expect(repoCloneCommand('marc', undefined, {}, value)).rejects.toThrow(Exit)
  expect(errors.join('\n')).toContain(message)
  expect(clones).toEqual([])
})

test('a failed git clone exits with its code', async () => {
  const { value } = deps({ clone: async () => 128 })
  const failed = repoCloneCommand('marc', undefined, {}, value)
  await expect(failed).rejects.toEqual(new Exit(128))
})
