import type { InstanceInfo } from '@shared/contracts/project'
import type { DomainAnatomy, ViewInfo, ViewReachRead } from '@shared/contracts/schema'

import { publishedDomainId } from '@shared/contracts/versions'
import { describe, expect, test } from 'bun:test'

import { anatomy, bundle } from '../schema/__tests__/fixture'
import { addressHost, openBlocker, viewsOf, viewsReaching } from './views'

const DOMAIN = 'local.example.dev'

const read = (facts: Partial<ViewReachRead> = {}): ViewReachRead => ({
  status: 'read',
  scope: 'view',
  sharedWith: [],
  entries: ['frontend/main.tsx'],
  files: 3,
  calls: [],
  definitions: [],
  reads: [],
  ownDefinitions: [],
  gaps: [],
  pages: { router: 'none', gaps: [], pages: [] },
  ...facts,
})

/** A Domain declaring `views`, read with its sources' `served` Views and client `routes`. */
function domain(
  views: Record<string, string | undefined>,
  served: ViewInfo[],
  extra: { entrypoint?: string; routes?: string[]; spans?: Record<string, string> } = {},
) {
  const value = bundle(
    {},
    {
      ...(extra.entrypoint === undefined
        ? {}
        : { schemaRoot: { entrypoint: { origin: DOMAIN, kind: 'view', name: extra.entrypoint } } }),
    },
  )
  value.ir!.views = Object.fromEntries(
    Object.entries(views).map(([slug, description]) => [
      slug,
      { name: slug, ...(description === undefined ? {} : { description }) },
    ]),
  )
  for (const [slug, file] of Object.entries(extra.spans ?? {}))
    value.overlay.sourceSpans[`view.${slug}`] = { file, startLine: 4, endLine: 9 }
  // the server states what each View's code reaches; here, nothing, unless a test says
  const sources: DomainAnatomy = anatomy(
    served.map((view) => ('reach' in view ? view : { ...view, reach: read() })),
  )
  sources.routes = Object.fromEntries((extra.routes ?? []).map((route) => [route, route]))
  return { bundle: value, anatomy: sources }
}

describe('the Views a Domain declares', () => {
  test('the entrypoint leads; the others keep the Schema’s order', () => {
    const value = domain(
      { alpha: undefined, board: undefined, inbox: undefined },
      [
        { slug: 'alpha', kind: 'inline-html' },
        { slug: 'board', kind: 'spa', mount: '/board' },
        { slug: 'inbox', kind: 'spa', mount: '/inbox' },
      ],
      { entrypoint: 'inbox', routes: ['/board', '/inbox'] },
    )
    const views = viewsOf(value.bundle, value.anatomy)
    expect(views.map((view) => [view.id, view.entrypoint])).toEqual([
      ['view.inbox', true],
      ['view.alpha', false],
      ['view.board', false],
    ])
  })

  test('another Domain’s entrypoint marks none of this Domain’s Views', () => {
    const value = domain({ inbox: undefined }, [{ slug: 'inbox', kind: 'spa', mount: '/inbox' }], {
      routes: ['/inbox'],
    })
    value.bundle.schemaRoot = {
      entrypoint: { origin: 'other.example.dev', kind: 'view', name: 'inbox' },
    }
    expect(viewsOf(value.bundle, value.anatomy)[0]!.entrypoint).toBe(false)
  })

  test('where the Schema declares a View is read from its span', () => {
    const value = domain({ board: undefined }, [{ slug: 'board', kind: 'spa', mount: '/board' }], {
      routes: ['/board'],
      spans: { board: 'schema/views.ts' },
    })
    expect(viewsOf(value.bundle, value.anatomy)[0]!.declared).toEqual({
      file: 'schema/views.ts',
      line: 4,
    })
  })

  test('a Publication’s Views are declared only: no code comes with it', () => {
    const value = domain({ board: 'The team board.' }, [])
    value.bundle.domainId = publishedDomainId(DOMAIN, '1.2.0')
    const [view] = viewsOf(value.bundle, value.anatomy)
    expect(view).toMatchObject({ slug: 'board', noCode: 'published', reach: { status: 'none' } })
  })

  test('a Live Domain’s Views are what the instance gives: its Schema alone, yet', () => {
    const value = domain({ board: 'The team board.' }, [])
    value.bundle.installed = { instance: 'demo', origin: DOMAIN, extension: 'none' }
    const [view] = viewsOf(value.bundle, value.anatomy)
    expect(view).toMatchObject({ slug: 'board', noCode: 'instance', reach: { status: 'none' } })
    expect(openBlocker(view!, [], null)).toBe('Choose an instance you own to open it.')
  })
})

describe('opening a View', () => {
  const instance = (input: Partial<InstanceInfo>): InstanceInfo => ({
    name: 'dev',
    url: 'https://dev.example.dev',
    active: true,
    kind: 'managed',
    owned: true,
    ...input,
  })

  test('opens on an active instance its user owns', () => {
    expect(openBlocker({}, [instance({})], null)).toBeUndefined()
  })

  test('says, in one sentence, why it cannot', () => {
    expect(openBlocker({ noCode: 'published' }, [instance({})], null)).toBe(
      'A Publication’s Views can’t open here.',
    )
    expect(openBlocker({}, undefined, null)).toBe('Loading instances…')
    expect(openBlocker({}, [], null)).toBe('Choose an instance you own to open it.')
    expect(openBlocker({}, [instance({ active: false })], null)).toBe(
      'Choose an instance you own to open it.',
    )
    expect(openBlocker({}, [instance({ owned: false })], 'Not yours.')).toBe('Not yours.')
  })
})

describe('where a View is served', () => {
  test('reads as its host, a long hashed label cut short', () => {
    expect(addressHost('https://payments.example.dev/ui/refunds')).toBe('payments.example.dev')
    expect(addressHost('https://3f9a2c4b8e1d7f60a5b2.workers.example.dev/ui/refunds')).toBe(
      '3f9a2c….workers.example.dev',
    )
    expect(addressHost('localhost:4400/ui')).toBe('localhost:4400/ui')
    expect(addressHost('/ui/refunds')).toBe('/ui/refunds')
  })
})

describe('which Views reach a thing', () => {
  const value = (reaches: Record<string, ViewInfo['reach']>) => {
    const declared = Object.fromEntries(Object.keys(reaches).map((slug) => [slug, undefined]))
    const { bundle: schema, anatomy: sources } = domain(
      declared,
      Object.entries(reaches).map(([slug, reach]) => ({
        slug,
        kind: 'spa' as const,
        mount: `/${slug}`,
        reach,
      })),
      { routes: Object.keys(reaches).map((slug) => `/${slug}`) },
    )
    return viewsOf(schema, sources)
  }

  test('by the calls, reads and definitions read from each View’s code', () => {
    const views = value({
      board: read({ calls: [{ key: 'Task.close', sites: [{ file: 'f.tsx', line: 3 }] }] }),
      inbox: read({
        scope: 'frontend',
        sharedWith: ['board'],
        reads: [{ class: 'Task', definitions: [], sites: [] }],
        definitions: [{ kind: 'query', id: 'openTasks', sites: [] }],
      }),
    })
    const calls = viewsReaching(views, { kind: 'function', key: 'Task.close' }, DOMAIN)
    expect(calls.reaching.map(({ view, how }) => [view.slug, how])).toEqual([['board', 'calls']])
    expect(calls.untold).toEqual([])
    const reads = viewsReaching(views, { kind: 'class', origin: DOMAIN, name: 'Task' }, DOMAIN)
    expect(reads.reaching.map(({ view, how, shared }) => [view.slug, how, shared])).toEqual([
      ['inbox', 'reads', true],
    ])
    const uses = viewsReaching(
      views,
      { kind: 'definition', definition: 'query', id: 'openTasks' },
      DOMAIN,
    )
    expect(uses.reaching.map(({ how }) => how)).toEqual(['uses'])
  })

  test('a View whose code could not be read in full is untold, never said not to reach it', () => {
    const views = value({
      board: undefined,
      inbox: { status: 'unread', reason: 'Its entry module could not be found.' },
      gaps: read({ gaps: [{ file: 'f.tsx', line: 2, reason: 'A computed call.' }] }),
      none: { status: 'none', reason: 'No code serves it.' },
    })
    const { reaching, untold } = viewsReaching(views, { kind: 'function', key: 'close' }, DOMAIN)
    expect(reaching).toEqual([])
    expect(untold.map((view) => view.slug)).toEqual(['board', 'inbox', 'gaps'])
  })
})
