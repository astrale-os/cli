---
name: astrale-cli
description: Use the standalone Astrale CLI (`astrale`) - which command for which need, instance and identity selection, graph reads and writes, files, calls and durable Executions, Domain installs, the journal, Views, the Studio, issue reports - with the decisions and pitfalls its help does not state.
---

# Astrale CLI

`astrale` targets existing Kernels: instances and identities, graph reads and writes, calls,
Domain installs, the journal, Views. It does not build or run Domains: the SDK's `astrale-domain`
binary owns `build`, `deploy`, `publish`, `diff`, `yank`, `list`, `lint`, `package`, `upgrade` and
tests (astrale-domain skill).

`astrale --help` and `astrale <command> --help` are authoritative for flags, defaults, output
shapes and examples: read them before using a command. This skill says which command to pick, the
rules that hold across commands, and the traps.

## Which command

| Need | Command |
| --- | --- |
| First run: sign in, pick or create an instance, install skills | `astrale setup` (`setup --plan --json` for an agent) |
| Where am I, as whom | `astrale status`, `astrale whoami`, `astrale instance active` |
| Clone the instance's Domain repository | `astrale repo clone [instance]` (astrale-quickstart skill) |
| One Node by Path or id | `astrale get` |
| Several Nodes, a search, a count, linked Nodes | `astrale query` |
| A callable's input and output, a Domain's installed Schema | `astrale introspect` |
| Run a Function or Method | `astrale call` |
| A raw atomic graph change | `astrale mutate` |
| Send a file | `astrale call --file`, or `astrale upload` for a receipt |
| Read a file a Node holds | `astrale download` |
| Follow a durable call, an install or an uninstall | `astrale execution status\|result` |
| Install, upgrade or remove a Domain on an instance | `astrale domain install\|uninstall` |
| What an instance runs, what a Domain published | `astrale domain list`, `astrale domain versions` |
| Why a call failed | `astrale logs --invocation <id>` |
| See or drive a Domain's View | `astrale view` |
| Show the person a Project's folder in the Studio | `astrale studio [path]` |
| UI source for a React and Tailwind v4 app | `astrale ui` |
| A token for another tool | `astrale token` |
| Report an Astrale problem | `astrale issue` |
| Update the CLI, its skills, a project's `@astrale-os/*` versions | `astrale update` |

## Rules for every command

- **Instance.** `-i <domain>` or `--url <kernel>` selects the instance a command acts on: its full
  domain, permanent (`acme.eu.astrale.ai`) or alias (`acme.on.astrale.cloud`, `app.example.com`), or
  a bookmark. A slug (`acme`) is refused with
  `INSTANCE_DOMAIN_REQUIRED`, which names the domain to use. Without
  them, the active one (`astrale instance use`). Scripts pass `-i` explicitly. `-i` and `--url`
  never reach the Admin kernel: Admin operations take `--admin [<bookmark>]` or `--admin-url`, and
  refuse `-i`.
- **Identity.** `--as <identity>` picks a local identity; `--creds <token>` presents a token;
  `--anonymous` sends none. They exclude each other. `--root` acts as the instance's root, for its
  owner in Admin: the CLI asks Admin for a token of a few minutes, kept in memory, as the account
  `--as` names, else the instance bookmark's, else the CLI default. Use it only when root is needed.
  Without them the command takes the instance bookmark's identity, else the CLI default, which any `astrale use` changes for every terminal and
  agent at once. As an agent, pass `-i <instance> --as <identity>` on every command that reaches an
  instance as soon as `astrale identity list` shows more than one signed-in account, and never run
  `astrale use` to switch for one command.
- **Who called.** A command that left its instance or account implicit writes
  `→ <instance> · as <identity> (<where it came from>)` on stderr before its first call (a terminal
  always shows it); `⚠ ... no --as` means a default was used while several accounts are signed in:
  check it is the account you meant, then name it with `--as`.
- **Machine output.** `--json` prints one JSON document (NDJSON for `logs --follow`); `--raw`
  unwraps a scalar or writes raw bytes. For automation: `--ci --no-prompt`, explicit `-i`, `--as`
  and `--timeout`, not ambient state.
- **Secrets.** Pass them with `-d @<file>` or `-d -` (piped stdin), not in argv or shell history.
  Pipe large JSON through stdin: argv size is limited.
- **Errors.** `--debug` prints the full Kernel diagnostics. A typed refusal names its code and a
  hint: follow the hint.

### Who acts

| Selection | Executor | What decides |
| --- | --- | --- |
| `call` with `--as` or the default identity | The callable's Domain, for the identity | The callable's Policy, evaluated against the identity |
| `get`, `query`, `mutate`, `logs`, `upload`, `download` | The identity itself | The syscall's Kernel Role (`graph.reader`, `graph.writer`, `journal.reader`, `blob.writer`, `blob.reader`), then each Class's Policies |
| `--creds "$(astrale token --raw)"` | The identity itself | The callable's Policy alone |

`2004 ACCESS_DENIED` from `get`, `query` or `logs`, rather than an empty answer, means the identity
lacks that syscall's Kernel Role (astrale-domain `references/roles.md`).

## Paths

The Path forms are in `astrale --help`. Traps:

- Static dispatch is one `:` before the Method (`/:o:class.Note:list`); instance dispatch is `::`
  and the full Method key (`@id::o:class.Note.method.archive`).
- Quote a Path in single quotes. In zsh, `"/:$O:function.x"` applies the `:f` modifier to `$O`:
  write `"/:${O}:function.x"`.
- `@self` expands only at the head of a call Path or as a bare `key=@self` value, not inside
  `--data`, stdin JSON or a substring: resolve it first with `astrale get @self --json`.

```bash
astrale get @self --json
astrale introspect /:notes.example:class.Note::notes.example:class.Note.method.archive
astrale call /:blog.example:class.Author:list limit=10
```

## Reads

- `get` reads one Node; a Method Path is not a Node (`call` or `introspect`).
- `query` takes one Query v7 document (`--ast` or `--file`), whose grammar and examples
  `astrale query --help` prints. Ask the whole question in one document: conditions on linked Nodes,
  Branches, counts. Page with `--cursor` until no cursor comes back, also when a page is empty.
- A missing Node and one you may not read look the same. A Node readable by `@id` may have an
  unreadable Domain Path: check `-i` and `--as` before suspecting the data.
- A blob Property reads as its Ref `{ digest, mediaType, size }`; `download` fetches the bytes.

## Writes and calls

- Prefer `call` on the Domain's callable: its Policy and its Mutations hold the business rules.
  `mutate` is a raw atomic change as you; `--dry` checks it offline.
- A durable callable answers with the Execution it started, not a value: save the receipt
  (`--json > receipt.json`) and follow it with `astrale execution status|result receipt.json` as
  the same identity, or `call --wait`. Do not repeat a call to learn its outcome.
- After an unknown outcome (no answer, or an error that cannot tell), check what the call changes
  before repeating it.
- `execution resume` and `execution signal` are Root only from the CLI (`--root`); `cancel` is open
  to who started the Execution.
- Files go to the Kernel first and travel as a receipt. `call --file <field>=<file>` uploads right
  before the call. A receipt lasts one hour and serves whoever presents it on that instance: keep
  it private, upload just before use. Expired or refused: upload again.

| Exit | Meaning, for `call --wait` and `execution result` |
| --- | --- |
| 0 | Completed |
| 1 | Failed, cancelled, or refused |
| 75 | Not ended yet, running or not started: try again later (`--json`: `state`) |

## Domains

A deploy (`astrale-domain deploy`) never installs; only `astrale domain install` changes what an
instance runs. Reinstalling the running release changes nothing.

- References: a deployment URL, `<origin>@1.5.0` (exactly that version, pre-release or yanked
  included) or `<origin>@1.5` (highest stable, not yanked). Several references install in one
  atomic operation: install Domains that depend on each other together.
- A version reference reads the Admin registry as you. With `--root`, the account that asks for root
  (`--as`, else your default) reads it and the Root installs; `--registry-as` names another reader.
- A new issuer needs consent: `--allow-issuer-change` for a new deployment of the same line (the
  development loop), `--allow-issuer-change=<origin>` for any other change.
- The compatibility pre-check is advisory: it proposes the grouped install that fixes broken
  dependents; the Kernel still decides.
- `domain install <reference> --dry-run` asks whether that install would be accepted now and installs
  nothing: exit 0 yes or nothing to install, 2 no, 5 another schema change is active, 75 ask again.
- A Domain's schedules (`onSchedule`) run on the instance as the Domain: the CLI lists new and
  changed ones and asks once at a terminal (`--yes` in automation).
- `uninstall` is safe by default and refused while the Domain's Classes hold facts; `--destructive`
  deletes them. To change an installed Domain, install its new release: it keeps its data.
- `domain list` is partial: built-in, local and unreadable Domains are absent, so an absent origin
  is unknown, not "not installed".

| Exit | `domain install` and `uninstall` |
| --- | --- |
| 0 | Completed, or not ended yet when the wait ended: follow the printed Execution |
| 1 | Refused with nothing run, outcome unknown, cancelled, paused, other error |
| 2 | Ended `failed`, such as `DATA_MIGRATION_REQUIRED` (astrale-domain `references/migration.md`) |
| 5 | Operation conflict, or another schema change holds the instance (`SCHEMA_CHANGE_ACTIVE`) |
| 130 | Interrupted: nothing is cancelled, follow the printed Execution |

- Once an Execution is printed, do not rerun the install to learn its outcome:
  `astrale execution result <execution> --wait`.
- Outcome unknown, no Execution printed: run the printed command, the same one with its
  `--operation <id>`, not one without it. It returns the recorded outcome, or starts the install once.

## Journal

- `astrale logs --invocation <id>` prints every record of one call and its nested calls, with each
  failure and its causes: start there for a failed call.
- A page with a cursor prints the full command for the next page: run that command.
  `JOURNAL_CURSOR_INVALID` is not the end of the journal: read again without `--cursor`.
- A gap names a range without records (retention, recovery), not a stopped journal.
- `--principal` is the executor: a Domain acting for a user is the principal of its records.
  `--caller` matches the identity whose authority was used.

## Views and the Studio

- `astrale view <origin>` opens a Domain's entrypoint (`--view <name>` another View, `--list` the
  Views); a View is not opened for a Node. `--snapshot` or `--screenshot <file>` show it in one step.
  To interact, run the exact `agent-browser` command printed under "Drive it": another
  agent-browser session does not see the View.
- `astrale studio [path]` opens a Project's folder (a git repository) in the person's browser, with
  the cloud Studio's interface: its branches, local and remote, and the Domains of the branch
  picked, read without changing the folder (another branch is read from a copy of its last
  commit); Instance mode shows what an instance runs, read as its root only where this machine
  still holds a root key an earlier CLI saved. `--no-browser` prints its URL. The person also has the instance's own Studio at `https://<instance>/builder`.
- Start a Studio only when the person asks for it. From an agent: `astrale studio <project>
  --background` (it prints the URL once ready; `--at <place>` points at one Class, Action, Policy or
  View), and stop it when done if you started it (`"started": true` under `--json`):
  `astrale studio legacy stop <project>`. The local Studio's older interface is `astrale studio
  legacy [path]`, with the same flags.
- A Domain the local Studio shows as behind: `astrale-domain deploy <environment> --json`, then
  `astrale domain install <url> -i <instance>`.

## Instances and identities

- `instance list` reads your instances from your `astrale auth login` sign-in; a key-backed
  identity sees only its bookmarks. It shows the name people read, the domain they
  open and the permanent domain; `--details` adds the region and organization. `instance forget` drops a bookmark only; `instance delete`
  deletes the instance.
- Root keys are never retrieved: `instance root import` fails and points to `--root`. A
  `<slug>-root` identity an earlier CLI saved works only while the instance accepts its key. Root
  success proves execution, not a user's access.
- `instance invite` runs through the instance's Shell as you: you need the Shell `workspace.admin`
  profile there. Running it again finishes an interrupted invitation.
- `auth login` stores an IdP-backed identity; `identity create` a local key identity.
  Each account has its own session here, apart from the browser's. `--email` names the account to
  sign in; without a terminal it is required once an account is signed in. Adding
  an account or signing in again never changes the default identity (`--use` does). `--as`, `astrale use` and `identity use` take a name or an email.
  `identity register` binds a local identity to an existing Identity Node; it
  creates nothing.
- `astrale token` mints a 240 s Kernel credential for `--creds`; another `--audience` gives a
  service envelope for that receiver only. `astrale auth token` is the upstream IdP token.

## Report an issue

Report unprompted when both hold:

- it blocks the task, cost significant time, or forced an unsatisfactory workaround;
- the evidence places the cause in Astrale (CLI, SDK, Kernel, Admin, a native Domain), not the
  project: a minimal reproduction, or Astrale contradicting its own docs, help or errors.

Not for your own code or configuration error, nor a correct refusal. Once per problem
(`astrale issue list` shows your reports); give the user the printed reference and continue with
the workaround.

```sh
astrale issue "Factual title" --body "$BODY" --project ./orders -i acme.eu.astrale.ai
```

- Title: the observed fact, at most 100 characters, not a request ("`domain install` fails with
  5000 on a published release", not "Fix domain install").
- Body fields and their order: `astrale issue report --help`. Add `--project` and `-i` when known;
  do not ask for them. Redact credentials, tokens, keys and customer data.
- Needs an account with access to Admin. When the failure prints an `astrale issue --retry`
  command, the request is saved: run it once the cause is gone. Any other refusal names what to
  fix; if the report cannot be sent, give the user the drafted issue.

| Type | Use when |
| --- | --- |
| `bug` | Astrale contradicts its docs, help, error contract, or an earlier version. |
| `limitation` | Astrale works as designed but cannot do what the task needs. |
| `friction` | The task succeeds, but the path is needlessly hard: misleading error, missing doc, extra steps. |

## Troubleshooting

- `CLI_OUTDATED`: the CLI cannot read data a newer SDK or Kernel produced. Run `astrale update`
  (`--channel beta` for a Domain on a beta SDK) and retry.
- `INSTANCE_UNCERTIFIED`: a break-glass release left data the active Schema may refute; nothing was
  read. Ask the Host operator to certify the instance. The other way is for root to install its
  active release with `--validation-scope full`, which reads all of the stored data; ask the Host
  operator before you run it on a large instance.
- `IDP_SESSION_COPIED`: a copied `ASTRALE_HOME` cannot refresh another home's sign-in. Give each
  home its own `astrale auth login`.
- `IDP_SESSION_RETIRED`: the sign-in dates from an older CLI. Run the `astrale auth login` it names.
- State lives under `ASTRALE_HOME` (default `~/.astrale`). Its `exchange/` and `session/` files are
  caches: deleting them costs a re-read, not access.
