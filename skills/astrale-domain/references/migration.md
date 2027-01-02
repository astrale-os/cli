# Schema evolution and data migration

Installing a target Schema never migrates stored data. Never hide a migration in Core data, Runtime
initialization, a Provider or an undocumented repair Action; there is no Domain `Migration` hook.

## Classify the change

| Change | Kind | Path |
| --- | --- | --- |
| Optional Property, new Class, Edge or callable, widened enum | additive | install online |
| New required Property, minimum cardinality `1`, tightened bound, enum or cardinality | breaking: existing data may not satisfy it | online install if the data may already satisfy it, else a maintenance session |
| Removed or renamed Property, Class, Edge or origin | breaking | maintenance session (default), or a staged online transition |
| Text or number Property retyped to `schema.values.instant`, `date` or `duration` (`schema.md`) | breaking, a major version: the install revalidates every stored value and activates nothing if one is not in the exact form | normalize the values first in a maintenance session, or expand/migrate/contract through a new Property |

- Additive: keep origin and existing Definition keys. Rebuild, verify the revision changed while
  unchanged callable/Class keys stayed stable, reinstall, prove existing data still valid.
- A default in application code is not a persisted backfill.
- Default for a breaking change: a [maintenance repair session](#maintenance-repair-sessions) as
  Root. Rehearse it on a populated QA Instance, then run it on the real one with a recovery plan.
  A [staged online transition](#staged-online-transition-expand-migrate-contract) only when the
  Instance cannot close, or uncontrolled clients still write the old form. Disposable local data may
  be reset; production data never.

## How an install treats existing data

An install or uninstall is a durable Execution; its status `detail.class`:

| `detail.class` | Meaning |
| --- | --- |
| `noop` | Nothing changes (reinstalling the same release) |
| `immediate` | Applied without reading data: optional Property, new Class or Edge, widened enum, removed callable |
| `revalidate` | Existing data validated before activation: tightened bound, new required Property, stricter cardinality, a Property retyped to a time kind. Incremental by default; `--validation-scope full` re-reads everything; `--validation-counts exact` counts every offender (small Classes only, see `apply`) |

- Online (default mode): the Instance stays open; it validates while applications write; only the
  activation briefly pauses writes.
- Data the target refuses: `failed`, `DATA_MIGRATION_REQUIRED` (CLI exit 2), nothing activated. Not
  transient. Message and report name each requirement: operation (`populate-required`,
  `remove-facts`, …), reason (`invalid-existing`, `unbounded`, `budget-exceeded`,
  `transform-required`, `destructive-change`, `foreign-reference`, `restricted-deletion`), subject,
  `work` (facts and bytes observed, and their bound). Repair in a maintenance session,
  delete facts that should go, or migrate online and install again. `validate-existing` with
  `budget-exceeded` is a check that did not finish: it names no data to repair, and the Host
  operator raises the bound its `work` carries.
- An Edge endpoint's lifetime is `onDelete: 'restrict' | 'detach'` (`schema.md`). Deleting a Node
  detaches the Edges other Domains hold toward it; the Mutation result does not report them and
  your Domain cannot query their Edge Classes to move them first. Agree a Class change that
  recreates Nodes (rename, merge, split) with every dependent Domain. In a maintenance session that
  delete is refused `MUTATION_POST_STATE_INVALID`.

## Following an install

- Keep the printed Execution, even when the CLI stops waiting first (exit 0 without `changed`).
  Follow it with `astrale execution status|result <execution>` as the same identity, Root or an
  `execution.reader`. Never resubmit an install whose Execution you have.
- Install needs the Kernel Role `domain.installer`, uninstall `domain.uninstaller` (or Root);
  `deployment.md`, Authority an install needs.
- After a lost answer or an unknown outcome the Kernel may already have accepted it, and can start it
  later: run the command the CLI prints. It follows the Execution the Kernel recorded, or is the same
  one with its `--operation`, which returns the recorded outcome or starts it once if it never did.
  Under a fresh operation both can run, in any order.
- An operation id names one request with a final outcome. The CLI keeps that request until its
  outcome is known and sends it again as it was (`replayed`); anything else under the id is refused
  `SCHEMA_OPERATION_CONFLICT`. After `failed` or `cancelled`, use a fresh operation.
- An install is refused `SCHEMA_REVISION_CONFLICT` when one of its Domains changed after it was
  planned: nothing was installed, install again with a fresh operation.

## Dependency compatibility and grouped activation

- A Domain keeps the exact dependency revision it was authored against. An install judges every
  Domain it reaches on all the Host would then serve: a Domain holds when it finds there what its
  Schema references and inherits, and each Class and callable its release scopes name
  (`policies.md`) with the same kind. It is excused only what it already lacked on that closure and
  on the Host before. A new dependency revision alone does not force rebuilding dependents, with
  one exception below. A release that lacks something on the closure it was built against is
  refused `SCHEMA_ARTIFACT_INVALID`.
- A build pins the fingerprint of each dependency callable it invokes: key, owner, static and
  abstract flags, execution mode, and semantic input and output (authorization excluded). A call
  whose pinned fingerprint differs from the installed callable's is refused
  `CALLABLE_FINGERPRINT_MISMATCH` (4001), even for a widening. Installs do not compare
  fingerprints: either side installs alone and the call fails afterwards. Rebuild each dependent
  that invokes a changed callable and install it with the dependency as roots of one grouped
  install.
- `SCHEMA_DEPENDENCY_INCOMPATIBLE` / `SCHEMA_DEPENDENTS_INCOMPATIBLE` name the affected keys and
  Domains. Rebuild the incompatible consumers and their affected reverse dependents against the
  intended closure; deploy all candidates; install the changed dependency and those consumers as
  explicit roots of one grouped install. Embedded dependencies are not roots. Uninstalling a
  dependent does not repair compatibility.
- Grouped activation is atomic across its roots; the install Execution and manual repairs are not.
  Consent to an issuer change only after checking it (`deployment.md`).

```sh
astrale domain install "$URL_A" "$URL_B" -i acme-stg.eu.astrale.ai
astrale domain install a.example@2.1.0 b.example@3.0.0 -i acme.eu.astrale.ai
```

## Staged online transition: expand, migrate, contract

Online, every write is checked against the active Schema.

1. Expand: the Schema accepts both representations; readers read both, writers produce the new one.
2. Move every producer off the old form (older deployments, jobs, imports, clients). Migrate data in
   bounded, restart-safe batches that do not overwrite concurrent updates.
3. Verify no old representation remains and no producer can recreate it; then tighten the Schema
   and remove compatibility code. A rollback must not reintroduce an incompatible writer.

Qualify each installed revision before the next stage. Deploying the final revision does not make a
cleanup legal under the active one. Removing a required (`1`) relationship while keeping its Nodes:

1. install a revision loosening the endpoint from `1` to `0..1`;
2. delete every Edge of that Class;
3. install the revision removing the Edge Class.

In a maintenance session that is one target: install the final revision, delete the Edges, apply.

## Uninstalling a Domain with data

`astrale domain uninstall` removes the selected Domains in one activation.

- Safe mode (default) deletes nothing: refused `remove-facts` for each of their Classes still
  holding facts, whatever their number.
- `--destructive` retires those Classes at activation, whatever their size: their facts become
  invisible to every read and write, then the Execution purges them in batches (`detail.phase`
  `purging`, `detail.purge: { removed, total? }`). After the activation commits it cannot be
  cancelled or deleted (`EXECUTION_EXIT_REFUSED`) and ends `completed`.
- Either mode: Edges of surviving Classes follow their lifetimes; a restricting Edge at a leaving
  Node refuses the uninstall as `restricted-deletion` until deleted. Surviving dependents block it.
  A refused uninstall deleted nothing.
- Either mode: the Edges at the leaving Nodes are read within the bound of one activation, the
  Host's `maximumProjectionFacts` and `maximumProjectionBytes`. Past it, the Class is refused
  `budget-exceeded`: its `work` carries the bound (`maximumFacts`, `maximumBytes`) and a count that
  is a lower bound (`observedFacts`, `observedBytes`). Delete those Edges by Mutations, then retry.
- An install meets the same bounds at the projection Nodes its release drops: a View renamed, a
  Class removed, a Core Node no longer declared.

## Maintenance repair sessions

Requires Root as both executor and caller; closes the **whole Instance**. Every other caller is
refused `INSTANCE_MAINTENANCE` (`BACKEND_UNAVAILABLE` 5001 with a retry delay; CLI exit 1 once its
retries run out), and Root's writes are refused while `apply` validates. Prepare the repair before
entering; warn the Instance's users.

- Root: on an Instance you own, `astrale instance root import <domain>` saves it as `<slug>-root`
  (`--as <slug>-root`). A Shell administrator or business role is not Root. Record identity,
  Instance, reason and effects of every Root use.
- During the session Root writes raw graph Mutations in the union of the source and target
  vocabularies, with the state rules (required Properties, cardinality, accepted endpoints) of
  neither; `apply` validates against the target and activates in one step. No intermediate
  revision. Application Actions stay closed, even to Root. Read with
  `astrale query --uncertified --as "$ROOT"`: no validation covers the data then, so the
  Kernel refuses a Query without it and marks the answer `"certification": "uncertified"`. A Host
  before 1.0.0-beta.78 serves no v7 there: only then, read with a Query V6 document.

1. Retain source revisions, exact target releases, representative node ids/Properties and Edge
   endpoints. Plan the repair toward both target and source before entering.
2. `install --mode maintenance --operation <retained>`. The CLI waits until the Instance is drained
   and the session awaits its first command (`--no-wait` returns the Execution at once). Keep it.
3. After `--no-wait`, poll status until `detail.phase` is `awaiting`; stop on a terminal failure or
   cancel. A maintenance request without a Schema change is refused `SCHEMA_INPUT_INVALID`.
   Read `detail.restore` before the first write: `{ "kind": "exact" }` means the Host copied the
   Instance's database at the opening, and `cancel` or the idle bound put it back exactly;
   `{ "kind": "none", "reason": … }` means they keep your writes (see Exits).
4. Repair: a rename is a copy into the target key plus a delete of the source key. Record each
   committed batch; several Mutations are not one atomic migration.
5. `astrale domain installation apply` sends exactly the command the session awaits
   (`detail.command`); while the session drains or attempts it is refused `SESSION_NOT_AWAITING`.
   `apply` validates, activates and reopens the Instance: it is not a dry run. An accepted signal
   only acknowledges the command. `--validation-scope full` revalidates every retained fact. Keep
   the default sampled counts: under `--validation-counts exact`, a value rule (enum, length, type)
   rejecting thousands of distinct values can keep the attempt from a verdict, Instance closed.
6. A refused validation leaves its report and returns the same session to repair; fix, apply
   again. After a client restart, reconnect to the same Execution.
7. Require a completed outcome and result, then verify active revisions, retained data, and normal
   non-Root reads and writes. An Execution id, a status read or an accepted signal proves nothing.

```sh
# INSTANCE: the full domain; ROOT: the identity the import saves, <slug>-root
astrale instance root import "$INSTANCE" --yes
astrale domain install "$TARGET_URL" -i "$INSTANCE" --as "$ROOT" \
  --operation "$OPERATION" --mode maintenance --no-wait --json
astrale execution status "$EXECUTION" -i "$INSTANCE" --as "$ROOT" --json
# repair, then apply at the command the session awaits
astrale domain installation apply "$EXECUTION" -i "$INSTANCE" --as "$ROOT" \
  --validation-scope full --json
astrale execution result "$EXECUTION" --wait -i "$INSTANCE" --as "$ROOT" --json
```

The online refusal's report, or `detail.report.summary` after a refused `apply`, lists each failing
rule: Class, Property, count, ≤ 20 offenders (`truncated` past them). Beyond them, read the Class as
Root (`astrale query --ast`, a list of the Class; `--uncertified` in a session) and select offenders
yourself. A repair is an ordinary Mutation
(`astrale mutate --as "$ROOT"`; `--dry` checks its form, not the data) keyed by full
Property keys; `node.delete` and `edge.delete` (`edge: { source, target, class }`) remove facts:

```json
{ "operations": [{ "op": "node.update", "node": "@task-42", "class": "tasks.example:class.Task",
  "props": { "set": { "tasks.example:class.Task.property.title": "Draft" },
             "unset": ["tasks.example:class.Task.property.name"] } }] }
```

Exits:

| Command | Effect |
| --- | --- |
| `apply` | Validates the target, activates, reopens |
| `domain installation abort` | Stops the validation attempt toward the target; back to repair. An attempt back to the source cannot be aborted |
| `astrale execution cancel` | `restore: exact`: puts the Instance back exactly as the session opened it (every Node, Edge, Property, revision, receipt and the Events), on the source; ends `cancelled`. `restore: none`: validates the stored data against the source and keeps your writes; may require repair |
| no command by `detail.expires` | The same return as `cancel`; ends `failed` `SESSION_EXPIRED` |
| forced cancel, delete | Refused `EXECUTION_EXIT_REFUSED`; only the Host operator releases a stuck session |
| `astrale execution resume` | Resumes a paused Execution; does not reopen the Instance |

With `restore: exact`, `cancel` undoes every committed repair: to keep one, `apply` it. It does not
remove files uploaded during the session, and a revision read during the session no longer matches
anything. `abort` undoes nothing: it only stops the attempt toward the target. `restore: none` names
why there is no copy (`SESSION_COPY_UNSUPPORTED`, `SESSION_COPY_SPACE`, `SESSION_COPY_TIMEOUT`,
`SESSION_COPY_CONNECTIONS`, `SESSION_COPY_DISABLED`, `SESSION_COPY_FAILED`, `SESSION_COPY_ABSENT`,
`SESSION_COPY_CONSUMED`, `SESSION_OPENED_WITHOUT_COPY`): then neither `abort` nor `cancel` undoes
committed repairs. A cancel whose copy the Host cannot put back, because a session of another role
on the Instance's database did not end within 10 s, keeps your writes the same way and ends with
`restore: none` (`SESSION_COPY_CONNECTIONS`), so that no other session can keep you in the
maintenance session. Going back after a completed `apply` is a new session installing the
previous release and reversing the repair.

## External effects

A migration touching a remote system is a durable Workflow with explicit failure and retry
semantics (`workflows.md`), never one atomic Mutation; preserve immutable evidence.

## Qualify a Schema revision

1. Retain the current origin/revision and representative data.
2. Build and deploy the candidate (installs nothing); verify the release its deployment serves, its
   Bundle and its revision.
3. Install through `astrale domain install` or Client APIs; for a breaking change, run the whole
   maintenance session on a populated QA Instance and time the closure.
4. Repeat the same intent and prove convergence.
5. Read existing data, invoke retained behavior, exercise the added behavior.
6. Retain exact failures; no destructive cleanup until the evidence is complete.
