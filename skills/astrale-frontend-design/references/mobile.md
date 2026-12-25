# Applications for phones

An application made for phones is designed for the thumb first. It is not the desktop View with
narrower columns: same Domain, same Queries, its own screens below 48 rem.

Decide before the first screen: which one or two things will the person do on a phone, standing,
with one hand, in under a minute? Those are the application. Leave the rest to the desktop layout.
If nothing fits, declare `mobile: false`: Astrale still opens the View on a phone, greyed.

## Declare it

```ts
defineFrontend({
  // …
  mobile: { icon: 'mobile-icon.png', background: '#ff5f00', uses: ['microphone'] },
})
```

The build and the linter prove the icon (square PNG, 512 px or more), the viewport
(`viewport-fit=cover`) and the phone APIs used (`node_modules/@astrale-os/sdk/docs/mobile.md`).
They cannot prove that it is pleasant on a phone: the rest of this page is yours to check.

Astrale brings the installation, the home screen icon and a bar at the bottom of the screen
(Astrale and the pinned applications). Do not add an install button, a manifest, a service worker,
or a second logo.

## One screen, one thing

- A list, then a full screen per item, then a full screen to create or edit. No side panel, no
  split view, no table: a table becomes a list of rows with one title, one detail and one state.
- Each screen has a large title (28 to 34 px) and at most one primary action.
- Push every screen as a route (`defineNavigation`): the phone's Back must return to the list, at
  the same scroll position, never leave the application.
- Two to four sections of equal rank: a segmented control under the title. Tabs at the bottom would
  sit on top of Astrale's bar.
- A choice or a short form opens as a `Drawer` from the bottom, not as a centred `Dialog` or a
  dropdown menu.

## Sized for a thumb

| Element | Size |
| --- | --- |
| Anything that can be tapped | 48 px high or more, 8 px apart |
| Primary action | 56 px high, full width, at the bottom of the screen |
| List row | 64 to 80 px, the whole row is the target |
| Body text, inputs | 16 px or more: under 16 px an iPhone zooms into the field |
| Secondary text | 14 px or more |
| Icon in a button | 24 px |
| Side margins | 16 to 20 px |

- Frequent actions in the lower half; only the title and Back at the top.
- Keep the primary action above the keyboard: size the screen with `100dvh` and let the content
  scroll, not the page.
- Pad with `env(safe-area-inset-*)`, never with a fixed value for a notch.
- Few things, large: if a screen needs smaller text to fit, remove something from it.

## Feels like an application

- Answer each tap at once: a pressed state (`active:scale-95` or a background), then the optimistic
  result. Nothing depends on hover.
- Screens slide or fade in 200 to 300 ms with `transform` and `opacity` only, and not at all under
  `prefers-reduced-motion`.
- A swipe on a row may shortcut an action that is also visible somewhere else. A gesture is never
  the only way.
- Undo in a toast rather than a confirmation, except for what cannot be undone.
- `inputMode`, `enterKeyHint`, `autocomplete` and `type` bring the right keyboard. Prefer a choice,
  a photo or the microphone to typing.
- `overscroll-behavior: contain` on scrolling areas; `user-select: none` on controls only.
- Say when the network is gone, keep what was typed, and send it when it returns.

## What the phone gives a View

Name each API in `uses`, ask for it on the tap that needs it, and design the refusal.

| Need | API |
| --- | --- |
| Voice | `getUserMedia({ audio: true })`, `MediaRecorder` |
| Photo, document | `<input type="file" accept="image/*" capture="environment">`, or `getUserMedia` for a live camera |
| Place | `navigator.geolocation` |
| Send to another application | `navigator.share` |
| Screen kept on | `navigator.wakeLock` |

- An iPhone asks for the microphone and the camera again at each launch, and stops a recording when
  the screen locks: keep the screen on while recording, save in pieces (IndexedDB), never at the end
  only.
- A View has no notifications, badge, push or service worker: they belong to Astrale's page.

## Check it

1. Open it at 390 x 844 and 360 x 640, touch emulated, light and dark, French and long labels.
2. Measure every control: none under 48 px. Look at a screenshot at arm's length: what to do must
   be obvious.
3. Do the main task with one thumb. Count the taps, and remove one.
4. Press Back from every screen. Open the keyboard on every form. Cut the network during a send.
5. Finish on a real iPhone and a real Android: an emulator shows neither the keyboard, the
   permissions nor the feel. If you have no phone, say it was not tried on one.
