import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { datasetRequest, NoDataset } from './no-dataset'

test('a read-only Domain with no Dataset is told what one is and where it is declared, and offered no request', () => {
  const html = renderToStaticMarkup(<NoDataset />)
  expect(html).toContain('A Dataset is a small graph of Nodes and Edges')
  // where it is declared: what it imports, and the file that lists it
  expect(html).toContain('@astrale-os/sdk/testing')
  expect(html).toContain('astrale.config.ts')
  expect(html).not.toContain('data-action="ask-dataset"')
  expect(renderToStaticMarkup(<NoDataset onAsk={() => {}} />)).toContain(
    'data-action="ask-dataset"',
  )
})

test('the request names the Domain, the declaration the Studio reads, and what it must not change', () => {
  const request = datasetRequest('ops.studio-demo.astrale.ai')
  expect(request.startsWith('Write a demo Dataset for the ops.studio-demo.astrale.ai Domain')).toBe(
    true,
  )
  expect(request).toContain('defineDataset(schema, { id, title, description, graph })')
  expect(request).toContain("dataset('./tests/datasets/<name>.ts')")
  expect(request).toContain('Change nothing else: not the Schema, the Policies or the functions.')
})
