/**
 * A Policy's stored definition, written back as the Domain writes it: `policy({ … })`, its inputs
 * and its pattern in the DSL's own words. Live carries no code, only what the instance installed;
 * this prints that, so a Policy reads in Live as it reads in Build.
 */

import type {
  PolicyDefinition,
  PolicyPatternExpression,
  PolicyPatternTerm,
  PolicyVariable,
} from '@astrale-os/kernel-dsl/v1/language'

import { policyKey } from './engine/lower'

/** A name for a ref, by its key: the Class's own, or the ref's name. */
export type Names = (key: string) => string | undefined

const INDENT = '  '

const nameOf = (ref: { origin: string; kind: string; name: string }, names: Names) =>
  names(policyKey(ref)) ?? ref.name

function term(value: PolicyPatternTerm, names: Names, used: Set<string>): string {
  switch (value.kind) {
    case 'subject':
    case 'object':
    case 'source':
    case 'target':
      used.add(value.kind)
      return value.kind
    case 'input':
      used.add('input')
      return `input.${value.name}`
    case 'variable':
      return `v${value.id}`
    case 'ref':
      used.add('ref')
      return value.ref.kind === 'method'
        ? `ref(${nameOf(value.ref.owner, names)}.${value.ref.name})`
        : `ref(${nameOf(value.ref, names)})`
  }
}

function variable(value: PolicyVariable, names: Names): string {
  const id = `v${value.variable.id}`
  if ('class' in value) return `${id}: ${nameOf(value.class, names)}`
  return value.selector.kind === 'satisfies' ? `${id}: ${nameOf(value.selector.class, names)}` : id
}

/** A pattern, at `depth`: what it calls, collected into `used`. */
function pattern(
  value: PolicyPatternExpression,
  names: Names,
  depth: number,
  used: Set<string>,
): string {
  const pad = INDENT.repeat(depth + 1)
  const close = INDENT.repeat(depth)
  if ('sameNode' in value) {
    used.add('sameNode')
    return `sameNode(${term(value.sameNode.left, names, used)}, ${term(value.sameNode.right, names, used)})`
  }
  if ('exists' in value) {
    used.add('exists')
    const nodes = value.exists.nodes.map((each) => variable(each, names)).join(', ')
    return `exists([${nodes}], ${pattern(value.exists.where, names, depth, used)})`
  }
  if ('allOf' in value || 'anyOf' in value) {
    const [word, parts] = 'allOf' in value ? ['allOf', value.allOf] : ['anyOf', value.anyOf]
    used.add(word)
    return `${word}(\n${parts
      .map((each) => `${pad}${pattern(each, names, depth + 1, used)},`)
      .join('\n')}\n${close})`
  }
  used.add('edge')
  const repeat = value.repeat ? `, repeat: ${JSON.stringify(value.repeat)}` : ''
  return `edge({ source: ${term(value.source, names, used)}, class: () => ${nameOf(value.class, names)}, target: ${term(value.target, names, used)}${repeat} })`
}

/** The order the DSL hands a pattern's helpers in: what it calls, then what it names. */
const HELPERS = [
  'allOf',
  'anyOf',
  'edge',
  'exists',
  'sameNode',
  'input',
  'object',
  'source',
  'target',
  'subject',
  'ref',
]

/** A Policy's definition as code. */
export function policyCode(definition: PolicyDefinition, names: Names): string {
  const lines = [`export const ${definition.ref.name} = policy({`]
  const description = (definition as { description?: string }).description
  if (description) lines.push(`${INDENT}description: ${JSON.stringify(description)},`)
  const inputs = Object.entries(definition.input ?? {})
  if (inputs.length > 0)
    lines.push(
      `${INDENT}input: { ${inputs.map(([name, ref]) => `${name}: ${nameOf(ref, names)}`).join(', ')} },`,
    )
  const { expression } = definition
  if ('match' in expression) {
    const used = new Set<string>()
    const body = pattern(expression.match, names, 2, used)
    const helpers = HELPERS.filter((each) => used.has(each)).join(', ')
    lines.push(`${INDENT}match: ({ ${helpers} }) =>`, `${INDENT.repeat(2)}${body},`)
  } else {
    const [word, refs] =
      'allOf' in expression ? ['allOf', expression.allOf] : ['anyOf', expression.anyOf]
    lines.push(`${INDENT}${word}: [${refs.map((each) => `() => ${each.name}`).join(', ')}],`)
  }
  lines.push('})')
  return lines.join('\n')
}
