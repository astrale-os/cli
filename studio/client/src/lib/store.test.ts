import { publishedDomainId } from '@shared/contracts/versions'
import { expect, test } from 'bun:test'

import { agentDraftOf, shownDomainId, uiProjectSnapshot, useUI } from './store'

test('clearing the selection closes the detail it opened, and leaves an overlay panel alone', () => {
  useUI.getState().selectClass('class.Monitor', 'ops')
  useUI.getState().clearSelection()
  expect(useUI.getState().selectedClass).toBeUndefined()

  useUI.getState().setPanelOverlay('domains')
  useUI.getState().clearSelection()
  expect(useUI.getState().panelOverlay).toEqual({ kind: 'domains' })
})

test('a lens is the Schema’s: the Data level leaves it alone, and asking one opens the Schema', () => {
  useUI.setState({ level: 'domain', lens: 'views', dataTab: 'query' })
  useUI.getState().openDataLevel('datasets/demo.dataset.ts')
  expect(useUI.getState()).toMatchObject({ level: 'data', lens: 'views', dataTab: 'query' })
  useUI.getState().chooseDataset()
  expect(useUI.getState()).toMatchObject({ level: 'data', lens: 'views', dataTab: 'query' })

  useUI.getState().openDataLevel('datasets/demo.dataset.ts')
  useUI.getState().setLens('rules')
  expect(useUI.getState()).toMatchObject({
    level: 'domain',
    lens: 'rules',
    dataset: 'datasets/demo.dataset.ts',
  })
})

test('a tab of the Data level is asked in place, and kept in this browser', () => {
  const stored = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    },
  })
  try {
    useUI.getState().openDataLevel('datasets/demo.dataset.ts')
    useUI.getState().setDataTab('access')
    expect(useUI.getState()).toMatchObject({ level: 'data', dataTab: 'access' })
    expect(stored.get('studio.dataTab')).toBe('access')
    useUI.getState().setDataTab('scenarios')
    expect(stored.get('studio.dataTab')).toBe('scenarios')
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage')
    useUI.getState().openSchema()
  }
})

test('revealing a relationship asks the canvas for the LINE, a Class or Function for itself', () => {
  for (const ref of ['edge.SubscribedTo', 'edge.SubscribedTo.endpoint.customer']) {
    useUI.getState().revealAnchor(ref, 'crm')
    expect(useUI.getState()).toMatchObject({
      selectedClass: 'class.SubscribedTo',
      revealTarget: 'edge.SubscribedTo',
      revealedRef: ref,
    })
  }
  useUI.getState().revealAnchor('class.Company', 'crm')
  expect(useUI.getState()).toMatchObject({ revealTarget: 'class.Company' })
  useUI.getState().revealAnchor('function.notify', 'crm')
  expect(useUI.getState()).toMatchObject({ revealTarget: 'function.notify' })
  // a module selects, but the canvas has no one card to bring into view for it
  useUI.getState().revealAnchor('module.billing', 'crm')
  expect(useUI.getState()).toMatchObject({ selectedClass: 'module.billing', revealTarget: null })
})

test('what was typed before the chat list landed goes to the first chat, once', () => {
  useUI.setState({ agentDrafts: {} })
  const drafts = () => useUI.getState().agentDrafts
  useUI.getState().setAgentDraft(undefined, 'add a Payment class')
  useUI.getState().setAgentDraft('chat-b', 'the real message')

  // never written over a chat already being written to
  useUI.getState().adoptAgentDraft('chat-b')
  expect(agentDraftOf(drafts(), 'chat-b')).toBe('the real message')
  // handed over, not copied: the next chat does not inherit it too
  useUI.getState().adoptAgentDraft('chat-a')
  expect(agentDraftOf(drafts(), 'chat-a')).toBe('add a Payment class')
  expect(agentDraftOf(drafts(), undefined)).toBe('')
  useUI.getState().adoptAgentDraft('chat-c')
  expect(agentDraftOf(drafts(), 'chat-c')).toBe('')
})

test('a dataset belongs to its Domain', () => {
  useUI.getState().setReaderDomain('issues')
  useUI.getState().openDataLevel('./tests/datasets/triage.ts')
  expect(useUI.getState()).toMatchObject({
    level: 'data',
    dataset: './tests/datasets/triage.ts',
  })

  // the same Domain keeps it; another one starts on its own Datasets page
  useUI.getState().setReaderDomain('issues')
  expect(useUI.getState().dataset).toBe('./tests/datasets/triage.ts')
  useUI.getState().setReaderDomain('admin')
  expect(useUI.getState()).toMatchObject({ level: 'data', dataset: null })
  useUI.getState().openSchema()
})

test('the Data level reads a dataset through its tabs; the Schema is one step back', () => {
  const ui = () => useUI.getState()
  ui().setReaderDomain('services')
  ui().setLens('behavior')
  ui().setDataTab('scenarios')
  ui().selectClass('class.Service', 'services')
  ui().openDataLevel('./tests/datasets/identity-owners.ts')
  expect(ui()).toMatchObject({
    level: 'data',
    dataset: './tests/datasets/identity-owners.ts',
    dataTab: 'scenarios',
  })

  // the tab switches in place, and the selection stays
  ui().setDataTab('access')
  ui().setDataTab('query')
  expect(ui()).toMatchObject({ level: 'data', dataTab: 'query', selectedClass: 'class.Service' })

  // back to the Schema: the lens, the selection and the dataset are kept
  ui().openSchema()
  expect(ui()).toMatchObject({
    level: 'domain',
    lens: 'behavior',
    dataset: './tests/datasets/identity-owners.ts',
    selectedClass: 'class.Service',
  })
  ui().selectClass(undefined)
})

test('the Project level names no Domain, and every way into a level reads one again', () => {
  const ui = () => useUI.getState()
  ui().setReaderDomain('issues')
  ui().setLens('behavior')
  const entries: [string, () => void][] = [
    ['openSchema', () => ui().openSchema()],
    ['openDomain', () => ui().openDomain('issues')],
    ['revealAnchor', () => ui().revealAnchor('class.Issue', 'issues')],
    ['setLens', () => ui().setLens('structure')],
  ]
  for (const [name, enter] of entries) {
    ui().openProject()
    expect(ui().level).toBe('project')
    // the Domain read before stays: opening it again lands where it was left
    expect(ui().readerDomainId).toBe('issues')
    enter()
    expect([name, ui().level]).toEqual([name, 'domain'])
  }

  // the level is not persisted: opening the Studio lands on a Domain
  ui().openProject()
  expect(Object.keys(uiProjectSnapshot())).not.toContain('level')
  ui().openSchema()
})

test('opening a Domain from the Project level keeps its selection, and drops another one', () => {
  const ui = () => useUI.getState()
  ui().setReaderDomain('issues')
  ui().selectClass('class.Issue', 'issues')
  ui().openDataLevel('./tests/datasets/triage.ts')
  ui().openProject()
  ui().openDomain('issues')
  expect(ui()).toMatchObject({
    level: 'domain',
    readerDomainId: 'issues',
    selectedClass: 'class.Issue',
    selectionDomainId: 'issues',
    // the dataset is the Domain's too: it is kept with the selection
    dataset: './tests/datasets/triage.ts',
  })

  ui().openProject()
  ui().openDomain('admin')
  expect(ui()).toMatchObject({
    readerDomainId: 'admin',
    selectedClass: undefined,
    selectionDomainId: undefined,
    dataset: null,
  })
})

test("the Domain shown is one there is to read: the Project's, or a Publication", () => {
  const domains = [{ id: 'issues' }, { id: 'admin' }]
  const publication = publishedDomainId('issues.astrale.ai', '0.9.0')
  expect(shownDomainId({ readerDomainId: 'admin', selectionDomainId: 'issues' }, domains)).toBe(
    'admin',
  )
  expect(shownDomainId({ readerDomainId: publication }, domains)).toBe(publication)
  // a Domain the Project no longer holds falls to the selection's, then to the first
  expect(shownDomainId({ readerDomainId: 'gone', selectionDomainId: 'admin' }, domains)).toBe(
    'admin',
  )
  expect(shownDomainId({ readerDomainId: 'gone' }, domains)).toBe('issues')
  expect(shownDomainId({ readerDomainId: '@registry:issues.astrale.ai@latest' }, domains)).toBe(
    'issues',
  )
  expect(shownDomainId({}, [])).toBeUndefined()
})

test('a Publication read leaves the last workspace Domain as the one a bare `/` opens', () => {
  useUI.getState().openDomain('issues')
  expect(uiProjectSnapshot().readerDomainId).toBe('issues')
  useUI.getState().openDomain(publishedDomainId('issues.astrale.ai', '0.9.0'))
  expect('readerDomainId' in uiProjectSnapshot()).toBe(false)
  useUI.setState({ readerDomainId: undefined })
  // no Domain read at all forgets the last one
  expect(uiProjectSnapshot().readerDomainId).toBeNull()
  useUI.getState().openDomain('issues')
})
