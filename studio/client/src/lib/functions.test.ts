import type { IrFunction, JsonSchema } from '@shared/contracts/schema'

import { expect, test } from 'bun:test'

import { bundle, classRef, nodeClass, nodePath } from '@/studio/schema/__tests__/fixture'

import { buildFunctionsModel } from './functions'

const ISSUE = classRef('local.example.dev', 'Issue')

function model(input: Record<string, JsonSchema>, output: JsonSchema = { type: 'string' }) {
  const triage: IrFunction = {
    name: 'triage',
    input: { type: 'object', properties: input },
    output: { mode: 'value', schema: output },
  }
  const value = bundle({ Issue: nodeClass('Issue'), Project: nodeClass('Project') })
  value.ir!.functions = { triage }
  value.overlay.handlerLinks = [
    {
      owner: 'local.example.dev',
      ownerKind: 'function',
      kind: 'workflow',
      method: 'triage',
      static: false,
      implemented: true,
    },
  ]
  return buildFunctionsModel(value)
}

test('a function is bound to the local classes its node paths accept, input or output', () => {
  const bound = model({ ids: { type: 'array', items: nodePath(ISSUE) } }, nodePath(ISSUE))
  // one Class named twice is still one binding
  expect(bound[0]).toMatchObject({ boundClasses: ['Issue'], link: { kind: 'workflow' } })
})

test('an output binds the classes it is or lists, and those its fields are or list', () => {
  const PROJECT = classRef('local.example.dev', 'Project')
  const lists = model({}, { type: 'array', items: nodePath(ISSUE) })
  expect(lists[0]?.boundClasses).toEqual(['Issue'])
  const fields = model({}, { type: 'object', properties: { project: nodePath(PROJECT) } })
  expect(fields[0]?.boundClasses).toEqual(['Project'])
})

test('a class from another domain binds the function to nothing', () => {
  const foreign = model({ payment: nodePath(classRef('payments.test', 'Payment')) })
  expect(foreign[0]?.boundClasses).toEqual([])
  expect(model({ query: { type: 'string' } })[0]?.boundClasses).toEqual([])
  expect(buildFunctionsModel(undefined)).toEqual([])
})
