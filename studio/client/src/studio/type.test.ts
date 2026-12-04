/**
 * The Studio's type, as its design decides it: every size a step of one scale, every label in
 * sentence case, never in capitals nor letter-spaced, and a Schema's names in the interface's face
 * on the canvas, its cards and its edges alike. Monospace is for code and file paths only.
 */

import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cn, TYPE_STEPS } from '@/lib/utils'

const CLIENT = join(import.meta.dir, '..')

/** The client's own sources matching `pattern`, its tests aside. */
const sources = (pattern: string): string[] =>
  [...new Glob(pattern).scanSync({ cwd: CLIENT })]
    .filter((path) => !/\.test\.tsx?$|__tests__/.test(path))
    .sort()

/** Each `path:line` of `paths` whose line matches `pattern`. */
const offenders = (paths: readonly string[], pattern: RegExp): string[] =>
  paths.flatMap((path) =>
    readFileSync(join(CLIENT, path), 'utf8')
      .split('\n')
      .flatMap((line, index) => (pattern.test(line) ? [`${path}:${index + 1}`] : [])),
  )

describe('the Studio’s type', () => {
  test('every size is a step of the scale: none between them, and none of Tailwind’s own', () => {
    // `text-[1em]` is no size of its own: the words around it, kept
    expect(
      offenders(
        sources('**/*.{ts,tsx}'),
        /(?<![\w-])text-(\[(?!1em\])[\d.]+(px|rem|em)\]|xs|sm|base|lg|xl|[2-9]xl)(?![\w-])/,
      ),
    ).toEqual([])
    const steps = [
      ...readFileSync(join(CLIENT, 'styles.css'), 'utf8').matchAll(/^\s*--text-([a-z]+):/gm),
    ].map((step) => step[1])
    expect(steps).toEqual([...TYPE_STEPS])
  })

  test('a step merges as a size: beside a colour both stay, and the last step wins', () => {
    expect(cn('text-muted-foreground', 'text-body')).toBe('text-muted-foreground text-body')
    expect(cn('text-label font-medium', 'text-title')).toBe('font-medium text-title')
  })

  test('no label is set in capitals or letter-spaced: each reads in sentence case', () => {
    expect(
      offenders(
        sources('**/*.{ts,tsx}'),
        /(?<![\w-])(uppercase|tracking-wide|tracking-wider|tracking-widest|tracking-\[[\d.]+em\])(?![\w-])/,
      ),
    ).toEqual([])
    expect(
      offenders(sources('**/*.css'), /text-transform:\s*uppercase|letter-spacing:\s*0?\.\d/),
    ).toEqual([])
  })

  test('the canvas sets every name of a Schema in the interface’s face, none as code', () => {
    expect(
      offenders(
        [...sources('studio/canvas/**/*.{ts,tsx,css}'), ...sources('studio/lenses/**/*.ts')],
        /font-mono|monospace/,
      ),
    ).toEqual([])
  })
})
