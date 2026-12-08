import { expect, test } from 'bun:test'

import { PROVIDER_ICON_MAX_BYTES, providerIconOf } from './provider-icon'

const decoded = (src: string) => decodeURIComponent(src.slice(src.indexOf(',') + 1))

test('an icon is drawn as an image of its SVG, in the SVG namespace it needs as one', () => {
  const rooted =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24"/></svg>'
  const icon = providerIconOf(`  ${rooted}\n`)
  expect(icon?.src.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
  expect(decoded(icon!.src)).toBe(rooted)

  const bare = providerIconOf('<svg viewBox="0 0 24 24"><path d="M0 0h24"/></svg>')
  expect(decoded(bare!.src)).toBe(rooted)
})

test('an icon in one ink, the text’s or black, follows the text; one with colours of its own keeps them', () => {
  const ink = (svg: string) => providerIconOf(svg)?.ink
  // a Lucide icon, as `classIcon.lucide` draws it
  expect(
    ink(
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>',
    ),
  ).toBe(true)
  // a plain mark, its fill left to the default, or black
  expect(ink('<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/></svg>')).toBe(true)
  expect(ink('<svg viewBox="0 0 24 24"><path fill="#000000" d="M4 4h16v16H4z"/></svg>')).toBe(true)
  expect(ink(`<svg viewBox='0 0 24 24'><path fill='Black' d='M4 4h16v16H4z'/></svg>`)).toBe(true)

  expect(
    ink(
      '<svg viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#0EA5E9"/><path d="M5 12 19 6l-4 13-3-5z" fill="#fff"/></svg>',
    ),
  ).toBe(false)
  // one colour of its own is enough, a gradient too
  expect(
    ink(
      '<svg viewBox="0 0 24 24"><path d="M4 4h16" stroke="currentColor"/><circle cx="12" cy="12" r="3" fill="#e11d48"/></svg>',
    ),
  ).toBe(false)
  expect(
    ink(
      '<svg viewBox="0 0 24 24"><defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient></defs><path fill="url(#g)" d="M4 4h16v16H4z"/></svg>',
    ),
  ).toBe(false)
  // `currentColor` set to a colour of the icon's own
  expect(
    ink('<svg viewBox="0 0 24 24" color="#16a34a"><path fill="currentColor" d="M4 4h16"/></svg>'),
  ).toBe(false)
})

test('what is not one SVG within the bound is no icon: its Provider keeps its initials', () => {
  expect(providerIconOf(undefined)).toBeUndefined()
  expect(providerIconOf('')).toBeUndefined()
  expect(providerIconOf('<img src="x">')).toBeUndefined()
  expect(providerIconOf('<svg viewBox="0 0 24 24"><path d="M0 0"/>')).toBeUndefined()
  expect(providerIconOf('<svgx></svgx>')).toBeUndefined()
  const heavy = `<svg viewBox="0 0 24 24"><path d="${'M0 0'.repeat(PROVIDER_ICON_MAX_BYTES / 4)}"/></svg>`
  expect(providerIconOf(heavy)).toBeUndefined()
})
