/**
 * A Role a card row names, written into its phrase (`SceneRule.text`) as one word the canvas
 * draws as a token, as the rule's page draws it: a key, the Role's name, and its Domain after it
 * where the Role is another Domain's than the rule's (`authority.reader · Kernel`). The word is
 * marked by characters no name holds (Unicode's private use), so a phrase still wraps, fits and
 * compares as words, and a token is never cut across two lines. Where a phrase is read as plain
 * words (a title, a mark), `plainPhrase` says each Role as its token reads.
 */

const OPEN = String.fromCodePoint(0xe000)
const SPLIT = String.fromCodePoint(0xe001)
const CLOSE = String.fromCodePoint(0xe002)

export interface RoleWord {
  name: string
  /** Its Domain, said only where it is another Domain's than the rule's. */
  domain?: string
}

/** A phrase's parts: its words, and the Roles it names. */
export type PhrasePart = string | RoleWord

/** A Role as one word of a phrase. */
export const roleWord = ({ name, domain }: RoleWord): string =>
  `${OPEN}${name}${domain === undefined ? '' : `${SPLIT}${domain}`}${CLOSE}`

const TOKEN = new RegExp(`${OPEN}([^${SPLIT}${CLOSE}]*)(?:${SPLIT}([^${CLOSE}]*))?${CLOSE}`, 'gu')

/** The phrase's parts, in order: words as they read, each Role it names as one part. */
export function phraseParts(text: string): PhrasePart[] {
  const parts: PhrasePart[] = []
  let at = 0
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > at) parts.push(text.slice(at, match.index))
    parts.push(match[2] === undefined ? { name: match[1]! } : { name: match[1]!, domain: match[2] })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

const WORD = new RegExp(`(?:${OPEN}[^${CLOSE}]*${CLOSE}|\\S)+`, 'gu')

/** The phrase's words, split where it has a space: a Role it names is never split. */
export const phraseWords = (text: string): string[] => text.match(WORD) ?? []

/** The phrase in plain words: each Role by its name, its Domain after it where it is foreign. */
export const plainPhrase = (text: string): string =>
  phraseParts(text)
    .map((part) =>
      typeof part === 'string'
        ? part
        : part.domain === undefined
          ? part.name
          : `${part.name} · ${part.domain}`,
    )
    .join('')
