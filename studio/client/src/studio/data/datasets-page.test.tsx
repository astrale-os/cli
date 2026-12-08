import type { StudioDataset, StudioDatasetFailure } from '@shared/contracts/schema'

import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { DatasetsView } from './datasets-page'

const ORIGIN = 'desk.example.dev'

/** Two people, the ticket one raised, and the Domain it belongs to: three Nodes, two Classes. */
const desk: StudioDataset = {
  status: 'ready',
  path: './tests/datasets/desk.ts',
  id: 'desk',
  title: 'Help desk',
  description: 'Two people and the ticket one of them raised.',
  origin: ORIGIN,
  revision: 'sha256:0123456789abcdef',
  schemaMatch: true,
  references: {},
  nodes: [
    { path: 'ann', className: 'Person', data: { name: 'Ann' } },
    { path: 'bob', className: 'Person', data: { name: 'Bob' } },
    { path: 'printer', className: 'Ticket', data: { subject: 'Printer jams' } },
  ],
  edges: [{ from: 'ann', to: 'printer', edgeName: 'raised' }],
  variables: { ann: ['ann'] },
}
const stale: StudioDataset = { ...desk, path: './tests/datasets/stale.ts', schemaMatch: false }
const broken: StudioDatasetFailure = {
  status: 'failed',
  path: './tests/datasets/broken.ts',
  error: { kind: 'source', message: 'Dataset edge source nobody is not a Node of this Dataset.' },
}

const page = (props: Partial<Parameters<typeof DatasetsView>[0]>) =>
  renderToStaticMarkup(<DatasetsView origin={ORIGIN} onOpen={() => {}} {...props} />)

/** Each card's markup, by the module it names. */
function cards(html: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const [card, path] of html.matchAll(/<div [^>]*data-dataset-card="([^"]+)".*?<\/li>/g))
    found.set(path!, card)
  return found
}

/** The text of a card's holdings line, as Bun's HTML parser reads it out of the markup. */
function holdingsText(html: string, path: string): string {
  let text = ''
  new HTMLRewriter()
    .on(`[data-dataset-card="${path}"] [data-dataset-holdings]`, {
      text: (chunk) => {
        text += chunk.text
      },
    })
    .transform(html)
  return text
}

test('each Dataset is a card that says how it stands and what it holds', () => {
  const html = page({ entries: [desk, stale] })
  expect(html).toContain(
    'This Domain references 2 Datasets: open one to query it and read who may access what.',
  )
  const admitted = cards(html).get(desk.path)!
  expect(admitted).toContain('Matches this Schema')
  expect(admitted).not.toContain('01234567')
  expect(holdingsText(html, desk.path)).toBe('3 Nodes1 Edge2 Classes')
  const other = cards(html).get(stale.path)!
  expect(other).toContain('data-standing="other-revision"')
  expect(other).toContain('From an earlier Schema: updates soon')
})

test('a Dataset that could not be read says so on its card, and no request is offered', () => {
  const html = page({ entries: [desk, broken], onAsk: () => {} })
  // a Domain that references a Dataset is offered no request to write one, even an unreadable one
  expect(html).not.toContain('data-action="ask-dataset"')
  const unreadable = cards(html).get(broken.path)!
  expect(unreadable).toContain('Failed to load. Open it to see why.')
  expect(unreadable).not.toContain('data-dataset-holdings')
})

test('datasets that could not be extracted say why, instead of listing none', () => {
  const html = page({ failure: 'the project configuration could not be read' })
  expect(html).toContain('data-state="error"')
  expect(html).toContain('The datasets could not be extracted')
  expect(html).toContain('the project configuration could not be read')
  expect(html).not.toContain('No Dataset referenced')
})
