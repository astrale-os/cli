import type { HandlerLink } from '@shared/contracts/schema'

import { expect, test } from 'bun:test'

import { functionKindOf, handlerLinkFor } from './callable'

test('a handler link resolves by exact owner kind: a Function and a Class may share a name', () => {
  const base = { kind: 'action', method: 'inspect', static: true, implemented: true } as const
  const functionLink: HandlerLink = { ...base, owner: 'Shared', ownerKind: 'function' }
  const classLink: HandlerLink = { ...base, owner: 'Shared', ownerKind: 'class' }
  const links = [functionLink, classLink]
  expect(handlerLinkFor(links, 'Shared', 'inspect', 'class')).toBe(classLink)
  expect(handlerLinkFor(links, 'Shared', 'inspect', 'function')).toBe(functionLink)
})

test('a callable is a Workflow where its contract is durable, else what its handler is defined as', () => {
  // durable: told by the contract alone, as a Publication's or another Domain's is read
  expect(functionKindOf({ durable: true }, undefined)).toBe('workflow')
  // a Workflow with no durable contract runs within its call, and is one all the same
  expect(functionKindOf({}, { kind: 'workflow' })).toBe('workflow')
  expect(functionKindOf({}, { kind: 'action' })).toBe('action')
  // with no handler read, a contract that is not durable fits either: no guess
  expect(functionKindOf({}, undefined)).toBeUndefined()
})
