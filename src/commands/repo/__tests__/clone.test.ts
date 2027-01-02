import { ResponseError } from '@astrale-os/sdk/client'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'

import { repoCloneCommand, type CloneDependencies } from '../clone'

class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`)
  }
}

const PATH = '/:repositories.astrale.app~"repositories.astrale.app:class.repository"(domains)'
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
  const clones: {
    url: string
    directory: string
    path: string | undefined
    identity: string | undefined
    root: boolean | undefined
  }[] = []
  const located: { options: object; path: string }[] = []
  const value: CloneDependencies = {
    gitVersion: () => 'git version 2.43.0',
    account: async () => 'lea@acme.com',
    locate: async (options, path) => {
      located.push({ options, path })
      return 'https://marc.eu.astrale.ai/api'
    },
    installHelper: async () => ({ directory: '/home/me/.astrale/git', onPath: false }),
    clone: async (url, directory, env, identity, root) => {
      clones.push({ url, directory, path: env.PATH, identity, root })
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
  expect(clones[0]!.identity).toBeUndefined()
  expect(clones[0]!.path?.startsWith('/home/me/.astrale/git:')).toBe(true)
})

test('with --root, the clone keeps acting as root, asked for by the same account', async () => {
  const { value, clones, located } = deps()
  await repoCloneCommand('marc', undefined, { root: true, as: 'owner' }, value)
  expect(located[0]!.options).toEqual({ instance: 'marc', root: true, as: 'owner' })
  expect(clones).toMatchObject([{ identity: 'owner', root: true }])
})

test.each([
  ['the Function is unknown', 3001, undefined],
  [
    'the Class of the path is unknown',
    1003,
    {
      code: 'QUERY_INPUT_INVALID',
      details: { issue: 'QUERY_CLASS_UNRESOLVED', path: '/document/list/nodes/0/path' },
    },
  ],
  [
    'the Domain is unknown',
    1003,
    { code: 'SCHEMA_NOT_FOUND', details: { origin: 'repositories.astrale.app' } },
  ],
])(
  'an instance that still has the former Repositories app is cloned from it: %s',
  async (_case, code, reason) => {
    const former = PATH.replaceAll('repositories.astrale.app', 'repositories.astrale.ai')
    const { value, clones } = deps({
      locate: async (_options, path) => {
        if (path !== former)
          throw new ResponseError(code as never, 'refused', 'invocation' as never, reason)
        return 'https://marc.eu.astrale.ai/api'
      },
    })
    const plan = await repoCloneCommand('marc', undefined, {}, value)
    expect(plan.path).toBe(former)
    expect(clones[0]!.url).toBe(`astrale::https://marc.eu.astrale.ai${former}`)
  },
)

test('without an instance, the current one is cloned, into the directory given', async () => {
  const { value, clones, located } = deps()
  await repoCloneCommand(undefined, 'app', { repository: 'tools' }, value)
  expect(located[0]).toEqual({
    options: { repository: 'tools' },
    path: '/:repositories.astrale.app~"repositories.astrale.app:class.repository"(tools)',
  })
  expect(clones[0]!.directory).toBe('app')
})

test('--as is kept by the clone, so later pushes use the same identity', async () => {
  const { value, clones } = deps()
  await repoCloneCommand('marc', undefined, { as: 'lea' }, value)
  expect(clones[0]!.identity).toBe('lea')
})

test('a repository the account cannot see names the account and the real address', async () => {
  const { value } = deps({
    locate: async (_options, _path, onTarget) => {
      onTarget('https://marc.eu.astrale.ai/api')
      throw new ResponseError(3002 as never, 'missing', 'invocation' as never)
    },
  })
  await expect(repoCloneCommand('marc', undefined, {}, value)).rejects.toThrow(Exit)
  const text = errors.join('\n')
  expect(text).toContain('your account (lea@acme.com) cannot see it')
  expect(text).toContain('https://marc.eu.astrale.ai/builder')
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
