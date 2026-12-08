/**
 * The behavior data on Studio's overlay: Keys on Studio's terms, gaps in its words, and, where the
 * sources are at hand, the text they write at the places the behavior data names.
 */
import { BEHAVIOR_KEY, type Behavior } from '@astrale-os/sdk/behavior'
import { extensionSet, type ExtensionSubject } from '@astrale-os/sdk/extension'
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { SchemaIR } from '../../../shared/contracts/schema'

import { behaviorOverlay } from './overlay'
import { sourceQuotes } from './quotes'
import { definitionModules, servedBehavior, servedOverlay, withAuthoredDefinitions } from './read'
import { gapWords } from './words'

const ORIGIN = 'tasks.example'

/** A one-ink mark, and a mark in its own colours: small icons, as a Provider declares one. */
const PLAIN_MARK = '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/></svg>'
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
`,
  // a Provider's icon as the sources write it: inline, a constant, imported, or computed
  'src/providers.ts': `import { defineProvider } from '@astrale-os/sdk/integration'
import { classIcon } from '@astrale-os/sdk/schema'
import { Cloud } from '@astrale-os/sdk/schema/icons'

import { POST_MARK } from './marks'

const plain = '${PLAIN_MARK}'

export const Inline = defineProvider(Mail, { id: 'inline', name: 'Inline', icon: \`${PLAIN_MARK}\` })
export const Local = defineProvider(Mail, { id: 'local', name: 'Local', icon: plain })
export const Imported = defineProvider(Mail, { id: 'imported', name: 'Imported', icon: POST_MARK })
export const Lucide = defineProvider(Mail, { id: 'lucide', name: 'Lucide', icon: classIcon.lucide(Cloud) })
export const Refused = defineProvider(Mail, { id: 'refused', name: 'Refused', icon: '<svg><script>x()</script><path d="M0 0"/></svg>' })
`,
  'src/marks.ts': `export const POST_MARK = '  ${POST_MARK}\n' as const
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

test('a code a later format adds is left out, and a field of an unknown kind reads as unknown', () => {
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

test('each Integration names the Provider its runtime binds, as far as the reading tells it', () => {
  const overlay = behaviorOverlay(
    {
      ...behaviorData,
      integrations: {
        repository: {
          id: 'code-repository',
          provider: {
            id: 'github',
            name: 'GitHub',
            declaration: { file: 'src/github.ts', line: 4 },
          },
        },
        // bound, but to a Provider whose identity the reading cannot resolve
        mail: { provider: {} },
        // none declared, or behavior data from before the pairing
        ledger: {},
      },
    },
    { origin: ORIGIN, ir, quotes: sourceQuotes(root) },
  )
  expect(overlay.integrations.map(({ key, provider }) => [key, provider])).toEqual([
    ['ledger', undefined],
    ['mail', {}],
    // the doc above its declaration says what it is
    [
      'repository',
      {
        id: 'github',
        name: 'GitHub',
        file: 'src/github.ts',
        line: 4,
        doc: 'Where the code is kept.',
      },
    ],
  ])
})

test('in Build, a Provider’s icon is the SVG string its sources write, admitted; never a value only running gives', () => {
  const declared = (id: string, line: number) => ({
    id,
    name: id,
    declaration: { file: 'src/providers.ts', line },
  })
  const overlay = behaviorOverlay(
    {
      ...behaviorData,
      integrations: {
        inline: { provider: declared('inline', 9) },
        local: { provider: declared('local', 10) },
        imported: { provider: declared('imported', 11) },
        lucide: { provider: declared('lucide', 12) },
        refused: { provider: declared('refused', 13) },
        // the reading cannot find its declaration: nothing to read an icon from
        lost: { provider: { id: 'lost', name: 'Lost' } },
      },
    },
    { origin: ORIGIN, ir, quotes: sourceQuotes(root) },
  )
  const icons = Object.fromEntries(
    overlay.integrations.map(({ key, provider }) => [key, provider?.icon]),
  )
  expect(icons).toEqual({
    inline: PLAIN_MARK,
    local: PLAIN_MARK,
    // trimmed, as the SDK admits it
    imported: POST_MARK,
    lucide: undefined,
    refused: undefined,
    lost: undefined,
  })
})

type Payload = Parameters<typeof extensionSet>[1][number]['payload']

test('in Live, a Provider’s icon is the one its deployment serves, as the SDK reads it; none from older data', () => {
  const set = (version: string, icon?: string) =>
    extensionSet({ origin: ORIGIN, revision: `sha256:${'a'.repeat(64)}` } as ExtensionSubject, [
      {
        key: BEHAVIOR_KEY,
        version,
        payload: {
          ...behaviorData,
          integrations: {
            mail: { provider: { id: 'post', name: 'Post', ...(icon ? { icon } : {}) } },
          },
        } as unknown as Payload,
      },
    ])
  const read = (served: ReturnType<typeof set>) =>
    servedOverlay(
      { behaviorData: servedBehavior(served), retry: false },
      { origin: ORIGIN, ir },
    ).integrations.map(({ provider }) => provider)
  expect(read(set('1.3.0', POST_MARK))).toEqual([{ id: 'post', name: 'Post', icon: POST_MARK }])
  expect(read(set('1.3.0'))).toEqual([{ id: 'post', name: 'Post' }])
  // a reader of 1.3.0 still reads 1.2.0: its Providers have no icon
  expect(read(set('1.2.0'))).toEqual([{ id: 'post', name: 'Post' }])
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

test('a gap of a code this Studio does not know still reads as a place the reading lost', () => {
  expect(gapWords({ reason: 'fields-unknown', subject: 'input' })).toBe(
    'spreads the input, whose fields the reading cannot tell',
  )
  expect(gapWords({ reason: 'stored' })).toBe('stores a value where the reading cannot follow')
  expect(gapWords({ reason: 'later-code' })).toBe('does something the reading cannot follow')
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
