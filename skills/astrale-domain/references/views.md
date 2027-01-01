# Views

The Schema names a View; the Domain's `defineFrontend` owns its URL, document and handshake; the
React host owns the session.

## Domain Views and internal routing

- A View belongs to its Domain. The Shell opens it by path (`/:<origin>:view.<name>`) or as the
  Domain entrypoint, never for a Class or a node. `view({ description? })` names no Class.
- A screen about one node is an internal route of the Domain frontend (`/issues/$issue`): read the
  node from the router (`useParams`, `useSearch`) and pass it to the Query. The Shell hands a View no
  node and cannot tell which View renders a node.
- Same Domain: link with the router. Another Domain:
  `openView({ view: '/:<origin>:view.<name>' })` (or its entrypoint); it routes internally; never
  pass it a node.
- The handshake's `targetNodeId` is always the Domain path: never branch on it.

## Declare the surface

```ts
// schema/schema.ts
export const schema = defineSchema('work.example', {
  name: 'Work',
  entrypoint: 'application',
  views: { application: view({}) },
})

// domain.ts
import { defineFrontend, vite } from '@astrale-os/sdk/view'
import { schema } from '#schema'

export const frontend = defineFrontend({
  schema,
  source: vite(),
  routes: { application: { path: '/application', handshake: 'shell' } },
})
```

- Every Schema declares `name` and at most one `entrypoint` View, projected into the graph (Domain
  Node `name`, an `entrypoint` Edge). The Shell lists Domains with an entrypoint only.
  `defineFrontend` takes no `entrypoint`.
- A View Node carries its placement (URL, handshake). Reading a View Node or an `entrypoint` Edge
  needs the Kernel Role `view.reader` (in `view.manager`, which no Shell profile holds), or a
  `view_access` Edge to that View: the Shell opens and lists only the Views its caller reads.
- `mobile` says whether the frontend is made for phones: `{ icon, background, uses }`, or `false`.
  Astrale puts forward and installs the first, greys the second. Design it with
  `astrale-frontend-design` (`references/mobile.md`).
- `handshake: 'shell'`: host-provided session and client. `none`: standalone public documents. A
  View has no callable auth mode; its reads and calls keep their own authorization.
- `frontend/`: browser entry, router, styles. `views/`: SDK hooks, screen orchestration. `ui/`:
  presentation; leaf UI receives values and callbacks, never credentials or a Kernel client.
- The React scaffold starts there: `application` with `handshake: 'shell'`, `main.tsx` wrapping the
  router in `<Astrale>` and `<DomainProvider schema>`, and `vite.config.ts` resolving every package
  `#` import (`#queries/<module>`, `#views/<screen>`) for the browser build. Keep them.
- The SDK's Cloudflare adapter manages caching of the frontends it serves; standalone Workers do
  not inherit it. Long-lived caching only for files the build marks content-addressed (never a
  filename regex); never for HTML, API/auth or cookie-bearing responses; keep `private`/`no-store`.

## React Shell and authentication

- `@astrale-os/shell-react` owns React session and hooks; the SDK's `view` facade owns build
  declarations only. Declare the packages the frontend imports.
- `<Astrale>`: sandboxed child handshake, loading/error boundaries. `<DomainProvider schema>` wraps
  projected Query/Mutation hooks; keep the application's router.
- `useSelf()`: the caller's identity, synchronous, no read. `useUser()`: reads the User node and may
  suspend; only for profile properties.
- `useDomain(schema)`: binds synchronously, asks the Kernel nothing, one binding per origin and
  revision per client. Pass its callables to `useMutation`; never rebuild method keys, forge bound
  nodes or resolve a client per component.
- A frontend compiled against another Schema revision than the installed one fails at its first
  request the Kernel refuses; fix the deployment coherence, not the binding.
- `useMutation(callable)` calls one declared Function or Method (Action or Workflow); `run(...)`
  resolves to an Outcome: `{ kind: 'done', value }`, or `{ kind: 'rejected', rejection }` for a
  declared error (`rejection.code`, `.family`, `.message`, `.details`). Any other failure throws and sets
  `error`. After a `done` call every Query re-reads. `useAction` is deprecated.
- Instance Method: `classes.<Class>.methods.<name>`, `run(receiver, input)`; the receiver is
  `{ id }` or a row a Query returned. Static Method: `classes.<Class>.static.methods.<name>`, and a
  Function: `functions.<name>`; both `run(input)`.

```tsx
// frontend/src/main.tsx
import { Astrale, DomainProvider } from '@astrale-os/shell-react'
import { RouterProvider } from '@tanstack/react-router'
import { createRoot } from 'react-dom/client'
import { schema } from '#schema'
import { router } from './router'

createRoot(document.getElementById('root')!).render(
  <Astrale>
    <DomainProvider schema={schema}>
      <RouterProvider router={router} />
    </DomainProvider>
  </Astrale>,
)

// views/issue/use-issue-actions.ts: Issue.close is an instance Method, Issue.open a static one
import { useDomain, useMutation } from '@astrale-os/shell-react'
import type { NodeId } from '@astrale-os/sdk/graph/node'
import { schema } from '#schema'

export function useIssueActions() {
  const { classes } = useDomain(schema).domain
  const open = useMutation(classes.Issue.static.methods.open)
  const close = useMutation(classes.Issue.methods.close)
  return {
    open: (title: string) => open.run({ title }),
    close: async (id: NodeId) => {
      const outcome = await close.run({ id }, {})
      // A declared error is a value: show its message next to the row, keep the input.
      return outcome.kind === 'rejected' ? outcome.rejection.message : undefined
    },
    pending: open.pending || close.pending,
    error: open.error ?? close.error,
  }
}
```

- The host authenticates and supplies the child session through the handshake. No root keys,
  long-lived tokens, second login or anonymous fallback in a View.
- The raw Service URL is not an authenticated mounted View: test through the CLI/Studio host.
  Registration and business membership on the instance are separate from local identity storage.
- A frontend Policy probe or disabled button is presentation; Kernel admission decides.

## Read, mutate, and refresh

| Contract | Use |
| --- | --- |
| Graph records, filtered per candidate by Class `read`/`traverse` Policies | Direct Query with the supplied session (caller holds `graph.reader`); Policy judges the caller |
| A Class read for the user through the Domain's own scope | Direct Query with the Domain as executor: both hold `graph.reader`; the Domain owns the Class, holds its `read`/`traverse` scopes, or itself passes the rule; the rule still judges the user |
| Calculated, aggregated, redacted or graph-independent stable result | Function with explicit callable admission (Action or Workflow) |

The host owns session selection, exchange and refresh (`authority.md`, `policies.md`,
`debugging.md`).

- An instance `run` takes `{ id: NodeId }` or the queried row: no second Class read, no fabricated
  `BoundNode`.
- Optimistic UI proves no persistence and must recover on refusal.
- Distinguish loading, empty, missing routed record, auth failure, expected error, pending
  mutation; keep editable input on failure; show actionable refusal details, not transport
  internals.
- No IDs, digests, SHAs or Paths in product labels or fallback text.
- Instants, dates and durations are formatted for the user, never shown raw or parsed as local
  dates (Time values in `astrale-frontend-design`).

## Use Astrale UI

`astrale-frontend-design` for layout and interaction. `@astrale-os/ui` controls and patterns first;
custom UI only for product-specific presentation.

```sh
# in the frontend project; inspect existing setup first
astrale ui search "searchable table with row actions" --json
astrale ui init --preset astrale
astrale ui add pattern/date-picker/range
astrale ui doctor
```

- Search results carry exact demo code and a `packageImport` or add command: read them and the
  installed exports before inventing a wrapper, API or CSS convention.
- The Shell draws its theme on the root element of the View (the `dark` class and `color-scheme`).
  Write every color with a token (`bg-background` of Astrale UI, or those of the scaffold's
  `styles.css`): a fixed `bg-stone-950` or `text-white` stays dark in a light Shell. Look at the
  View in both themes.
- Primitives stay package imports; added patterns/themes are consumer-owned source. Preserve the UI
  lock and local edits; never reinitialize a configured frontend.

## Inspect and exercise the real View

```sh
astrale instance list --bookmarked --json
astrale identity list --json
astrale get @self -i acme.eu.astrale.ai --as alice --json
astrale introspect /:issues.example:class.Issue:close -i acme.eu.astrale.ai --as alice
astrale view /:issues.example:view.application -i acme.eu.astrale.ai --as alice
astrale view issues.example --list -i acme.eu.astrale.ai --as alice
astrale logs -i acme.eu.astrale.ai --as alice --topic-prefix function. --limit 20
astrale view --sessions
astrale view --close <session-id>
```

- Explicit instance and identity; repeat with a second registered Identity for access contrasts.
  Root success is not Policy proof.
- Check real records, navigation, keyboard, narrow layout, console errors and one refusal. Local
  mocks are not installed-View evidence; never keep credentials in proof files.
