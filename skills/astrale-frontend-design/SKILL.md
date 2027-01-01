---
name: astrale-frontend-design
description: "Design, implement, review, and refine focused product interfaces for Astrale Domain Views embedded in the Astrale GUI. Use when working on information architecture, layout, React or UI components, forms, lists, menus, dialogs, loading/empty/error/mutation states, perceived latency, prefetching, navigation, interaction polish, responsive behavior, mobile (phone) applications, accessibility, or interface copy in a Domain frontend."
---

# Astrale Frontend Design

A Domain View renders inside the Astrale GUI shell: a focused product interface, never a landing
page. Apply with the `astrale-domain` View guidance; reuse the host's visual language and the
project's primitives unless the task sets another direction.

For an application people will use on a phone, read `references/mobile.md` before the wireframe:
its screens are its own, not the desktop layout made narrower.

## Information architecture

Before writing UI code, sketch a high-level wireframe, mentally or in a temporary note: the primary
task, the sections and subsections, the links between them, their relative importance, what belongs
together, and the parent of every subsection.

## Layout and aesthetics

- No hero, presentation area, redundant page header or empty space before useful content.
- Task priority sets order, space and weight; each section is one logical unit; state and controls
  sit next to the content they affect.
- Few strong regions, clear hierarchy, compact spacing, consistent controls.
- Refused by default: a card per element, containers nested without a grouping need, cards lifting
  on hover, decorative gradients, pills, oversized metrics, ornamental animation or copy, cream or
  off-white backgrounds, italic accent words in headlines, numbered "01/02/03" section labels,
  monospace labels, pill-shaped buttons. Each visual device must encode structure, state, priority
  or affordance; hover only clarifies interaction and has a keyboard and touch equivalent.

## Interaction states

A flow is complete only when initial, loading, empty, ready, submitting, success, failure,
unauthorized and disabled states are modeled.

- Every control that starts a Kernel call (button, icon button, switch, checkbox, menu item, row
  action) must change visibly within 100 ms of the click: either apply the result optimistically
  (roll back with the error on failure) or show a pending indicator in the control, disabled until
  the call settles. A click with no visible change is a bug. Prefer optimistic for short,
  predictable, low-risk actions (toggle, rename, reversible delete); a pending indicator otherwise.
- Loading at the waiting scope only: inside the submitted button, or a layout-matching skeleton per
  section on first load. One indicator per action.
- No duplicate submission; input kept on failure; feedback next to the affected control.
- Creation shows its success and inserts the result where expected; focus moves only when it serves
  the next task. Deletion distinguishes reversible removal from destruction; confirm only when the
  consequence warrants it.
- Optimistic updates only when the result is predictable. On failure: roll back, show the failure,
  reconcile with the committed Kernel state.
- Dropdowns close on outside click and Escape, support keyboard navigation, expose the selected
  item and return focus to the trigger.
- Compose `@astrale-os/ui` menus as their parts expect: a `DropdownMenuLabel` sits inside a
  `DropdownMenuGroup`, with the items it names. Outside one, Base UI throws ("Base UI error #31")
  and the whole View fails to render.
- A styled native `<select>` keeps its arrow flush against the right border; `padding-right` does
  not move it.
- A list is read first: at rest, each row shows only what identifies it and its state; its actions
  appear on row hover and focus, or behind an Edit mode or an opened row, not as a control repeated
  on every row.
- Secondary actions (download, replace, delete) are icon buttons with an `aria-label` and a tooltip;
  a text label only for a form's or dialog's primary action. Several row action icons appear on row
  hover and `:focus-within`, and stay visible on touch devices.
- Dialogs, menus, forms and inline actions work by keyboard: visible focus, semantic controls,
  associated labels, announced status and errors.
- Long labels and values are layout cases: wrap when read, truncate only in fixed space with access
  to the full value, never over adjacent actions.
- Hover, disabled, pending, success and error states are distinct, never by color alone.

## Time values

- An instant (`2026-12-14T09:00:00.000Z`) is shown with `Intl.DateTimeFormat` in the user's locale
  and time zone.
- A date (`2026-12-14`) is a day, not a moment: never `new Date('2026-12-14')`, which is UTC
  midnight and shows the day before west of UTC. Format it with `timeZone: 'UTC'`, or from its
  year, month and day parts.
- A duration (integer milliseconds) is shown in readable units (`1 h 30 min`), never raw
  milliseconds.
- A date picker sends exactly `YYYY-MM-DD`; a date-time field sends a UTC instant in the exact form
  (`toISOString()`).

## Latency (`@astrale-os/shell-react`)

Kernel calls can take seconds. Use the Store before writing any cache or loader.

| Rule | Mechanism |
| --- | --- |
| Skeleton only while `data === undefined` | Keep content while `state` is `stale` or `refreshing` |
| Changing input keeps the old result | `useQuery(definition, input, { keepPrevious: true })`; render `previous?.data` dimmed; defer typed input |
| Independent sections load in parallel | One named Query per section |
| Dependent reads in one round trip | One Query with facets or `steps(…)`, never a parent-then-child waterfall |
| Identical reads are shared | Never cache by hand |
| Inactive tabs | Unmount: the Store keeps the result and refreshes it in the background on return |
| Prefetch the likely next step only | `Link` warms its target (`prefetch: 'intent'` by default); otherwise one `useQuery(next ? definition : null, input)` slot, never every row or tab |
| Reuse window | A read is reused for 30 s and never refreshes by itself: `refreshInterval` or `refresh()` for changes made elsewhere |

- A defined Mutation (`useMutation(definedMutation)`) is optimistic by default, only for
  `node.update` / `node.delete` of loaded nodes; a callable (`useMutation(classes.X.methods.y)`)
  is not. For a predictable action: `useOptimistic` in `startTransition`, `await run()`, and show
  a `rejected` Outcome's message in place. Never optimistic for payments or access.
- A callable that is done re-reads every Query; `useAction` is deprecated.
- A durable callable answers with its Execution at once: release the form and show progress in
  place.

## Navigation

- `defineNavigation`, `NavigationScope`, `urlAdapter()` (or an existing History API router); never a
  hand-written `popstate` store. Browser Back, Forward and deep links reach the View only with the
  host's `navigation.history` grant; without it, `memoryAdapter()`.
- Shareable state (record, tab, filters) lives in the URL; filter changes use `replace`.

## Copy

Keep only text that explains state or enables a decision or action, plus labels and accessibility
text; no introductions, repetition, obvious help, decorative copy, or descriptions restating a
heading or control. After implementation, a dedicated pass reads every visible string in context
and removes each one whose absence does not hurt understanding or action.

## Verification

A View that throws shows its error message in place of the page (the scaffold's router error
view); read it with `astrale view --snapshot` and fix the cause before anything else.

Run the real flows with representative, empty, long, loading and failing data: creation, deletion,
rollback, outside click and Escape, keyboard order, narrow layouts, visible feedback. On a
throttled network: tab returns, optimistic writes, waterfalls, Back. Then remove redundant cards,
effects, copy and space before useful content.
