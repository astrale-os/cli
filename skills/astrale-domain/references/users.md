# Accounts, groups and roles

Read when a Domain has people who sign in, creates or invites their accounts, groups them into teams,
or decides what they may do. Shell owns every person's account and the shared groups; the Kernel owns
composition and Roles; your Domain owns its business record, its Roles and its business groupings.

## The model

- **One account per person.** Shell `User` is the account and Shell `Group` a set of accounts and
  groups. Both are Shell Classes your Domain does not extend; only Shell methods write them.
- **Authority comes only from Roles.** A Role is a Kernel Identity (`K.classes.Role`): whoever
  extends it, directly or through groups at any depth, holds what it holds. `extends_with` is the
  only composition: account → group, group → group, account or group → Role. Every Kernel Role and
  what it admits: `roles.md`.
- **Your Domain links, it does not inherit.** Its record of a person (an Employee) is an ordinary
  Class linked to the account by its own Edge, and its Policies test its own Roles.
- **Profiles.** An administrator gives a person one of two Shell profiles: `workspace.member`
  (opens the workspace, reads every person's and group's profile) or `workspace.admin` (also manages
  accounts, groups, Roles and Domains, and grants every Shell Role). There is no guest profile:
  whoever only opens the Views it is given holds Kernel `reader` and a `view_access` to each.
- **Atomic Shell Roles** a release may ask for: `user.reader`, `user.writer`, `group.reader`,
  `group.writer`, `directory.provisioner`, `service-account.admin`, `user-profile.reader`,
  `group-profile.reader` and `os.viewer`. `user-profile.self-writer` lets a person change their own name and picture; an
  administrator grants it to `workspace.member` or leaves it off.
- **Directory.** An external directory (Entra ID through WorkOS) may provide accounts and groups.
  It writes no Role and no business record, and your Domain code is the same with or without it.
- **The signed-in person's id.** The account is the Identity the person signs in with, so its
  NodeId is the one to link (an owner, an assignee): in a View, `useSelf().id` from
  `@astrale-os/shell-react`; in an Action, `caller.identity` of its context; from the CLI,
  `astrale get @self -i <domain> --json` (its `id`), and `@self` in a call param
  (`astrale call <path> owner=@self -i <domain>`).

## Prerequisites

- The instance's Shell declares the `Role` Class and the `workspace.*` Core Roles. An instance on
  the subclass model is upgraded first (Migrating from the subclass model, below).
- `requirements` from `@astrale-os/sdk/domain` takes `roles` and `scopes` (the SDK's
  `docs/requirements.md`).
- Check the installed Shell callables with `astrale introspect` before calling them.
- The Shell's Schema is the npm package `@astrale-domains/shell`, from its `latest` tag:
  `pnpm add -w @astrale-domains/shell@latest`. Declare it in `dependencies: { shell: ShellSchema }` and reference
  `S.classes.User` from an Edge end.
- That package must describe the Shell the instance runs. Typecheck, lint, tests and build all pass
  against another version; the Views then fail when they read a User (`has no value for
  kernel.astrale.ai:class.Named.property.name`). Compare the two revisions before the first deploy:

  ```sh
  astrale introspect /:shell.astrale.ai -i <domain>   # `revision` is the installed Shell
  pnpm exec bun -e "import { ShellSchema } from '@astrale-domains/shell'; import { schema } from '@astrale-os/sdk/schema'; console.log(schema.resolve(ShellSchema).revision)"
  ```

  When they differ, install the package version whose revision matches, or have the instance's Shell
  updated first.

## Wire a Domain

| Rule | What your Domain does |
| --- | --- |
| P1 | The business record is a Class of the Domain, not an Identity. A Domain Edge links it to `S.classes.User`. |
| P2 | "It is me": the record points to the subject through that Edge. |
| P3 | Its Roles are Core nodes of its own final `Role` Class, which declares its own read. Policies test them with `check(hasRole, ref(role))`, at any depth. |
| P4 | It creates accounts with `S.User.create`, invites with `S.Invitation.send`, deactivates with `S.User.deactivate`. Its release asks for `user.writer`. |
| P5 | A business grouping that confers rights (a Team) is an Identity of the Domain. Its members are Shell accounts or groups; it holds Roles and carries business Edges. |
| P6 | Every composition the Domain ships (a Team holding a Role, the Domain or a dependency's Identity holding one of its Roles, its Team holding a dependency's Role) is a binding of its release, never a Core Edge and never a bootstrap function. |
| P7 | Its release names Shell `workspace.admin` granter of each of its Roles: an administrator grants them from the Shell Roles screen and installs Domains that ask for them. |

Each Domain declares its own `hasRole`: `check()` accepts only local Policies, so Shell's `hasRole`
cannot be checked from your Schema. A Core Edge toward a Role is refused too (`DV_CORE_EDGE_CLASS`:
`extends_with` is a Kernel Class), which is why P6 compositions are release bindings: the Kernel
projects the same `extends_with` at install.

This combined example stands for separate Schema owner files; imports between them are abbreviated.

```ts
import { S, ShellSchema } from '@astrale-domains/shell'
import type { NamedPolicy, NodeClass, Policy } from '@astrale-os/sdk/schema'
import {
  K,
  KernelSchema,
  classIcon,
  core,
  defineSchema,
  edgeClass,
  fullMatch,
  method,
  nodeClass,
  policy,
} from '@astrale-os/sdk/schema'
import { IdCard, ShieldCheck, Users } from '@astrale-os/sdk/schema/icons'
import { z } from 'zod'

// schema/policies/has-role.ts: the Kernel meaning, declared locally.
export const hasRole = policy({
  description: 'The caller holds this Role: it is the Role or extends it, at any depth.',
  input: { object: K.classes.Role },
  match: ({ input, sameNode, subject }) => sameNode(subject, input.object),
})

// schema/modules/role/classes/role.ts: final; a Class inherits no Policy, so it declares its read.
export const Role = nodeClass({
  icon: classIcon.lucide(ShieldCheck),
  inheritance: 'final',
  abstract: false,
  description: 'A Role the Employees Domain declares.',
  extends: [K.classes.Role],
  policies: {
    read: ({ anyOf, check, ref, self }) =>
      anyOf(check(hasRole, ref(K.core.nodes['authority.reader'].ref)), check(hasRole, self)),
    traverse: true, // every caller learns that each Role exists, as for Kernel Roles
  },
})

const role = (name: string) =>
  core.node((): NodeClass => Role, { [K.classes.Named.properties.name.key]: name })

export const roles = {
  administrator: role('administrator'),
  reader: role('reader'),
  'worker.operator': role('worker.operator'),
}

// schema/modules/employee/classes/employee.ts: the business record, not an Identity.
export const Employee = nodeClass({
  icon: classIcon.lucide(IdCard),
  extends: [K.classes.Named, K.classes.Timestamped],
  properties: {
    // z.string().email() fails the build: a format is a fullMatch I-Regexp (schema.md, Properties)
    email: z.string().max(254).check(fullMatch('[^@ ]+@[^@ ]+\\.[^@ ]+')),
    employeeNumber: z.string().min(1),
  },
  policies: {
    read: ({ anyOf, check, ref, self }) =>
      anyOf(check(hasRole, ref(roles.reader)), check(signsInAsEmployee, { employee: self })),
    // The same rule: `true` would tell every caller that each Employee exists.
    traverse: ({ anyOf, check, ref, self }) =>
      anyOf(check(hasRole, ref(roles.reader)), check(signsInAsEmployee, { employee: self })),
  },
})

// schema/modules/employee/policies/is-account.ts: an Edge Policy on the end `account`.
// Typed `Policy`, it is checked on `self`, the Edge.
export const isAccount: Policy = policy({
  description: 'The caller is the Shell account this Edge links.',
  input: { target: S.classes.User },
  match: ({ input, sameNode, subject }) => sameNode(subject, input.target),
})

// schema/modules/employee/classes/holds-account.ts: deleting the account keeps the record.
export const holds_account = edgeClass.directed({
  inheritance: 'final',
  abstract: false,
  description: 'The Shell account this Employee signs in with.',
  source: { as: 'employee', accepts: [Employee], outgoing: '0..1', onDelete: 'detach' },
  target: { as: 'account', accepts: [S.classes.User], incoming: '0..1', onDelete: 'detach' },
  policies: {
    read: ({ anyOf, check, ref, self }) =>
      anyOf(check(hasRole, ref(roles.reader)), check(isAccount, self)),
    traverse: ({ anyOf, check, ref, self }) =>
      anyOf(check(hasRole, ref(roles.reader)), check(isAccount, self)),
  },
})

// schema/modules/employee/policies/signs-in-as-employee.ts: "it is me".
export const signsInAsEmployee: NamedPolicy<'employee'> = policy({
  description: 'The caller is the Shell account this Employee holds.',
  input: { employee: () => Employee },
  match: ({ edge, input, subject }) =>
    edge(holds_account, { employee: input.employee, account: subject }),
})

// schema/modules/team/policies/belongs-to-team.ts
export const belongsToTeam: NamedPolicy<'team'> = policy({
  description: 'The caller is this Team or belongs to it, at any depth.',
  input: { team: () => Team },
  match: ({ input, sameNode, subject }) => sameNode(subject, input.team),
})

// schema/modules/team/classes/team.ts: a business grouping that holds Roles.
export const Team = nodeClass({
  icon: classIcon.lucide(Users),
  extends: [K.classes.Identity, K.classes.Named, K.classes.Descriptable, K.classes.Timestamped],
  policies: {
    read: ({ check, ref }) => check(hasRole, ref(roles.reader)),
    // Whoever reads also traverses. Shell walks memberships as `authority.reader` to protect a group
    // that holds a Role, and its administrators hold it too; a member reaches the Views of its Team.
    traverse: ({ anyOf, check, ref, self }) =>
      anyOf(
        check(hasRole, ref(K.core.nodes['authority.reader'].ref)),
        check(belongsToTeam, { team: self }),
      ),
  },
  methods: {
    setMembership: method({
      description: 'Add a Shell account or group to this Team, or remove it.',
      auth: 'authorized',
      input: z.strictObject({ member: z.string().min(1), held: z.boolean() }), // NodeId
      output: z.object({}),
      policy: ({ check, ref }) => check(hasRole, ref(S.core.nodes['workspace.admin'].ref)),
    }),
  },
})

const team = (name: string) =>
  core.node((): NodeClass => Team, { [K.classes.Named.properties.name.key]: name })

export const teams = { it: team('it'), sales: team('sales'), workers: team('workers') }

// schema/schema.ts
export const schema = defineSchema('employees.example', {
  name: 'Employees',
  dependencies: { kernel: KernelSchema, shell: ShellSchema },
  classes: { Employee, holds_account, Team, Role },
  policies: { belongsToTeam, hasRole, isAccount, signsInAsEmployee },
  core: { nodes: { ...roles, ...teams } },
})
```

- Test a Role with a fixed `ref`: the composition includes the caller itself, so an input Role would
  admit anyone who passes their own id. Combine a Role with a business fact as two checks:
  `allOf(check(hasRole, ref(roles['worker.operator'])), check(coversAgency, input.agency))`, where
  `coversAgency` is one Edge from `subject`. The subject already covers its Teams and groups; never
  walk `extends_with` by hand (see `policies.md`).
- `Team.setMembership` writes or deletes `member -[extends_with]-> team` with an `executor` Mutation: the
  Domain owns the Team Class. Guard it with an administrator check, since the Kernel admits any write
  the Team's owner makes. An administrator adds a provided Shell group (`Sales`) to a Team this
  way, and its members follow the directory.
- Keep a Team traversable by Kernel `authority.reader` and by its members. Otherwise Shell cannot see
  that a group in the Team holds a Role, and a `group.writer` could add themselves to it.
- A Shell administrator reads your data only through your Roles: declare `read` on every Class
  whose nodes are not for every holder of Kernel `reader`.

## Release

```ts
// domain.ts
import { defineDomain, requirements } from '@astrale-os/sdk/domain'
import { K, schema as language } from '@astrale-os/sdk/schema'

import { schema } from '#schema'
import runtime from './runtime.js'

export const domain = defineDomain({
  schema,
  runtime,
  requirements: requirements({
    roles: [
      // The installed Domain: its own Queries and Mutations, and the Shell account methods (P4).
      { role: K.core.nodes['graph.reader'], members: [requirements.domain] },
      { role: K.core.nodes['graph.writer'], members: [requirements.domain] },
      { role: language.resolve(schema).dependencies.shell.core.nodes['user.writer'], members: [requirements.domain] },
      // Any Query of the Domain that reads or lists accounts.
      { role: language.resolve(schema).dependencies.shell.core.nodes['user.reader'], members: [requirements.domain] },
      // Its Roles: the Team matrix (P6) and Shell admin as granter (P7).
      {
        role: language.resolve(schema).core.nodes.administrator,
        members: [language.resolve(schema).core.nodes.it],
        granters: [language.resolve(schema).dependencies.shell.core.nodes['workspace.admin']],
      },
      {
        role: language.resolve(schema).core.nodes.reader,
        members: [language.resolve(schema).core.nodes.it, language.resolve(schema).core.nodes.sales],
        granters: [language.resolve(schema).dependencies.shell.core.nodes['workspace.admin']],
      },
      {
        role: language.resolve(schema).core.nodes['worker.operator'],
        members: [language.resolve(schema).core.nodes.sales],
        granters: [language.resolve(schema).dependencies.shell.core.nodes['workspace.admin']],
      },
    ],
    scopes: [
      { on: language.resolve(schema).dependencies.shell.classes.User.static.methods.create, operations: ['call'] },
      { on: language.resolve(schema).dependencies.shell.classes.Invitation.static.methods.send, operations: ['call'] },
      { on: language.resolve(schema).dependencies.shell.classes.User.methods.deactivate, operations: ['call'] },
      { on: language.resolve(schema).dependencies.shell.classes.User.methods.reactivate, operations: ['call'] },
    ],
  }),
})
```

- `domain.ts` neither imports `@astrale-domains/shell` nor declares constants: the linter refuses both
  (`ROOT-COMPOSE`). Reach Shell through `language.resolve(schema).dependencies.shell`, inline.
- `user.writer` is installable because Shell `workspace.admin` is its granter: the installer must
  be able to grant every Role the release asks for (`roles.md`, Installing). Ask `user.reader`
  as soon as the Domain reads accounts, even to list people in a select: without it the View fails
  with `shell.astrale.ai:class.User … may not be read`, which names no Role, while typecheck, lint,
  tests and build pass. `user-profile.reader` does not cover the account.
- Below, `own` is short for `language.resolve(schema).core.nodes`. Your Team may hold a dependency's
  Role (`{ role: agencies.core.nodes.reader, members: [own.it] }`),
  and a dependent Domain may name your Team member of its own Roles
  (`{ role: own.reader, members: [employees.core.nodes.it] }`). A holder is the Domain, one of its
  own Core Identities, or a Core Identity of a Domain in its dependency closure, the last only
  toward your own Roles (`A Core Identity of a dependency holds only the Domain's own Roles.`), so no
  two Domains ever declare the same membership; anything else refuses the release.
- Release bindings are projected again at each install: a membership removed by hand comes back.

## Processes

Creating an account, linking the record and inviting are three effects: write them as a durable
Workflow (`execution: { durable: true }` on the method, see `workflows.md`).

```ts
// functions/employee/activate.ts
export const activate = defineWorkflow<typeof schema>()(
  'Employee.activate',
  async ({ domain, self, step }) => {
    const { User, Invitation } = domain.dependencies.shell.classes
    const employee = await step.query(
      'read-employee',
      employeeContact,
      { employee: self },
      { as: 'executor' },
    )
    // Idempotent on the email: returns the existing account, invited or directory-provided.
    const { user } = await step.call(
      'create-account',
      User.static.methods.create,
      { email: employee.email, name: employee.name },
      { as: 'executor' },
    )
    await step.mutate('link-account', linkAccount, { employee: self, account: user }, { as: 'executor' })
    // extends_with → Team workers
    await step.mutate('join-workers', joinWorkersTeam, { account: user }, { as: 'executor' })
    await step.call('invite', Invitation.static.methods.send, { user }, { as: 'executor' })
    return { user }
  },
)
```

- `User.create({ email, name, givenName?, familyName? })` answers `{ user, created }`; `user` is the
  account's `@<NodeId>` Path, accepted as is by `Invitation.send`. Convert it where a Mutation takes a
  NodeId. Another account holding the email answers `USER_EMAIL_TAKEN`.
- `Invitation.send({ user })` is durable: it records an `Invitation`, has Admin email the account,
  and ends `accepted`, `cancelled` or `expired`. An account has at most one pending invitation; a
  new one to the same email resends it. It grants nothing: the person holds what the Domain's Teams
  give and the profile an administrator grants. A deactivated account is refused (`USER_SUSPENDED`),
  so is one without an email (`USER_EMAIL_INVALID`). At the first sign-in, Admin binds the verified
  login to the account of that email; the Domain registers nothing.
- Deactivate on archive and reactivate on return:
  `call(domain.dependencies.shell.classes.User.methods.deactivate, accountId, {}, { as: 'executor' })`, and
  `methods.reactivate` the same way. A frozen account can no longer sign in. Only an administrator
  changes an administrator's account (`USER_ADMINISTRATOR_PROTECTED`), and the last active
  administrator stays (`USER_LAST_ADMINISTRATOR`). Teams and the record stay.
- A record that never signs in (a client organization) has no account, no Role and no Identity.

## With or without a directory

A Domain does not know whether a directory runs. `User.create` returns the account the
directory already provided, and the directory adopts a local account of the same email: the
same activation works in both cases. The directory decides no business record: the Domain's process
creates it. To follow the directory's organization, an admin makes a provided Shell group a member of
a Team. The name and email of a provided account change only in the directory
(`USER_DIRECTORY_MANAGED`); keep business facts on your record.

## Do not

- Extend `S.classes.User` or `S.classes.Group`, or create a second account for a person.
- Make the business record, or a record that never signs in, an Identity or a Role holder.
- Write memberships from a bootstrap, `initialize` or migration function, or as Core Edges: declare
  them in the release (P6).
- Write `extends_with` toward Shell Roles or Shell groups yourself: you neither own nor grant them
  (`roles.md`). Shell groups change only through `Group.assignMember`/`unassignMember`, by
  `group.writer`, and a group that holds a Role only by an administrator (`GROUP_ROLE_PROTECTED`).
  Even an administrator cannot withdraw a member or delete a group when that leaves no active
  administrator (`ROLE_LAST_ADMINISTRATOR`) or ends their own administration
  (`ROLE_OWN_ADMINISTRATION`); a directory's changes to the groups it provides are exempt.
- Check Shell's `hasRole`, or walk `extends_with` by hand: `subject` is already the composition.
- Register a login onto an account, or treat your record's email as the login.

## Limits

- `user.writer` covers the whole instance: a compromised Domain could deactivate any ordinary
  account. Administrators' accounts are protected.
- Every holder of Kernel `reader` reads every Class that declares no `read` Policy. A View is a
  door: its Domain's Policies still guard its data.
- The Kernel admits a membership on the owner's word alone: whoever writes into your Team gets its
  Roles. Keep Team writes behind an admin check.
- A holder of a Role's revocation can delete a membership the release projected; it returns at the
  next install.

## Inspect and exercise the installed surface

Use an authorized operator and IDs from the same instance:

```sh
astrale introspect /:shell.astrale.ai:class.User:create -i acme.eu.astrale.ai --as operator
astrale call /:shell.astrale.ai:class.User:create \
  email=alice@example.com name="Alice Martin" -i acme.eu.astrale.ai --as operator
astrale call /:shell.astrale.ai:class.Invitation:send \
  user=@user-id -i acme.eu.astrale.ai --as operator
```

To try a Domain as several people without inviting anyone, create test people: `User.createTest`
(`{ name, givenName?, familyName?, attributes? }`, by a holder of `user.writer`) returns
`{ user, email }`. It is a `User` with `test: true`, fixed at creation: no one signs in to it, and it
takes Roles, groups and your Edges like any account. The owner of the instance opens a View as one
with `astrale view <origin> --as-owner -i <domain>`, whose picker lists the instance's Users.

Verify the same account before and after sign-in, its `holds_account` Edge, and a real allowed and
refused business call for a holder and a non-holder of each Role. Root success proves nothing about a
user's access.

## Migrating from the subclass model

Domains on the subclass model extend `Shell.User` and `Shell.Group`, maintain `member_of_group`
and write memberships from bootstrap functions. Shell 0.6.0 makes `User` and `Group` final and no
longer carries that model nor its account migrations. Each Domain moves to the model above in a release of its own, by the table below.

| Subclass model | Roles model |
| --- | --- |
| `User`/`Group` subclasses in the Domain | Business record + `holds_account`; a Team Identity; a Domain `Role` |
| `member_of_group` | `extends_with` |
| Core groups "Administrators", "Members" | `workspace.admin`, `workspace.member`; each group is a member of its profile Role |
| Core groups "View only", "Applications" | Kernel `reader` and the Views given by `view_access`; the Domain's Roles, by release |
| `creationKey`, `claimedEmail`, `claimedName` | Unique `email`, `name` |
| `User.recordProfile` at each sign-in | `User.updateProfile` by the account holder |
| `User.invite({ user, email })` | `Invitation.send({ user })` |
| `listEntrypoints`, `assignViews` | A Query of the visitor's composition; a Mutation on Kernel `view_access` |
| `belongsToGroup`, `administersShellClass`, `ownsClass`, `usesFunction` | `check(hasRole, ref(role))` on Shell or Domain Roles |
| `holdsIdentity` (`extends_with` walks), `administrates`/`reads`/`operates` Edges | `check(hasRole, ref(role))` |
| Self Policy on the subclass, Shell traversal Policies, registration Functions | Removed: `signsInAsEmployee`, Shell `traverse: true` |
| Bootstrap membership matrix, `Role.setMembership`, `assignMember` calls | Release bindings (P6, P7); `extends_with` written by its owner |
| `requirements({ functions, classes, authority, core })` | `requirements({ roles, scopes })` |

Move a Domain in this order: declare `Role`, `hasRole` and the Core Roles and Teams; switch the
release to Roles and scopes; add the record Class and `holds_account`; link each person's record to
their account. Switching a release to Roles and scopes revokes every capability of its legacy shape,
so declare everything the Domain still uses.

A subclass account is the node its person signs in to: deleting it, or the subclass, cuts that
login. Plan how logins move before dropping the subclasses, and raise it with `astrale issue` when no
installed callable covers it.
