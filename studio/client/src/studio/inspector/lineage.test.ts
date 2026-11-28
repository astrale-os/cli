import { describe, expect, test } from 'bun:test'

import { bundle, classRef, importClass, nodeClass } from '../../schema-studio/__tests__/fixture'
import { type LineageNode, structureOf } from './structure'

const KERNEL = 'kernel.astrale.ai'
const HOME = 'local.example.dev'
const kernel = (name: string) => classRef(KERNEL, name)
const home = (name: string) => classRef(HOME, name)

/** A directory: a Person and a Company are Parties; a Person is an identity; an Employee a Person. */
function directory() {
  const value = bundle({
    Party: nodeClass('Party', { extendsRefs: [kernel('Named'), kernel('Timestamped')] }),
    Person: nodeClass('Person', { extendsRefs: [home('Party'), kernel('Identity')] }),
    Company: nodeClass('Company', { extendsRefs: [home('Party'), kernel('Descriptable')] }),
    Employee: nodeClass('Employee', { extendsRefs: [home('Person')] }),
    Note: nodeClass('Note', { extendsRefs: [kernel('Node')] }),
  })
  const base = (name: string, parents: string[] = ['Node']) =>
    importClass(
      value,
      kernel(name),
      nodeClass(name, { origin: KERNEL, extendsRefs: parents.map(kernel) }),
    )
  base('Node', [])
  for (const name of ['Named', 'Timestamped', 'Descriptable', 'Identity']) base(name)
  return value
}

const lineage = (name: string) => structureOf(directory(), home(name))!.lineage
const names = (links: readonly { name: string }[]) => links.map((link) => link.name)
const tree = (nodes: readonly LineageNode[]): unknown[] =>
  nodes.map((node) =>
    node.parents.length > 0 ? [node.link.name, tree(node.parents)] : node.link.name,
  )

describe('a Class’s lineage', () => {
  test('the Kernel bases nearly every Class carries are traits, apart; Node is never said', () => {
    expect(names(lineage('Party').traits)).toEqual(['Named', 'Timestamped'])
    expect(lineage('Party').parents).toEqual([])
    expect(lineage('Note')).toEqual({ traits: [], parents: [], children: [] })
  })

  test('every other Class it extends is a parent, with its own parents above it', () => {
    // Identity is a Kernel base, yet it says what a Person is: a parent, not a trait
    expect(tree(lineage('Person').parents)).toEqual(['Party', 'Identity'])
    expect(tree(lineage('Employee').parents)).toEqual([['Person', ['Party', 'Identity']]])
  })

  test('traits are picked up however far up they are declared, nearest first', () => {
    expect(names(lineage('Company').traits)).toEqual(['Descriptable', 'Named', 'Timestamped'])
    expect(names(lineage('Employee').traits)).toEqual(['Named', 'Timestamped'])
  })

  test('the Classes that extend it directly stand under it', () => {
    expect(names(lineage('Party').children)).toEqual(['Person', 'Company'])
    expect(names(lineage('Person').children)).toEqual(['Employee'])
    expect(lineage('Employee').children).toEqual([])
  })
})
