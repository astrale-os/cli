# Domain icons

A Domain declares one icon set, drawn by hand at three sizes. The Shell draws the size that fits:
a 16 px rail entry and a 512 px store tile each get their own artwork, never a scaled image.

The icon is the first thing the person sees of their app, in the Dock of their instance. Give every
new Domain a real tile drawn as below, all three sizes, from its first deploy. A bare glyph
(`classIcon.lucide(...)` as the Domain icon) or a `small` alone shows a grey symbol on no tile.

## Drawing a first icon (start here)

The native apps of an instance share one look: a deep colored tile lit from above, one white
symbol with a soft shadow. Copy it.

1. **Pick one symbol** for the app's main object, the one the person would name: a handshake or a
   funnel for a CRM, a laptop for IT assets, a badge for HR, a calendar for bookings. One idea, one to
   three simple shapes, rounded ends. No letters, text, emoji, photos or other brands' logos.
2. **Draw it on a 24 grid** with round strokes of width 2 to 3, Lucide style (you may start from a
   Lucide icon's paths). That one drawing feeds the three sizes.
3. **Pick one tile color** and its three stops, top to bottom (light, base, deep). Leave Astrale's
   orange to Astrale's own apps:

   | Tile     | Stops                         | Tile    | Stops                         |
   | -------- | ----------------------------- | ------- | ----------------------------- |
   | Blue     | `#5CC2FF` `#2A8FE0` `#155AA8` | Green   | `#5EE0A4` `#1E9E6A` `#0B6847` |
   | Navy     | `#2D477A` `#172E60` `#081934` | Violet  | `#B19CFF` `#7A55E0` `#47289E` |
   | Teal ink | `#2C5A80` `#1A3D5E` `#0C2339` | Graphite| `#5A5F69` `#3A3E46` `#1B1D22` |
   | Cocoa    | `#8A4A26` `#683319` `#381707` | Rose    | `#FF8FB0` `#E0457A` `#9E1F4E` |

4. **Fill the three templates** below: replace `GLYPH` with the symbol's elements (twice in
   `medium`: once as the shadow, once in front) and the colors with your stops.

`medium` (64 grid): the symbol scaled 1.5x into the 80 % safe zone, white with a faint cool
gradient, a blurred shadow beneath, light from above:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="bg" x1="0" x2="0" y1="0" y2="64" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#5CC2FF"/><stop offset=".5" stop-color="#2A8FE0"/><stop offset="1" stop-color="#155AA8"/></linearGradient><radialGradient id="gl" cx="32" cy="-11.5" r="60.8" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".2"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient><linearGradient id="fg" x1="0" x2="0" y1="2" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E6E9F2"/></linearGradient><filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1"/></filter></defs><g data-layer="background"><rect width="64" height="64" fill="url(#bg)"/><rect width="64" height="64" fill="url(#gl)"/><g transform="translate(14 15.2) scale(1.5)" filter="url(#sh)" opacity=".35" fill="none" stroke="#000000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">GLYPH</g></g><g data-layer="foreground"><g transform="translate(14 14) scale(1.5)" fill="none" stroke="url(#fg)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">GLYPH</g></g></svg>
```

`large` (512 grid): the same drawing scaled 8x. Wrap each layer's content in
`<g transform="scale(8)">`, keep the `defs` as they are, and set `viewBox="0 0 512 512"`.

`small` (24 grid): flat, for 16 px. The base color, the symbol in plain white, no gradient or
shadow:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g data-layer="background"><rect width="24" height="24" fill="#2A8FE0"/></g><g data-layer="foreground"><g transform="translate(2.4 2.4) scale(.8)" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">GLYPH</g></g></svg>
```

Where it goes: `schema/constants/icon.ts` (see the end of this section), the one place outside
`schema/modules/` the linter admits for values the whole Schema shares.

**Take your time over it.** The icon is the first thing the person sees of their app, in their
Dock; a bare outline looks unfinished. Spend real effort on it, as a designer would:

- Sketch three symbol ideas, then keep the one that says the app best. Draw it yourself rather
  than pasting a raw Lucide glyph: a main shape plus one or two details that make it the app's own
  (the folded corner of a page, a tag on a box, a check on a calendar, a screen on a laptop).
- Give it depth: filled shapes in white over a light tint of the tile color for the parts behind,
  a thin highlight along the top edges, the soft shadow beneath. `medium` and `large` carry these
  details; `small` keeps only the silhouette.
- Render and look, then correct. This step is required, before any deploy: render the three sizes
  side by side in one image, look at it, fix balance, centering, stroke weights and contrast, and
  render again. Do three rounds, each on all three sizes, not on one; stop only when it would look
  at home next to the Dock icons already on the instance. One round is one command: write a page
  outside the Domain that shows the three files at their sizes (`large` at 256, `medium` at 64,
  `small` at 24) on a light and a dark background, then
  `agent-browser open file:///tmp/icon-preview.html && agent-browser screenshot /tmp/icon-preview.png`
  and open the PNG. Without `agent-browser`, install a renderer once
  (`npm install -g @resvg/resvg-js-cli`) and call `resvg-js --fit-width 256 large.svg large.png`
  for each size, instead of a slow `npx` per file.
- After the install, check the real tile: open `https://<instance>/` in the browser session
  `astrale view` signs in (the `agent-browser --profile ...` command it prints under "Drive it"),
  take a screenshot, and look at the Dock. Without a signed-in session, ask the person to look at
  their Dock and tell you how it reads.

A finished `medium`, for a bookings app. What makes it look cared for:

- a soft halo of the tile color behind the symbol, under the light from above;
- two shadows: a wide soft one, and a tight contact one just under the shape;
- a two-tone symbol: the calendar header in a light tint of the tile color, the page in white with
  a faint cool gradient;
- a thin white line where the header meets the page, and the two binder rings standing above it;
- one detail that is the app's own, in the tile's deep color: the check of a confirmed booking.

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="a" x1="0" x2="0" y1="0" y2="64" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#b19cff"/><stop offset=".5" stop-color="#7a55e0"/><stop offset="1" stop-color="#47289e"/></linearGradient><linearGradient id="f" x1="0" x2="0" y1="17" y2="49" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#e7e2f7"/></linearGradient><linearGradient id="g" x1="0" x2="0" y1="17" y2="27" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#e4daff"/><stop offset="1" stop-color="#c2affa"/></linearGradient><radialGradient id="b" cx="32" cy="-11.5" r="60.8" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><radialGradient id="c" cx="32" cy="34" r="28" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#d9ccff" stop-opacity=".35"/><stop offset="1" stop-color="#d9ccff" stop-opacity="0"/></radialGradient><filter id="d" width="180%" height="180%" x="-40%" y="-40%"><feGaussianBlur stdDeviation="2.2"/></filter><filter id="e" width="180%" height="180%" x="-40%" y="-40%"><feGaussianBlur stdDeviation=".7"/></filter></defs><g data-layer="background"><path fill="url(#a)" d="M0 0h64v64H0z"/><path fill="url(#b)" d="M0 0h64v64H0z"/><path fill="url(#c)" d="M0 0h64v64H0z"/><rect width="36" height="32" x="14" y="19.5" fill="#1a0b4a" filter="url(#d)" opacity=".45" rx="7"/><rect width="36" height="32" x="14" y="18" fill="#1a0b4a" filter="url(#e)" opacity=".3" rx="7"/></g><g data-layer="foreground"><rect width="36" height="32" x="14" y="17" fill="url(#f)" rx="7"/><path fill="url(#g)" d="M21 17h22a7 7 0 0 1 7 7v3H14v-3a7 7 0 0 1 7-7"/><path stroke="#fff" stroke-opacity=".9" stroke-width=".8" d="M14 27.5h36"/><rect width="4" height="9" x="21.5" y="12.5" fill="#fff" rx="2"/><rect width="4" height="9" x="38.5" y="12.5" fill="#fff" rx="2"/><path fill="none" stroke="#6a44d6" stroke-linecap="round" stroke-linejoin="round" stroke-width="4" d="m24.5 38 5 5L40 32.5"/></g></svg>
```

A filled symbol works the same way: `fill="url(#fg)"` and no stroke. Keep the drawings as exported
strings in `schema/constants/icon.ts`, re-exported by `schema/constants/index.ts`, with a small test
in `schema/constants/__tests__/` (the linter refuses a flat `schema/icon-art.ts`). Before deploying,
open the three SVGs side by side in a browser at 16, 64 and 256 px: the symbol reads at a glance, stays centered, and nothing is cut.
After the install, check the tile in the Dock of the instance.

## Declaring the set

The icon belongs to the Schema, like its `name`: declare it on `defineSchema` with `domainIcon`, and
it enters the Schema revision. Each size is inline SVG text; there is no file path.

```ts
// schema/schema.ts
import { defineSchema, domainIcon } from '@astrale-os/sdk/schema'

import { largeSvg, mediumSvg, smallDarkSvg, smallSvg } from '#schema/constants'

export const schema = defineSchema('work.example', {
  name: 'Work',
  icon: domainIcon({
    small: { svg: smallSvg, dark: smallDarkSvg },
    medium: mediumSvg,
    large: largeSvg,
  }),
  // ...
})
```

- Each size is either an SVG string or `{ svg, dark? }`, where `svg` is the light drawing and `dark`
  an optional drawing for dark themes, under the same limits. Without `dark`, the Shell shows the light
  drawing on both themes.
- Every size is optional, but at least one is required. Declare `small`: the SDK linter refuses a Domain icon without it
  (`SCH-DOMAIN-ICON`), because a large drawing scaled down to 16 px rarely stays legible.
- Declare the icon on `defineSchema` only; `defineDomain({ icon })` is deprecated and feeds only
  `manifest.logo`. With both, the kernel refuses a release whose `logo` differs from `small`.
- The build does not rewrite icons, since they are part of the Schema revision. Optimize each SVG
  yourself before publishing (see [Optimizing](#optimizing)).
- Do not attach the icon after `defineSchema` (for example on the frontend): the frontend must share
  the same Schema value.
- The icon is presentation only: changing it makes a new Schema revision but does not change its
  compatibility digest. The kernel projects it on the `Domain` node as `iconSmall`, `iconMedium`,
  and `iconLarge`.

The admission rules live in the SDK's `class-icon-svg.ts`.

## Sizes

| Size     | Shown at        | Artboard (`viewBox`) | Limit per SVG (UTF-8 bytes) | Used for                        |
| -------- | --------------- | -------------------- | --------------------------- | ------------------------------- |
| `small`  | 16 to 24 px     | `0 0 24 24`          | 8 KiB (8192)                | rail, tabs, favicon, lists      |
| `medium` | 28 to 96 px     | `0 0 64 64`          | 32 KiB (32768)              | sidebar header, cards, pickers  |
| `large`  | 128 px and more | `0 0 512 512`        | 256 KiB (262144)            | store page, install screen      |

The Shell picks `small` up to 24 px, `medium` up to 96 px, and `large` above. When that size is
missing, it uses the next larger size scaled down, else the next smaller one scaled up, else the
Domain's initials.

## Style

Aim for the look of macOS Dock app icons: a full square tile with one clear, recognizable symbol,
soft gradients, gentle light from above, and a hint of depth. Keep it calm and polished; no
photographs, no busy scenes, no text.

The Shell supplies what the operating system supplies on the Dock: the rounded corner shape and any
outer shadow. Do not draw either into the artwork.

Each size is a separate drawing, not an export of the same file at another size:

- `small`: one bold silhouette, closer to a menu bar glyph than a Dock icon: strokes of at least 2
  units on the 24 grid, no text, at most two colors. Snap edges to whole units so the glyph stays
  sharp at 1x.
- `medium`: Dock style too (the Dock itself shows icons at about 32 to 128 px), with fewer details
  than `large`: the main shapes, their gradients and light, no fine texture.
- `large`: the full Dock-style illustration, with every highlight and detail.

## Layout

- **Background edge to edge.** The background fills the whole artboard as a square. Do not draw
  rounded corners or a mask: the Shell applies its own corner shape, which differs by surface.
- **Safe zone 80 %.** Keep the symbol inside the centered square that covers 80 % of the artboard
  (19.2 on `small`, 51.2 on `medium`, 409.6 on `large`). Anything outside it may be clipped by the
  Shell's mask.
- **Layers (optional).** Group the drawing in two top-level `<g>` elements, background first:

  ```svg
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
    <g data-layer="background"><rect width="24" height="24" fill="#4F46E5"/></g>
    <g data-layer="foreground"><path d="..." fill="#FFFFFF"/></g>
  </svg>
  ```

  The Shell shows the full tile, the foreground alone on surfaces that bring their own plate, or the
  foreground as a single-color mask tinted with the surrounding text color. A drawing without these
  layers is treated as a full tile.
- **Dark variant.** Provide `dark` when the light drawing loses contrast on a dark surface, typically
  a dark symbol or a near-white background. Keep the same shapes and change only colors.

## Accepted SVG

The SDK at build time and the kernel at install apply the same rules, and refuse a drawing that
breaks them. A Provider `icon` (`integrations.md`, Providers) is held to the `small` limit and the
same rules:

- One complete root `<svg>` element with at least one visible graphic element, within its size's
  limit.
- `url(...)` only in the exact form `url(#id)`, with `id` matching `[A-Za-z][A-Za-z0-9_-]*`: internal
  gradients, filters, clip paths, and masks, such as `fill="url(#glow)"`.
- No `style` element and no `style` attribute: use presentation attributes such as `fill`, `stroke`,
  `opacity`, and `stroke-width`.
- No `script`, `foreignObject`, `iframe`, `embed`, `object`, `image`, `use`, `animate`, `set`, or
  `discard` element; no `DOCTYPE` or `ENTITY`; no `on*` attribute; no `href` or `xlink:href`; no
  `javascript:`.

Because `use` and `href` are refused, repeat a shape instead of referencing it. Because `image` is
refused, an icon that only works as a photo does not fit this format.

The Shell always renders the icon as an image, or as a CSS mask for the single-color mode. It never
inserts the SVG into the page, so a drawing cannot run code or load anything.

## Optimizing

Optimize each icon SVG, light and dark, by hand before publishing a release. The CLI warns when an
icon is heavier than SVGO would make it: `Domain icon <size> is N bytes; SVGO (2 decimals) brings
it to M. Optimize the source SVG.`

Keep the `data-layer` groups: SVGO's `collapseGroups` would merge them. Use this config, saved as
`svgo.config.mjs` next to the drawings:

```js
export default {
  floatPrecision: 2,
  plugins: [{ name: 'preset-default', params: { overrides: { collapseGroups: false } } }],
}
```

```sh
npx svgo@4 --config svgo.config.mjs icons/*.svg
```

A drawing without layers can use the defaults: `npx svgo@4 --precision 2 icon.svg`. Check that the
`viewBox` and the `data-layer` attributes survive, then paste the optimized text into the Schema.

## Checklist

1. Draw `small`, `medium`, and `large` on their artboards, background edge to edge, symbol in the
   80 % safe zone, layers `background` and `foreground`.
2. Add `dark` where contrast needs it.
3. Look at `small` at 16 px and 24 px at 1x; simplify until the silhouette reads.
4. Optimize every SVG with SVGO (Optimizing).
5. Build the Domain; fix the SDK's size and SVG refusals and its `SCH-DOMAIN-ICON` error before
   publishing.
