import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/**
 * The type scale's steps (`styles.css`). Merging reads an unknown `text-<name>` as a colour, so
 * it learns these are sizes: a step and a colour on one element both stay, and of two steps the
 * last one wins.
 */
export const TYPE_STEPS = ['meta', 'label', 'body', 'name', 'title', 'display'] as const

const twMerge = extendTailwindMerge({ extend: { theme: { text: [...TYPE_STEPS] } } })

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
