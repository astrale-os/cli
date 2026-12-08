import { originShort } from '../project/words'

type Card = { min: number; max: number | null }

export function cardLabel(card?: Card): string {
  if (!card) return '*'
  if (card.max === null) return card.min <= 0 ? '*' : `${card.min}..*`
  return card.min === card.max ? `${card.max}` : `${card.min}..${card.max}`
}

export function originLabel(origin?: string): string {
  return origin ? originShort(origin) : 'this domain'
}
