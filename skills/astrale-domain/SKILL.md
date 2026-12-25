---
name: astrale-domain
description: "Create, modify, test, migrate, or debug Astrale Domains: Schema, Policies, Action/Workflow runtime, scheduled jobs, integrations, Views, Datasets, and deployment. For a new Domain follow the phased workflow; for focused work load only the relevant references."
---

# Astrale Domain

Load only the references the task needs.

## Kernel boundary

- Authorization is the Kernel's: Schema Policies, the callable `auth` mode, and the Kernel Roles
  and scopes the release requests. Handlers run only admitted calls and never re-decide them.
- Writes go through the Domain's callables as `executor`; Class `create`/`update`/`delete` slots
  stay absent (`references/policies.md`).
- The Instance owner can take Root and rewrite any Node, Edge or Property of their graph, past every
  Policy. Graph data may decide what happens inside that Instance, not access to a resource the
  Domain manages outside it (an account shared by every Instance, another Instance's data) nor
  billing, credits, quotas or usage limits. The Domain's Runtime and Services, which run outside
  the Instance, decide those from their own storage (such as D1), keyed on the Kernel issuer the call
  proves (`kernel.issuer`): it identifies the Instance and stays the same when the Instance is
  renamed, unlike a slug or a name.
  For example, Integrations records in its own database which external connection belongs to which
  issuer, so a connection id rewritten in the graph opens nothing.
- The installed SDK's public exports and the current Domain source are authoritative for API
  syntax, over memory.

## Lint

`pnpm lint:code` checks layout, imports, Schema declarations and the Query, Mutation and Workflow
rules; these references do not repeat what it checks. Run it while you write, not only at the end.
Each diagnostic ends with a `help:` line, the fix to apply; `pnpm exec astrale-domain lint
--explain <ID>` prints the whole rule (Do, Do not, Why) and says whether the linter checks it or it
is guidance only, which you check yourself. A justified exception is a
`// astrale-disable-next-line <ID> -- <reason>` line, not a weaker type or a hidden file. These
references keep what no linter decides: modelling, authority, semantics, procedures and design.

## Intent router

| Task | Read |
| --- | --- |
| Scaffold, TypeScript, Environments, local test setup | `references/development.md` |
| Deploy, install, publish or yank a version, roll back, rotate a deployment's secret, own a development instance | `references/deployment.md` |
| Schema: vocabulary, Properties, Class/Edge choices, inheritance, keys, Edge lifetimes, Methods; always for Schema work | `references/schema.md` |
| An Action handler; Action vs Workflow vs no callable; calling another callable or Domain | `references/actions.md` |
| Read the graph: a Query, relations, `.reachable()`, pages, counts, limits, V6 → v7 | `references/queries.md` |
| Write the graph: a Mutation, guards, refusals, transitions | `references/mutations.md` |
| Whose authority a call uses (`executor`/`caller`, `.executor`/`.caller`), Identities, composition | `references/authority.md` |
| Files: blob Properties, `file()` input fields, upload receipts, `astrale call --file` | `references/files.md` |
| Several effects, a wait, a signal, a job at fixed times (`onSchedule`), runtime Schedules, pause, status; write, test, call, deploy or migrate a Workflow | `references/workflows.md` |
| An external API, an Integration/Provider, webhooks, side-effect and retry design | `references/integrations.md` |
| Reuse or depend on another Domain instead of modelling its vocabulary | `references/domains.md` |
| People who sign in: link a business record to their Shell account, create or invite accounts, declare Domain Roles and Teams, grant Roles, instance administrators | `references/users.md` |
| Secure a callable, View, client call or public endpoint; auth modes, Policies, Class rules, scopes | `references/policies.md` |
| Which Kernel Role an operation needs; which Roles a Domain declares or a person holds; bundles, granting | `references/roles.md` |
| The Domain's icon: sizes, artboards, layers, dark variant, accepted SVG | `references/icons.md` |
| Views, mounted UI, View access and resolution (and `astrale-frontend-design` for layout, interaction, copy) | `references/views.md` |
| Schema revision, data transition, backfill, breaking change (Root maintenance session), install follow-up, refused data, uninstall with data | `references/migration.md` |
| App startup, round trips, Query shape and cost, call-pattern latency | `references/performance.md` |
| Demo data: the Datasets under `tests/` | `references/datasets.md` |
| Tests, fixtures, demo flows, smoke scenarios | `references/testing.md` |
| A failing live Domain, issuer/discovery confusion, invocation routing, runtime drift | `references/debugging.md` |
| Code or an instance still on a previous model (a deprecated SDK API, legacy `requirements`); an upgrade across a breaking change | The migration section of the target guide (`references/users.md` › Migrating from the subclass model, `references/policies.md` › Migrating from the legacy requirements); for a deprecated SDK API, the installed SDK's `docs/legacy/` (`node_modules/@astrale-os/sdk/docs/legacy/`). Never start new work from a legacy guide |

## New Domain

Follow the applicable phases in order; load a reference when its phase begins.

1. **Foundation**: inspect the workspace. Without a public scaffold, read `references/development.md`
   (`references/domains.md` only to decide whether to reuse a native Domain). A workspace already
   declaring the SDK, deployment adapter, Domain definition and Runtime keeps that plumbing.
2. **Schema**: `references/schema.md`; for people who sign in, Roles and Teams, `references/users.md`
   before inventing identity or onboarding vocabulary.
   Give every Property and callable field the most precise type for its value, not text by
   default: a moment is `schema.values.instant`, a calendar day `schema.values.date`, a length of
   time `schema.values.duration` (`references/schema.md`, Properties).
3. **Callables**: `references/actions.md`, `references/authority.md`, `references/policies.md`,
   `references/roles.md`, then `references/queries.md` and `references/mutations.md`;
   `references/workflows.md` for several effects or a wait; `references/integrations.md` for an
   external system.
4. **Views**: when the Domain owns a browser surface, `references/views.md`. Views are Schema
   declarations owned by their Domain; a Node screen is an internal route of its frontend.
   Prefer sorting, filtering and searching a list in its Query, on the server, rather than in the
   browser, and paging long tables with `.page({ max })`; the sort can follow the column the user
   picks, since the Query is built from its input.
5. **Demo data**: for a meaningful sample graph, a small Dataset under `tests/`, referenced from
   `astrale.config.ts` (`references/datasets.md`). None for an API-only Domain or a focused edit.
6. **Completion**: `references/testing.md`. Exercise each delivered public callable with
   representative success and refusal inputs; run tests, typecheck, lint and build. Verify packaging
   when delivering a package, and live behavior when claiming deployment or integration success.

`references/migration.md`, `references/performance.md` and `references/debugging.md` only when the
Domain's lifecycle or the current problem calls for them.

## Always

1. Inspect the current repo or scaffold before trusting API syntax from memory.
2. Live behavior: prove the deployed, installed and running path (`references/debugging.md`) before
   treating a source edit as effective.
3. A Schema change affecting existing Datasets keeps them valid and representative in the same
   change (`references/datasets.md`).
4. A problem that blocks, costs significant time or forces an unsatisfactory workaround and points
   to Astrale rather than the Domain: report it with `astrale issue` (`astrale-cli` skill).
