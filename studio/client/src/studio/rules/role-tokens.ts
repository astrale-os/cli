import type { Block, Catalogue, Run, Text } from '@astrale-os/visual'

import { runsOf } from '@astrale-os/visual'

import { extendsClass } from './simplify'

/**
 * A Role a rule names, said as one token. The reader names a Core Node by apposition, its Class
 * noun first, the Class's Domain after it where another Domain spells that noun too: `the role
 * (Shop) “reader”`. A Role is named so often in a Policy, and its Class says so little beside its
 * name, that the Studio draws it as one token instead: a key, then the Role's name (`reader`). The
 * Domain is said only where the Role is another Domain's than the rule's (`authority.reader ·
 * Kernel`). The words stay the reader's: the token hides the runs it stands for, by their index in
 * the Text the reading lays out, so pointing, pinning and the word card still read the same words.
 */

const KERNEL_ROLE = 'kernel.astrale.ai:class.Role'

/** The runs a token stands for: an article, the Class noun, its Domain and the quotes. */
const FOLDED = new Set(['determiner', 'space', 'class', 'keyword', 'punctuation'])

export interface RoleToken {
  /** The run that says the Role's name. */
  readonly run: number
  /** The runs around it that the token stands for. */
  readonly folded: readonly number[]
  readonly name: string
  /** The Domain of the Role's Class, as the reader names a Domain: `Shop`, `Kernel`. */
  readonly domain: string
  /** Whether the Role's Class is another Domain's than the rule's. */
  readonly foreign: boolean
}

/** A Domain's word: the first label of its origin, capitalized (`kernel.astrale.ai` → `Kernel`). */
export const domainTitle = (origin: string): string => {
  const head = origin.split('.')[0] ?? origin
  return head.charAt(0).toUpperCase() + head.slice(1)
}

/** The Roles a Text names by apposition, each with the runs its token stands for. */
export function roleTokensOf(text: Text, catalogue: Catalogue): RoleToken[] {
  const schema = catalogue.words.schema
  const groups = new Map<string, number[]>()
  const runs = runsOf(text)
  runs.forEach((run, index) => {
    const nodes = new Set(run.parts.filter((part) => part.unsaid !== true).map((part) => part.node))
    if (nodes.size !== 1) return
    const [node] = nodes
    const group = groups.get(node!)
    if (group === undefined) groups.set(node!, [index])
    else group.push(index)
  })
  const tokens: RoleToken[] = []
  for (const group of groups.values()) {
    const roleOf = (index: number) => runs[index]!.parts[0]?.role
    const named = group.filter((index) => roleOf(index) === 'individual')
    if (named.length !== 1) continue
    const cls = group
      .map((index) => runs[index]!.parts.find((part) => part.role === 'class')?.ref?.key)
      .find((key) => key !== undefined)
    if (cls === undefined || !extendsClass(schema, cls, KERNEL_ROLE)) continue
    const origin = cls.slice(0, cls.indexOf(':'))
    tokens.push({
      run: named[0]!,
      folded: group.filter((index) => FOLDED.has(roleOf(index) ?? '')),
      name: runs[named[0]!]!.text,
      domain: domainTitle(origin),
      foreign: origin !== catalogue.origin,
    })
  }
  return tokens
}

/**
 * The Text with each Role said by its name alone, for a phrase drawn as plain words (a card row):
 * the runs its token stands for are left out, and a foreign Role's name is followed by its Domain,
 * as the reader names one (`authority.reader (Kernel)`).
 */
export function withRoleNames(text: Text, tokens: readonly RoleToken[]): Text {
  if (tokens.length === 0) return text
  const folded = new Set(tokens.flatMap((token) => token.folded))
  const named = new Map(tokens.map((token) => [token.run, token]))
  let index = 0
  const runs = (list: readonly Run[]): Run[] =>
    list.flatMap((run) => {
      const at = index++
      if (folded.has(at)) return []
      const token = named.get(at)
      return token?.foreign === true ? [{ ...run, text: `${run.text} (${token.domain})` }] : [run]
    })
  const blocks = (list: readonly Block[]): Block[] =>
    list.map((block) =>
      block.kind === 'paragraph'
        ? { ...block, runs: runs(block.runs) }
        : { ...block, lead: runs(block.lead), items: block.items.map(blocks) },
    )
  return { ...text, blocks: blocks(text.blocks) }
}

const quotedCss = (value: string) => `"${value.replace(/["\\]/g, '\\$&').replace(/\n/g, ' ')}"`

/**
 * The stylesheet that draws a reading's Role tokens, scoped to the class of the rule's scope: the
 * runs a token stands for are hidden, its name run is framed after a key (`rules.css`), and a
 * foreign Role's name is followed by its Domain.
 */
export function roleTokenCss(scope: string, tokens: readonly RoleToken[]): string {
  if (tokens.length === 0) return ''
  const at = (run: number, pseudo = '') =>
    `.${scope} .vr-reading .vr-run[data-run="${run}"]${pseudo}`
  const folded = tokens.flatMap((token) => token.folded.map((run) => at(run)))
  const rules = [
    folded.length === 0 ? '' : `${folded.join(',')}{display:none}`,
    `${tokens.map((token) => at(token.run)).join(',')}{${TOKEN_CHIP}}`,
    `${tokens.map((token) => at(token.run, '::before')).join(',')}{${TOKEN_GLYPH}}`,
  ]
  for (const token of tokens)
    if (token.foreign)
      rules.push(
        `${at(token.run, '::after')}{content:${quotedCss(`· ${token.domain}`)};${TOKEN_DOMAIN}}`,
      )
  return rules.filter((rule) => rule !== '').join('\n')
}

const TOKEN_CHIP =
  'display:inline-flex;align-items:center;gap:0.3em;padding:0 0.42em;border-radius:5px;box-shadow:inset 0 0 0 1px var(--vr-line);white-space:nowrap'
const TOKEN_GLYPH =
  "content:'';flex:none;width:0.82em;height:0.82em;background:currentColor;mask:var(--role-token-key) center/contain no-repeat;-webkit-mask:var(--role-token-key) center/contain no-repeat"
const TOKEN_DOMAIN = 'color:var(--vr-muted);font-weight:500;font-size:0.86em'
