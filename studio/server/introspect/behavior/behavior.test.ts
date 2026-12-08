/**
 * The behavior data on Studio's overlay: Keys on Studio's terms, gaps in its words, and, where the
 * sources are at hand, the text they write at the places the behavior data names.
 */
import { BEHAVIOR_KEY, type Behavior } from '@astrale-os/sdk/behavior'
import { ENVIRONMENT_KEY } from '@astrale-os/sdk/environment'
import { extensionSet, type ExtensionSubject } from '@astrale-os/sdk/extension'
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { SchemaIR } from '../../../shared/contracts/schema'
import type { FrontendDeclaration } from '../anatomy/views/routes'

import { activeProviders } from '../environment'
import { behaviorOverlay } from './overlay'
import { sourceQuotes } from './quotes'
import {
  definitionModules,
  frontendInput,
  servedBehavior,
  servedOverlay,
  withAuthoredDefinitions,
} from './read'

const ORIGIN = 'tasks.example'

/** A mark in its own colours: a small icon, as a Provider declares one. */
const POST_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#0EA5E9"/><path d="M5 12 19 6l-4 13-3-5z" fill="#fff"/></svg>'

const root = mkdtempSync(join(tmpdir(), 'studio-behavior-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const files: Record<string, string> = {
  'src/close.ts': `import { defineMutation } from '@astrale-os/sdk/mutation'

interface Close {
  /** the Task to close */
  task: string
  outcome: { kind: 'done' } | { kind: 'dropped' | 'merged' }
}

/** Closes one Task, once. */
export const closeTask = defineMutation()('tasks.task.close', {
  build: (input: Close, m) => {
    if (input.outcome.kind === 'done') {
      m.expect.node({ node: input.task, props: { equals: { open: true } } }, { name: CLOSED })
    }
  },
})
`,
  'src/github.ts': `import { defineProvider } from '@astrale-os/sdk/integration'

/** Where the code is kept. */
export const GitHub = defineProvider(CodeRepository, { id: 'github', name: 'GitHub' })

/** Where the code is kept, self-hosted. */
export const GitLab = defineProvider(CodeRepository, { id: 'gitlab', name: 'GitLab' })
`,
}
for (const [path, text] of Object.entries(files)) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

const ir = {
  domain: ORIGIN,
  classes: {
    Task: { methods: { close: { static: false }, open: { static: true } } },
  },
} as unknown as SchemaIR

const at = (line: number) => ({ file: 'src/close.ts', line })

const behaviorData: Behavior = {
  callables: {
    [`${ORIGIN}:class.Task.method.close`]: {
      kind: 'action',
      implemented: true,
      declaration: { file: 'src/task.ts', line: 4 },
      handler: { file: 'src/task.ts', line: 9 },
      mutations: ['tasks.task.close'],
      calls: [`${ORIGIN}:function.notify`, `mail.example:class.Mail.method.send`],
      kernel: ['query'],
      gaps: [{ subject: 'integrations', reason: 'escaped', file: 'src/task.ts', line: 11 }],
    },
    [`${ORIGIN}:class.Task.method.open`]: {
      kind: 'workflow',
      implemented: false,
      declaration: { file: 'src/task.ts', line: 20 },
    },
    // another Domain's: no handler link of this one
    'mail.example:class.Mail.method.send': {
      kind: 'action',
      implemented: true,
      declaration: { file: 'src/mail.ts', line: 1 },
    },
  },
  queries: {},
  mutations: {
    'tasks.task.close': {
      ...at(10),
      effects: [
        { kind: 'expect', class: `${ORIGIN}:class.Task`, verb: 'expect.node', ...at(13) },
        { kind: 'expect', class: 'kernel.astrale.ai:class.Identity', verb: 'link', ...at(13) },
      ],
      preconditions: [
        {
          kind: 'node',
          classes: [`${ORIGIN}:class.Task`],
          terms: ['node', 'equals'],
          ...at(13),
          under: [{ kind: 'when', line: 12 }],
          gaps: [{ reason: 'name-unknown', ...at(13) }],
        },
      ],
      input: {
        form: 'fields',
        shape: 'Close',
        read: ['task', 'outcome'],
        uses: {
          task: [{ kind: 'node', class: `${ORIGIN}:class.Task`, verb: 'expect.node', ...at(13) }],
        },
      },
    },
  },
  integrations: {},
  inputs: {
    Close: {
      fields: [
        { name: 'task', optional: false, kind: 'node', ...at(5) },
        { name: 'outcome', optional: false, kind: 'unknown', ...at(6) },
      ],
    },
  },
}

test('the behavior data read on Studio’s terms: its own Classes by name, another Domain’s by Key', () => {
  const overlay = behaviorOverlay(behaviorData, { origin: ORIGIN, ir })
  expect(overlay.handlerLinks).toEqual([
    {
      owner: 'Task',
      ownerKind: 'class',
      method: 'close',
      static: false,
      kind: 'action',
      wiringFile: 'src/task.ts',
      wiringLine: 4,
      handlerFile: 'src/task.ts',
      handlerLine: 9,
      implemented: true,
      kernelCalls: ['query'],
      definitions: ['tasks.task.close'],
      calls: ['mail.example:class.Mail.send', 'notify'],
      integrationGaps: [
        {
          file: 'src/task.ts',
          line: 11,
          reason: 'hands its Integrations on where the reading cannot follow',
        },
      ],
    },
    {
      owner: 'Task',
      ownerKind: 'class',
      method: 'open',
      static: true,
      kind: 'workflow',
      wiringFile: 'src/task.ts',
      wiringLine: 20,
      unlinked: true,
      implemented: false,
    },
  ])
  const [close] = overlay.definitions
  expect(close).toMatchObject({ kind: 'mutation', id: 'tasks.task.close', file: 'src/close.ts' })
  expect(close?.classes).toEqual(['Task', 'kernel.astrale.ai:class.Identity'])
  // without the sources, nothing is quoted
  expect(close).not.toHaveProperty('name')
  expect(close?.preconditions?.[0]).toEqual({
    kind: 'node',
    classes: ['Task'],
    terms: [{ term: 'node' }, { term: 'equals' }],
    file: 'src/close.ts',
    line: 13,
    under: [{ kind: 'when', line: 12 }],
    gap: 'names its failure with a value the reading cannot tell',
  })
  expect(close?.input).toEqual({
    form: 'fields',
    fields: [
      {
        name: 'task',
        optional: false,
        kind: 'node',
        ...at(5),
        read: true,
        uses: [{ kind: 'node', class: 'Task', verb: 'expect.node', ...at(13) }],
      },
      { name: 'outcome', optional: false, kind: 'unknown', ...at(6), read: true, uses: [] },
    ],
  })
})

test('a field build does not list is unread, unless the input escapes the reading', () => {
  const reading = (input: { read?: string[]; escapes?: true }) =>
    behaviorOverlay(
      {
        ...behaviorData,
        mutations: {
          'tasks.task.close': { ...at(10), input: { form: 'fields', shape: 'Close', ...input } },
        },
      },
      { origin: ORIGIN, ir },
    ).definitions[0]?.input?.fields.map((field) => field.read)
  expect(reading({ read: ['task'] })).toEqual([true, false])
  expect(reading({ read: ['task'], escapes: true })).toEqual([true, undefined])
  expect(reading({})).toEqual([false, false])
})

test('a code a later format adds is left out, a field of an unknown kind reads as unknown, a gap still as a place lost', () => {
  const later = 'later' as const
  const overlay = behaviorOverlay(
    {
      callables: {
        [`${ORIGIN}:function.notify`]: {
          kind: later,
          implemented: true,
          declaration: at(1),
        },
      },
      queries: {},
      mutations: {
        'tasks.task.close': {
          ...at(10),
          gaps: [
            { reason: 'stored', subject: later, ...at(15) },
            { reason: later, ...at(16) },
          ],
          effects: [
            { kind: later, class: `${ORIGIN}:class.Task`, verb: 'later', ...at(11) },
            { kind: 'read', class: `${ORIGIN}:class.Task`, verb: 'where', role: later, ...at(12) },
          ],
          preconditions: [
            { kind: later, classes: [], terms: [], ...at(13) },
            {
              kind: 'node',
              classes: [`${ORIGIN}:class.Task`],
              terms: ['node', later],
              under: [{ kind: later, line: 12 }],
              ...at(13),
            },
          ],
          input: {
            form: 'fields',
            shape: 'Later',
            uses: { task: [{ kind: later, class: `${ORIGIN}:class.Task`, verb: 'is', ...at(14) }] },
          },
        },
        'tasks.task.later': { ...at(20), input: { form: later } },
      },
      integrations: {
        mail: { operations: { send: { replay: ['safe', later], line: 3 } } },
      },
      inputs: { Later: { fields: [{ name: 'task', optional: true, kind: later, ...at(5) }] } },
    },
    { origin: ORIGIN, ir },
  )
  expect(overlay.handlerLinks).toEqual([])
  const [close, other] = overlay.definitions
  expect(close?.gaps).toEqual([
    { ...at(15), reason: 'stores a value where the reading cannot follow' },
    { ...at(16), reason: 'does something the reading cannot follow' },
  ])
  expect(close?.effects).toEqual([{ kind: 'read', class: 'Task', verb: 'where', ...at(12) }])
  expect(close?.preconditions).toEqual([
    { kind: 'node', classes: ['Task'], terms: [{ term: 'node' }], ...at(13) },
  ])
  expect(close?.input?.fields).toEqual([
    { name: 'task', optional: true, kind: 'unknown', ...at(5), read: false, uses: [] },
  ])
  expect(other).not.toHaveProperty('input')
  expect(overlay.integrations).toEqual([
    { key: 'mail', operations: [{ name: 'send', replay: ['safe'], line: 3 }] },
  ])
})

const GITHUB = { id: 'github', name: 'GitHub', declaration: { file: 'src/github.ts', line: 4 } }
const GITLAB = { id: 'gitlab', name: 'GitLab', declaration: { file: 'src/github.ts', line: 7 } }

test('each Integration lists every Provider its runtime may bind, each with what it is', () => {
  const overlay = behaviorOverlay(
    {
      ...behaviorData,
      integrations: {
        // one named, and one picked among two when it deploys
        repository: { id: 'code-repository', providers: [GITHUB] },
        mirror: { providers: [GITHUB, { ...GITLAB, icon: POST_MARK }] },
        // none declared
        ledger: {},
      },
    },
    { origin: ORIGIN, ir, quotes: sourceQuotes(root) },
  )
  const github = {
    id: 'github',
    name: 'GitHub',
    file: 'src/github.ts',
    line: 4,
    // the doc above its declaration says what it is
    doc: 'Where the code is kept.',
    // and its code calls nothing
    calls: [],
  }
  const gitlab = {
    id: 'gitlab',
    name: 'GitLab',
    icon: POST_MARK,
    file: 'src/github.ts',
    line: 7,
    doc: 'Where the code is kept, self-hosted.',
    calls: [],
  }
  expect(overlay.integrations).toEqual([
    { key: 'ledger' },
    { key: 'mirror', providers: [github, gitlab] },
    { key: 'repository', id: 'code-repository', providers: [github] },
  ])
})

test('an Integration whose Providers the reading cannot bound says so, never a part of them', () => {
  const overlay = (gaps: Behavior['gaps'], omitted?: Behavior['omitted']) =>
    behaviorOverlay(
      {
        ...behaviorData,
        integrations: { repository: { providers: [GITHUB] }, mail: {} },
        ...(gaps ? { gaps } : {}),
        ...(omitted ? { omitted } : {}),
      },
      { origin: ORIGIN, ir },
    ).integrations.map(({ key, providers, providersUnbounded }) => [
      key,
      providers?.map(({ id }) => id),
      providersUnbounded,
    ])
  // a Runtime with a `providers` map names every Integration in it: the one it lists none for is
  // the one the reading could not bound
  expect(overlay([{ reason: 'provider-unresolved', file: 'src/runtime.ts', line: 12 }])).toEqual([
    ['mail', undefined, true],
    ['repository', ['github'], undefined],
  ])
  // without the gap, its runtime declares none
  expect(overlay([{ reason: 'integration-unresolved', file: 'src/runtime.ts', line: 3 }])).toEqual([
    ['mail', undefined, undefined],
    ['repository', ['github'], undefined],
  ])
  // gaps left out may hold one: not known either
  expect(overlay(undefined, ['gaps'])[0]).toEqual(['mail', undefined, true])
})

type Payload = Parameters<typeof extensionSet>[1][number]['payload']

test('in Live, each Provider is the one its deployment serves, as the SDK reads it, the bound one active', () => {
  const set = (version: string, integrations: Record<string, unknown>, extensions = []) =>
    extensionSet({ origin: ORIGIN, revision: `sha256:${'a'.repeat(64)}` } as ExtensionSubject, [
      {
        key: BEHAVIOR_KEY,
        version,
        payload: { ...behaviorData, integrations } as unknown as Payload,
      },
      ...extensions,
    ])
  const read = (served: ReturnType<typeof set>) =>
    servedOverlay(
      {
        ...(servedBehavior(served) ?? { behaviorData: null }),
        active: activeProviders(served),
        retry: false,
      },
      { origin: ORIGIN, ir },
    ).integrations.map(({ providers }) => providers)
  const post = { id: 'post', name: 'Post', declaration: at(2) }
  const crow = { id: 'crow', name: 'Crow', declaration: at(6) }
  const link = ({ declaration, ...provider }: typeof post & { icon?: string }) => ({
    ...provider,
    ...declaration,
  })
  // data before 1.4.0 names one Provider, read as the one it may bind; with its icon from 1.3.0
  expect(read(set('1.3.0', { mail: { provider: { ...post, icon: POST_MARK } } }))).toEqual([
    [link({ ...post, icon: POST_MARK })],
  ])
  expect(read(set('1.2.0', { mail: { provider: post } }))).toEqual([[link(post)]])
  // one it names in part is none
  expect(read(set('1.3.0', { mail: { provider: { id: 'post' } } }))).toEqual([undefined])
  // several, the one the deployed runtime binds active: its environment data names it
  const environment = {
    key: ENVIRONMENT_KEY,
    version: '1.0.0',
    payload: {
      names: {
        CROW_TOKEN: {
          kind: 'secret',
          required: true,
          user: {
            kind: 'provider',
            integration: { key: 'mail', id: 'demo.mail' },
            provider: { id: 'crow', name: 'Crow' },
          },
        },
      },
    } as unknown as Payload,
  }
  const several = { mail: { providers: [crow, post] } }
  expect(read(set('1.4.0', several))).toEqual([[link(crow), link(post)]])
  expect(read(set('1.4.0', several, [environment] as never))).toEqual([
    [{ ...link(crow), active: true }, link(post)],
  ])
})

test('what a Provider and a View call, keyed as a handler’s calls are, from behavior data 1.5.0', () => {
  const span = (file: string, line: number) => ({
    file,
    line,
    column: 5,
    endLine: line,
    endColumn: 30,
  })
  const SEND = 'mail.example:class.Mail.method.send'
  const SENT = 'mail.example:class.Mail.send'
  const data: Behavior = {
    ...behaviorData,
    integrations: {
      repository: {
        providers: [
          {
            ...GITHUB,
            calls: [`${ORIGIN}:function.notify`, SEND],
            sites: [{ kind: 'call', name: SEND, as: 'caller', ...span('src/github.ts', 12) }],
            gaps: [{ reason: 'provider-unread', file: 'src/github.ts', line: 14 }],
          },
          // one whose code calls nothing
          GITLAB,
        ],
      },
    },
    views: {
      [`${ORIGIN}:view.board`]: {
        queries: ['tasks.task.open'],
        mutations: ['tasks.task.close'],
        calls: [SEND],
        sites: [
          { kind: 'mutation', name: 'tasks.task.close', ...span('frontend/main.tsx', 7) },
          { kind: 'call', name: SEND, ...span('frontend/main.tsx', 8) },
        ],
        gaps: [{ reason: 'view-unread', file: 'frontend/main.tsx', line: 2 }],
      },
      // another Domain's View is that Domain's to show
      'mail.example:view.inbox': { calls: [SEND] },
    },
  }
  const overlay = behaviorOverlay(data, { origin: ORIGIN, ir })
  const [github, gitlab] = overlay.integrations[0]?.providers ?? []
  expect(github).toMatchObject({
    calls: [SENT, 'notify'],
    sites: [{ kind: 'call', name: SENT, as: 'caller', ...span('src/github.ts', 12) }],
    gaps: [
      {
        file: 'src/github.ts',
        line: 14,
        reason: 'calls something the reading cannot tell, or has code it cannot read',
      },
    ],
  })
  // none is said as none: what it calls is known
  expect(gitlab?.calls).toEqual([])
  expect(gitlab).not.toHaveProperty('sites')
  expect(overlay.views).toEqual([
    {
      slug: 'board',
      queries: ['tasks.task.open'],
      mutations: ['tasks.task.close'],
      calls: [SENT],
      sites: [
        { kind: 'mutation', name: 'tasks.task.close', ...span('frontend/main.tsx', 7) },
        { kind: 'call', name: SENT, ...span('frontend/main.tsx', 8) },
      ],
      gaps: [
        {
          file: 'frontend/main.tsx',
          line: 2,
          reason: 'calls something the reading cannot tell, or loads code it cannot read',
        },
      ],
    },
  ])
  // a deployment's data older than 1.5.0 does not read them: not known, never none
  for (const version of ['1.4.0', '1.0.0'])
    for (const provider of behaviorOverlay(behaviorData, {
      origin: ORIGIN,
      ir,
      version,
    }).integrations.flatMap((each) => each.providers ?? []))
      expect(provider).not.toHaveProperty('calls')
  const deployed = (version: string) =>
    behaviorOverlay(
      { ...behaviorData, integrations: { repository: { providers: [GITLAB] } } },
      { origin: ORIGIN, ir, version },
    ).integrations[0]?.providers?.[0]?.calls
  expect(deployed('1.4.0')).toBeUndefined()
  expect(deployed('1.5.0')).toEqual([])
  expect(deployed('2.0.0')).toEqual([])
  // data with no View read has none
  expect(behaviorOverlay(behaviorData, { origin: ORIGIN, ir })).not.toHaveProperty('views')
})

test('the frontend handed to the SDK is the one Vite frontend, each View routed to its document', () => {
  const root = {
    format: 'astrale.dsl',
    version: 'v1',
    origin: ORIGIN,
    views: { board: {}, archive: {} },
  }
  const declared = (
    source: FrontendDeclaration['source'],
    routes: Record<string, { document?: string | null }> = {},
  ): FrontendDeclaration => ({
    file: '/project/domain.ts',
    line: 3,
    source,
    routes: new Map(Object.entries(routes)),
  })
  // each View at the document its route names, `index.html` where it names none
  expect(
    frontendInput(root, [
      declared(
        { kind: 'vite', config: 'web/vite.config.ts' },
        { board: { document: 'board.html' } },
      ),
    ]),
  ).toEqual({
    source: { kind: 'vite', config: 'web/vite.config.ts' },
    routes: [
      { view: `${ORIGIN}:view.archive`, document: 'index.html' },
      { view: `${ORIGIN}:view.board`, document: 'board.html' },
    ],
  })
  expect(frontendInput(root, [declared({ kind: 'vite' })])?.source).toEqual({ kind: 'vite' })
  // none where the code leaves it untold, it is another's or there are several: Studio's own
  // reading of the Views stands
  for (const frontends of [
    [],
    [declared({ kind: 'vite', config: null })],
    [declared({ kind: 'vite' }, { board: { document: null } })],
    [declared({ kind: 'external', origin: 'https://app.example' })],
    [declared({ kind: 'vite' }), declared({ kind: 'vite' })],
  ])
    expect(frontendInput(root, frontends)).toBeUndefined()
  expect(frontendInput({ origin: ORIGIN }, [declared({ kind: 'vite' })])).toBeUndefined()
})

test('the calls a handler makes, where its code makes them, and the errors it declares', () => {
  const span = (line: number, column: number, endColumn: number) => ({
    file: 'src/task.ts',
    line,
    column,
    endLine: line,
    endColumn,
  })
  const close = `${ORIGIN}:class.Task.method.close`
  const placed: Behavior = {
    ...behaviorData,
    callables: {
      ...behaviorData.callables,
      [close]: {
        ...behaviorData.callables[close]!,
        sites: [
          {
            kind: 'mutation',
            name: 'tasks.task.close',
            as: 'caller',
            authority: span(10, 40, 52),
            ...span(10, 5, 55),
          },
          { kind: 'kernel', name: 'query', as: 'executor', ...span(11, 5, 30) },
          // an authority or a kind a later format adds: not known, or left out
          { kind: 'mutation', name: 'tasks.task.close', as: 'later', ...span(12, 5, 55) },
          { kind: 'later', name: 'x', ...span(13, 5, 9) },
          { kind: 'error', name: 'CLOSED', ...span(14, 11, 30) },
        ],
        errors: {
          CLOSED: { message: 'This Task is closed', declaration: at(3) },
          LOST: {},
        },
      },
    },
  }
  const links = behaviorOverlay(placed, { origin: ORIGIN, ir }).handlerLinks
  const [closing, opening] = links
  expect(closing?.sites).toEqual([
    {
      kind: 'mutation',
      name: 'tasks.task.close',
      as: 'caller',
      authority: span(10, 40, 52),
      ...span(10, 5, 55),
    },
    { kind: 'kernel', name: 'query', as: 'executor', ...span(11, 5, 30) },
    { kind: 'mutation', name: 'tasks.task.close', as: 'unknown', ...span(12, 5, 55) },
    { kind: 'error', name: 'CLOSED', ...span(14, 11, 30) },
  ])
  expect(closing?.errors).toEqual({
    CLOSED: { message: 'This Task is closed', ...at(3) },
    LOST: {},
  })
  // the behavior data places calls: a handler none of whose calls it places makes none it can place
  expect(opening?.sites).toEqual([])
  // behavior data older than placing, or bounded without it, says nothing of it
  for (const older of [behaviorData, { ...placed, omitted: ['sites'] }])
    for (const link of behaviorOverlay(older, { origin: ORIGIN, ir }).handlerLinks)
      expect(link).not.toHaveProperty('sites')
})

test('with the sources, each place reads as it is written', () => {
  const overlay = behaviorOverlay(behaviorData, { origin: ORIGIN, ir, quotes: sourceQuotes(root) })
  const [close] = overlay.definitions
  expect(close).toMatchObject({ name: 'closeTask', doc: 'Closes one Task, once.' })
  expect(close?.preconditions?.[0]).toMatchObject({
    terms: [
      { term: 'node', text: 'input.task' },
      { term: 'equals', text: '{ open: true }' },
    ],
    under: [{ kind: 'when', source: "input.outcome.kind === 'done'", line: 12 }],
    gap: 'names its failure with a value the reading cannot tell: `CLOSED`',
  })
  expect(close?.input?.fields.map(({ name, type, doc }) => ({ name, type, doc }))).toEqual([
    { name: 'task', type: 'string', doc: 'the Task to close' },
    { name: 'outcome', type: "{ kind: 'done' } | { kind: 'dropped' | 'merged' }", doc: undefined },
  ])
})

test('a union of object types quotes every type a field is declared with', () => {
  const quotes = sourceQuotes(root)
  expect(quotes.field(at(6), 'kind')).toEqual({ type: "'done' | 'dropped' | 'merged'" })
  // a place that holds no such field quotes nothing
  expect(quotes.field(at(5), 'kind')).toEqual({})
  expect(quotes.declaration({ file: 'src/absent.ts', line: 1 })).toEqual({})
})

test('the modules that declare a Query or a Mutation, tests, declarations and builds aside', () => {
  const project = mkdtempSync(join(tmpdir(), 'studio-behavior-modules-'))
  try {
    const declared = "export const q = defineQuery()('q', {})\n"
    for (const [path, text] of Object.entries({
      'runtime.ts': 'export default defineRuntime()({})\n',
      'queries/a.ts': declared,
      'views/page.tsx': "const m = defineMutation()('m', {})\n",
      'queries/a.test.ts': declared,
      'types/a.d.ts': declared,
      'dist/a.js': declared,
      'node_modules/x/a.ts': declared,
      '__tests__/a.ts': declared,
      'schema/index.ts': 'export const schema = {}\n',
    })) {
      mkdirSync(dirname(join(project, path)), { recursive: true })
      writeFileSync(join(project, path), text)
    }
    expect(definitionModules(project)).toEqual(['queries/a.ts', 'views/page.tsx'])
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('the definitions the runtime does not import are read from their own modules', () => {
  const query = (file: string) => ({ file, line: 1 })
  const runtime: Behavior = {
    ...behaviorData,
    queries: { 'tasks.task.open': query('queries/open.ts') },
    inputs: { a: { fields: [] } },
  }
  const roots: string[] = []
  const read = (module: string): Behavior => {
    roots.push(module)
    return {
      callables: {},
      queries:
        module === 'views/page.ts'
          ? { 'tasks.view.page': query('views/page.ts'), 'tasks.view.list': query('views/list.ts') }
          : { 'tasks.task.open': query(module) },
      mutations: {},
      integrations: {},
      inputs: { a: { fields: [{ name: 'other', optional: true, kind: 'value', ...at(1) }] } },
      gaps: [{ reason: 'runtime-not-found', file: module, line: 1 }],
    }
  }
  const merged = withAuthoredDefinitions(
    runtime,
    ['queries/open.ts', 'views/list.ts', 'views/page.ts', 'views/stale.ts'],
    read,
  )
  // a module the runtime reads, or one an earlier reading reached, is not read again
  expect(roots).toEqual(['views/list.ts', 'views/page.ts', 'views/stale.ts'])
  expect(Object.keys(merged.queries).sort()).toEqual([
    'tasks.task.open',
    'tasks.view.list',
    'tasks.view.page',
  ])
  // the runtime's reading wins; another reading adds definitions and inputs, never its gaps
  expect(merged.queries['tasks.task.open']).toEqual(query('queries/open.ts'))
  expect(merged.inputs).toEqual({ a: { fields: [] } })
  expect(merged.callables).toBe(behaviorData.callables)
  expect(merged).not.toHaveProperty('gaps')
})
