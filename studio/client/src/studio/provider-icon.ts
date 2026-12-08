/**
 * A Provider's icon as Studio draws it: the one SVG its Provider declares (`defineProvider(…, {
 * icon })`), which the SDK admitted, at most 8192 UTF-8 bytes, drawn for 16 to 24 px.
 *
 * It is drawn as an image, never injected as markup: an SVG read as an image runs nothing and loads
 * nothing. An image draws `currentColor` black, so an icon in one ink, `currentColor` or black and
 * no colour of its own (`classIcon.lucide(…)`, a plain mark), is drawn as a mask in the ink of the
 * text around it, legible on the light and the dark. An icon with colours of its own keeps them.
 */

/** The most a Provider icon may weigh, in UTF-8 bytes: the SDK's bound of a small icon. */
export const PROVIDER_ICON_MAX_BYTES = 8192

const SVG_NS = 'http://www.w3.org/2000/svg'

export interface ProviderIcon {
  /** the SVG as an image address */
  readonly src: string
  /** drawn in the ink of the text around it: it paints in one ink and has no colour of its own */
  readonly ink: boolean
}

/** What paints an SVG draws with, by the attributes that set them. */
const PAINT = /\s(?:fill|stroke|color|stop-color|flood-color|lighting-color)\s*=\s*(["'])(.*?)\1/giu

/** The paints that are no colour of the icon's own: the ink around it, nothing, or black. */
const INK = new Set([
  'currentcolor',
  'none',
  'transparent',
  'inherit',
  'black',
  '#000',
  '#000f',
  '#000000',
  '#000000ff',
])

/**
 * The icon `svg` as Studio draws it; none where it is not one SVG within the bound, so its
 * Provider is drawn by its initials.
 */
export function providerIconOf(svg: string | undefined): ProviderIcon | undefined {
  if (svg === undefined) return undefined
  const source = svg.trim()
  if (!/^<svg[\s>]/iu.test(source) || !/<\/svg\s*>$/iu.test(source)) return undefined
  if (new TextEncoder().encode(source).byteLength > PROVIDER_ICON_MAX_BYTES) return undefined
  // an image reads an SVG only in its namespace
  const rooted = /^<svg\b[^>]*\bxmlns\s*=/iu.test(source)
    ? source
    : source.replace(/^<svg\b/iu, `<svg xmlns="${SVG_NS}"`)
  return {
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rooted)}`,
    ink: [...source.matchAll(PAINT)].every((paint) =>
      INK.has(paint[2]!.replace(/\s+/gu, '').toLowerCase()),
    ),
  }
}
