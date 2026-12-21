# Development

The SDK (`astrale-domain`) builds, deploys and publishes; the `astrale` CLI owns instances,
installs, identities and live calls. Start from the scaffold and the installed SDK's public exports,
not remembered syntax. Sessions, tokens and endpoints come from the adapter and SDK session; never
build a parallel pipeline (issuer and redirect internals: `debugging.md`).

## Scaffold and dependencies

```sh
npx -y @astrale-os/create-astrale-domain@beta issues \
  --yes --adapter astrale --frontend react \
  --origin issues.example --dir issues --no-link
```

- Keep an existing scaffold's plumbing. Reproducible checks: an exact scaffolder/SDK/adapter cohort
  and the lockfile.
- An adapter release depends on one exact SDK version (`npm view @astrale-os/adapter-astrale@<version>
  dependencies`). Move the SDK and the adapter together, to the adapter release whose SDK is the
  one the project pins: a project resolving two SDK versions builds, but its deployment is refused
  as not admitted. `pnpm why @astrale-os/sdk` lists one version.
- Import only `@astrale-os/sdk/*` facades, never Kernel packages or private SDK paths. Depend on the
  chosen adapter only, not its transitive implementation adapter.
- Declare what source imports, and only that: packaging refuses a production dependency the
  Schema does not use. The first time source imports `zod`, add the exact version the pinned SDK
  names as its `zod` peer (`pnpm view @astrale-os/sdk@<pinned> peerDependencies.zod`); a second,
  structurally equal copy can fail compilation. The React scaffold already depends on
  `@astrale-os/shell-react`.
- The Domain folder is a pnpm workspace (root plus `frontend/`): add packages at its root with
  `-w`. A library only the frontend imports (`lucide-react`) is a dev dependency,
  `pnpm add -D -w <pkg>`: Vite bundles it and packaging ignores it.
- One `tsconfig.json` for Worker code, Views and tests: `lib` includes the DOM, `types` is
  `["node", "vitest/globals"]`, `skipLibCheck: false`. Never narrow `types` to `[]` nor split the
  project per runtime (Workers run with `nodejs_compat`; the SDK and Kernel already type-check their
  Worker-facing surface).

## Composition and owners

```text
schema/             business modules: classes, policies, functions, errors, types, states, core, views
functions/          Actions and Workflows
queries/            graph observations and their projections
mutations/          atomic graph changes
rules/              pure business decisions
integrations/       consumer-owned external contracts
providers/          environment-backed implementations
routes/             optional native HTTP-to-callable declarations
views/ and ui/      client orchestration and presentation
runtime.ts          integrations, providers, environment, initialize, functions
domain.ts           schema, runtime, frontend, optional routes, requirements
astrale.config.ts   defineProject: domain, environments, optional tests
```

- Only the layers that apply; curated `#` facades; one callable/Query/Mutation per file. No empty
  layers, no universal repository.

### Layout the linter checks

`pnpm lint:code` refuses a flat first draft. Start in this shape (a Domain with Devices assigned to
People, one View):

```text
schema/
  schema.ts                      defineSchema: imports the module facades, lists classes and views
  index.ts                       export { schema } from './schema.js'
  modules/asset/
    index.ts                     export { assigned_to, Device, Person } from './classes/index.js'
    classes/device.ts            one nodeClass; methods: { register: registerDeviceMethod, ... }
    classes/person.ts
    classes/assigned-to.ts       one edgeClass.directed
    classes/index.ts             named re-exports
    functions/register-device.ts one method({ ... }) declaration, referenced by the Class
    functions/assign-device.ts
    functions/index.ts
    __tests__/asset.test.ts
queries/device/device-list.ts    one defineQuery
queries/device/index.ts          export { deviceList } from './device-list.js'
queries/device/__tests__/device-list.test.ts
queries/index.ts                 export { deviceList } from './device/index.js'
mutations/device/...             same shape: one defineMutation per file, index.ts, __tests__/
functions/device/...             one defineAction per file ('Device.register'), index.ts, __tests__/
functions/index.ts               named re-exports; runtime.ts imports each from '#functions/<module>'
views/devices/device-list-page.tsx
views/devices/index.ts, views/devices/__tests__/, views/index.ts
frontend/src/routes/devices.tsx  imports '#views/devices'
```

| Rule | What it wants |
| --- | --- |
| `MOD-SUBMODULE` | No file directly under `queries/`, `mutations/`, `functions/`, `views/`... except `index.ts`: each lives in `<layer>/<module>/`. |
| `ROOT-FACADE`, `SCH-ONE-DECL` | Every `index.ts` names what it re-exports (`export { a } from`), never `export *`; a Schema leaf (`classes/x.ts`, `functions/x.ts`) exports exactly one declaration. |
| `SCH-SUBMODULE` | Only `schema/index.ts` and `schema/schema.ts` are flat; everything else is `schema/modules/<module>/<kind>/`, or a shared kind directory `schema/<kind>/` (`schema/constants/` holds values the whole Schema shares, such as the Domain icon), each behind its `index.ts`. |
| `NODE-INHERITED` | Never declare `name`, `description`, `createdAt`, `updatedAt`: extend `K.classes.Named`, `Descriptable`, `Timestamped`. |
| `TST-COLOCATED` | Each `<layer>/<module>/` and each Schema module has its own `__tests__/` with at least one test file: create it with the folder, not after the linter asks (a new `queries/deal/` comes with `queries/deal/__tests__/deal-list.test.ts`). |
| `FNC-ONE-IMPL` | runtime.ts registers each Action once, imported from its submodule (`#functions/<module>`); imported from `#functions`, the linter cannot tell its owner and gives a notice. |
| `IMP-LAYER-ALIAS` | Crossing a layer or a module goes through `#schema`, `#queries/<module>`, `#mutations/<module>`...; relative imports stay inside one module. |

- A Method is declared in `schema/modules/<module>/functions/<name>.ts` and referenced from the
  Class's `methods`; its Action is `functions/<module>/<name>.ts`, addressed `'<Class>.<method>'`.
- Runtime imports the aggregate Schema as a type; runtime-safe errors, values and StateMachines may
  be value imports; aggregate DSL declarations stay build-side.

```ts
// runtime.ts
import { defineRuntime, variable } from '@astrale-os/sdk/runtime'
import type { schema } from '#schema'

export default defineRuntime<typeof schema>()({
  integrations,
  // who backs each Integration, with its optional icon (integrations.md, Providers)
  providers: { weather: weatherProvider },
  // every secret and variable it reads, declared once (integrations.md, Environment)
  environment: { ...weatherEnvironment, SUPPORT_EMAIL: variable() },
  initialize(environment) {
    return { providers: { weather: createWeatherProvider(environment) } }
  },
  functions,
})

// domain.ts: schema as a value; runtime and frontend from their owners
import { defineDomain, requirements } from '@astrale-os/sdk/domain'
import { K } from '@astrale-os/sdk/schema'

export const domain = defineDomain({
  schema, runtime, frontend,
  requirements: requirements({
    roles: [
      { role: K.core.nodes['graph.reader'], members: [requirements.domain] },
      { role: K.core.nodes['graph.writer'], members: [requirements.domain] },
    ],
  }),
})
```

- Providers initialize once from the admitted environment. No Provider I/O at module scope; no
  handlers, authorization or deployment effects in composition roots.
- `requirements` is part of the Domain definition, not a `requirements/` layer. Schema dependencies
  pin definitions; the release's `roles` bind Kernel, dependency or own Roles to holders
  (`requirements.domain` is the installed Domain) and its `scopes` bound what the Domain does for
  callers (`roles.md`, `policies.md`, `authority.md`).

## defineProject and environments

```ts
// astrale.config.ts
import { astrale } from '@astrale-os/adapter-astrale'
import { defineProject } from '@astrale-os/sdk/project'
import { domain } from './domain.js'

export default defineProject({
  domain,
  environments: {
    development: {
      deployment: astrale({ secrets: '.env.dev', vars: { SUPPORT_EMAIL: 'dev@example.com' } }),
    },
    production: {
      deployment: astrale({ secrets: '.env.prod', vars: { SUPPORT_EMAIL: 'support@example.com' } }),
    },
  },
})
```

- An Environment = how to deploy + its secrets file and plain `vars`. A deploy never installs;
  `astrale domain install -i <instance>` chooses (`deployment.md`). `astrale({ instance:
  '<instance domain>' })` deploys on that instance's own Services instead of Admin's (a Dev
  instance; the origin must then sit under the instance's domain, such as `crm.lea.eu.astrale.ai`).
  `astrale()` refuses `signingIdentity`, `organization`; an Environment declaring `installation`
  is refused.
- It sets what the Runtime's `environment` declares: each required secret in its secrets file, each
  required variable without a default in `vars`. `deploy` and `publish` refuse it otherwise, before
  any effect (`deployment.md`, Secrets of a deployment).
- Every Environment deploys as the authenticated `astrale` CLI identity (`--as`); line ownership:
  `deployment.md`, Who owns a development instance.
- `entrypoints.runtime` only overrides the conventional Runtime file; never repeat Runtime or
  frontend in Project or adapter options.
- Each deployment gets a signing key generated at deploy: no key file; distinct from the CLI
  identity. Secrets files stay beside their config (or explicit paths), never in source.
- Run commands from the owning project directory: relative secret paths resolve there, not at a
  monorepo root.
- A shared Schema dependency change: deploy every affected Domain, then one grouped install
  (`migration.md`).

## Development loop

```sh
astrale auth login
astrale instance list --json
pnpm run deploy development                                   # prints the URL; installs nothing
astrale domain install <url> --allow-issuer-change -i <dev-instance>
```

- Adapter `astrale` (default): deploys on the Admin instance's Services through the CLI session
  (`astrale call --admin`), or on the instance's own Services with `instance`; no Cloudflare
  account. Another adapter only when the user needs that
  provider directly.
- No watch loop. Each changed build is a new preview at its own URL; installing it over the previous
  one is a same-line issuer change (`--allow-issuer-change`, or typing the origin at a terminal).
- `deploy` requires an explicit Environment. Iterate on a development instance you own
  (`deployment.md`), never on production.
- A failed build or deploy changes no instance. No local Kernel or tunnel needed.

## Verification and handoff

```sh
pnpm install && pnpm typecheck && pnpm test && pnpm lint:code && pnpm build
astrale get /:issues.example -i development --as operator --schema --json
astrale introspect /:issues.example -i development --as operator
```

- Typecheck/lint/build prove source boundaries, not installed behavior. Claim deployment success
  only after observing the served release (`/.well-known/astrale/release.json`), the installed Schema
  revision, and representative calls.
- Build and `--help` neither load runtime secrets nor initialize the project: observe readiness and
  one real invocation.
- Retain exact SDK/adapter/CLI versions and source/deployment revisions, not manifest ranges.
- Never hide files, weaken typechecking or forge SDK types to satisfy the linter; minimize a genuine
  SDK gap and report the exact diagnostic.
- Publishing a package: check emitted declarations and an isolated packed consumer (no leaked Kernel
  imports, private aliases or workspace overrides; `pnpm --ignore-workspace` outside the repo). Test
  operator scripts through their package command (argument forwarding).
