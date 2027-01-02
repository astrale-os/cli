<img src="icon.png" width="64" height="64" alt="">

# Astrale CLI

`astrale` is the CLI to manage and interact with Astrale instances.

- Default admin instance: `https://admin.eu.astrale.ai/api`

## Installation

```bash
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
```

The installer places one verified standalone executable at `~/.astrale/bin/astrale`
by default. The executable contains the CLI,
[Domain Studio](https://www.npmjs.com/package/@astrale-os/studio), its Bun 1.5 runtime, the viewer, and the
Astrale skills. Running the CLI, Studio, viewer, and Astrale skill manager does
not require Node, npm, npx, or a separate Bun install. It follows the `latest`
channel by default: the explicitly promoted release, which may still have a
`-beta.N` version. Use `ASTRALE_CHANNEL=beta` to opt into every beta release.

Optional installer environment:

```bash
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | ASTRALE_INSTALL_DIR=/usr/local/bin sh
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | ASTRALE_CHANNEL=beta sh
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | ASTRALE_VERSION=<version> sh
```

The CLI is distributed only as this standalone executable; the npm package is
deprecated.

Generated Project Environments deploy remotely with either adapter.
`pnpm run deploy <environment>` makes one immutable deployment, prints its URL
and never installs; `astrale domain install <url> -i <instance>` pins that
release on an instance. An Environment names no instance. The Astrale adapter
deploys on the Admin instance's Services; the Cloudflare adapter deploys in the
author's Cloudflare account. Domain development runs no local Worker or ingress.
The astrale-domain skill's `references/deployment.md` describes deploy, install,
publish and yank.

## Quickstart

```bash
# 1. Log in to your Astrale account.
astrale auth login

# 2. Create a managed instance.
astrale instance create my-app.on.astrale.cloud

# 3. Check local CLI context.
astrale status

# 4. Read your identity node on the active instance.
astrale get @self --json
```

Creation finalizes and verifies the selected WorkOS owner's access before bookmarking or selecting
the instance. If interrupted, rerun your original `instance create` command with the same domain,
Admin target options (`--admin`, `--admin-url`, `--domain-issuer`), `--fleet`, `--organization`, `--operation` and
creator identity. Admin checks
the original creation receipt and resumes the same Instance and reserved User. Existing bookmarks
and selection remain untouched until human access succeeds. Creation preserves the active target,
including a selection made by another CLI process while creation runs. With no active target, it
selects the first created instance. To switch explicitly, run `astrale instance use <domain>`.
A bookmark already naming another endpoint is preserved; the ready receipt includes a pending
`bookmark` outcome with a command to register the new endpoint under an unused name.
JSON separates provisioning `state`, `access.status`, and `bookmark.status`; an unfinished journey
returns a nonzero exit status without changing a successful provisioning receipt. An explicit Admin
`--creds` bearer cannot produce a child-audience proof: replace it with `--as <identity>` for the
creator's WorkOS identity while retaining the same Admin target options.

To act as the instance's root, its owner passes `--root` to the command itself:

```bash
astrale domain install <url> -i acme.on.astrale.cloud --root
```

The CLI asks Admin for a root token of a few minutes, as the account `--as` names, else the signed-in
one the instance's bookmark names, else the one a command without `--as` uses on Admin. It checks that the token is for that instance, keeps it in
memory only, and asks again when it runs out, so withdrawn ownership stops root access within
minutes. A command that needs more than that at once, such as a `--timeout` of five minutes, is
refused: keep it shorter and repeat `execution result --wait`. Git commands act as root only in a
repository cloned with `--root`, and say so each time. `--root` excludes `--creds` and
`--anonymous`. The CLI no longer retrieves root keys: a `<slug>-root` identity an earlier CLI saved works with `--as` only while the instance accepts its key.

If you already have a kernel URL, create a local bookmark:

```bash
astrale instance bookmark staging --url https://kernel.example.com
astrale instance use staging
```

Local `identities.json` and `instances.json` registries require `version: 1`; portable identity
imports require a versioned export envelope (V1 or V2). A registry written by an earlier release without
`version` is upgraded automatically on the next command, which keeps its exact prior bytes beside
it as `<file>.v0.bak`. If the CLI still reports an unsupported registry, rename that specific file
in `ASTRALE_HOME` (by default `~/.astrale`) to retain its bytes, keeping the `keys` directory
unchanged. Then run `astrale auth login` and select an Instance with `astrale instance use
<name>`, or bookmark its new URL. Login
validates the identity registry before requesting a token or writing a session. Existing keys can
still be imported using an identity export; do not discard them to reset local bookmarks.

Local key registrations are scoped to the Kernel issuer, not a bookmark name or transport URL.
Aliases for the same issuer share a registration; different issuers remain isolated. Registrations
retained under old bookmark keys must be re-recorded with `astrale identity register <name>
--node @existing-user -i <instance>` using an authorized caller. This reuses the existing identity
and keypair; do not create a replacement User or key. No alias-based credential fallback is used.

`astrale identity export` writes the V2 envelope, which carries these registrations, so `astrale
identity import` in another `ASTRALE_HOME` restores an identity that signs in wherever the original
was registered. A V1 envelope, from an earlier release or a Host bootstrap root, imports with no
registrations. A key identity with no registration for the target Kernel and no issuer of its own
is refused locally with the name of that Kernel: register it there, or import a V2 export of it
from the home where it is registered.

## Agent Browser

`astrale browser` prepares an authenticated GUI session for your coding agent.
It keeps a persistent per-instance browser profile, handles the one-time login,
and then lets `agent-browser` drive the live page.

```bash
astrale browser --check
astrale browser
agent-browser --profile <profile-dir> snapshot
```

Install the browser driver once:

```bash
npm install -g agent-browser && agent-browser install
npx skills add vercel-labs/agent-browser
```

Astrale manages its own skills without npx. The installer opens an agent picker,
preselects detected or previously configured agents, installs the canonical copy
globally under `~/.agents/skills`, and creates only the selected global links.
Each release embeds these skills: `astrale-quickstart` (setup, sign-in, clone and the
build loop on an instance; the entry point of a coding agent's start prompt), `astrale-cli`,
`astrale-domain`, `astrale-frontend-design` and `astrale-services`. In an agent shell without a
terminal, `astrale skills configure --yes` installs them for detected agents, or only the
canonical copy when none is detected.

```bash
astrale skills configure
astrale skills status
astrale skills update
```

The global `.skill-lock.json` uses the same v3 schema and Git tree hashes as
`skills@1.5.23`, so it remains interoperable with that ecosystem.

## Updating

```bash
astrale update --check
astrale update
```

`astrale update` checksum-verifies and upgrades the standalone CLI and install
metadata together, then invokes the new CLI
to install, update, or repair the skills embedded in that exact release. A
same-version update checks the installed version. It follows the
`latest` channel by default. Use `--check`,
`--channel <channel>`, or `--version <version>` to control the release target;
`--no-skills` is the explicit opt-out.

Existing standalone CLIs can update directly to the single-binary release format.
Retired two-binary releases are no longer installation or recovery targets.
Old companion files are left untouched when upgrading; current Project
development does not use them. See [release compatibility](docs/release.md#compatibility).

An old package-managed or source build never overwrites files it does not own.
It directs you to migrate to the official standalone executable instead, while
still updating installed Astrale skills and project SDK dependencies.

On ordinary interactive launches, Astrale checks for CLI updates at most once
per 24 hours and offers **Update now**, **Later**, or **Do not offer this version
again**. It also detects stale local Astrale skills and offers to repair them.
A coding agent cannot answer: it reads one line on stderr, with the update command,
on every command until the CLI is current. Scripts and CI get neither.

## Reporting an issue

```sh
astrale issue "Short title" --body "Context and details"
cat issue.md | astrale issue "Short title" --project ./orders -i acme.eu.astrale.ai
```

A title and body are enough. Prefer optional `--project` and `-i` when known. The project selects
local installed versions; `-i` selects the affected instance without connecting to it.

Optionally add `Type: bug`, `Type: limitation` (including capability requests), or `Type: friction`.
Keep the body brief: **Context** → **Reproduction** for bugs (exact inputs/steps, expected vs. actual
result) or **Scenario** for limitations/friction (concrete task, obstacle, desired behavior) → **Impact**.
Optional bug evidence: a short log excerpt, stack trace, or screenshot link when it explains the failure.

Titles take at most 100 characters and bodies at most 50,000. Reporting needs an account with access
to Admin. If Admin's answer is lost, the request is saved: use the printed `--retry` command. A
refusal prints its code and failing input, and nothing is saved. `--json` returns the issue ID and
reference.

Follow your own reports with the reference it returns:

```sh
astrale issue list                 # your reports and their triage status (--all adds archived ones)
astrale issue show DEV-12      # one report with the triage comments
astrale issue edit DEV-12 --title "Clearer title" --body "Updated details"
astrale issue archive DEV-12   # withdraw it; triage keeps its history
```

You see and change only the issues you reported. Status, priority and comments stay with triage.

## Commands

The authoritative command surface is generated from the code:

```bash
astrale --help
astrale <command> --help
astrale instance --help
```

Main command groups:

| Group | What it covers |
|-------|----------------|
| Start | `setup`, `login` |
| Code | `repo clone` |
| Kernel | `get`, `upload`, `download`, `mutate`, `call`, `execution`, `query`, `introspect`, `logs`, `view`, `token` |
| Context | `status`, `whoami`, `use` |
| Management | `admin`, `instance`, `domain`, `identity`, `auth`, `idp`, `update` |
| Application | `ui` |
| Agent | `browser`, `skills` |
| Studio | `studio` |
| Reports | `issue`, `session` |

Files go through the Kernel: `astrale upload <file>` streams one (at most 100 MiB)
and prints the receipt a blob property or a Domain callable's file field takes;
`astrale call <path> --file <field>=<file>` uploads and passes the receipt in one
step; `astrale download <node> <property> -o <file>` streams it back, verified.

`astrale view <origin>` opens a Domain's entrypoint View (`--view <name>` picks
another, `--list` prints them all); `astrale view /:<origin>:view.<name>` opens
one View exactly. Every View belongs to its Domain: none is opened for a node, and
a View that shows one node selects it through its own internal routing.

`astrale view --refresh <id>` re-resolves an open View against its retained
instance and identity, then reloads the existing tab without changing its URL.
If resolution fails, the previous placement remains available. Use
`astrale view --sessions` to find session IDs and `astrale view --close <id>`
to stop only that local session; neither command removes a deployment.

To compare callers, opt into a session-local identity picker:

```bash
astrale view /:app.example:view.application -i acme.eu.astrale.ai --as alice --allow-identity bob charlie
```

The viewer offers the initial identity and the explicitly allowed local names. **Switch & reload**
re-resolves the same View in its Domain and mints a fresh credential before reloading the entire page
(unsaved changes are lost). Failure leaves the previous session usable. This does not change CLI
defaults, register identities, or grant permissions. It cannot be combined with `--creds`.

On an Admin instance you own, open the View the way the Admin back-office does instead:

```bash
astrale view /:app.example:view.application -i acme.eu.astrale.ai --as-owner
```

Ownership is Admin's `OwnInstanceOrAdministerAdminInstance` Policy on the instance (its owner, or,
for Admin's own instance, the `admin` Fleet's administrators), not merely being able to use it. The
local session server holds the short-lived root token Admin issues to the owner, resolves the View
as root and runs it as **Root**; the viewer's **Open as** picker lists Root, the instance's Users and
its other Identities, and impersonates the one you pick. Root and impersonation tokens never reach
the browser, which only receives the usual per-View grant. Every renewal asks Admin again, so a
revoked ownership stops the session within minutes. It cannot be combined with `--as`, `--creds` or
`--allow-identity`. `view --root` opens the same mode, and `--as` then names the owner's account.
Domain Studio opens every View this way, and only on instances you own.

A durable callable answers `astrale call` with a nonsecret receipt for the Execution it started;
follow it with `execution status` or `execution result`, and operate it with `execution cancel`,
`resume` or `signal`. Installs and uninstalls are Executions too, addressed by their ID. See
[durable executions](docs/executions.md) for examples and the versioned receipt contract.

## Path Syntax

```
/:domain                       Domain node
/:domain:class.Name            Class node
/:domain:class.Name:method     Static method (semantic domain path)
<nodePath>::<domain>:class.<Class>.method.<name>             Instance method dispatch
@nodeId                        Reference a node by UID
@nodeId::<domain>:class.<Class>.method.<name>                Instance method on a node by UID
```

The full grammar and examples are in `astrale --help`.

## Configuration

CLI state lives under `~/.astrale/`:

- `config.json`
- `instances.json`
- `identities.json`
- keypairs
- cached IdP sessions
- `sessions/` — local work-session telemetry (see below)

### Session telemetry

Each invocation appends one redacted event to a local session under
`~/.astrale/sessions/`; `astrale session list` shows the retained sessions.
`ASTRALE_TELEMETRY=0` (also `false` or `off`) disables recording for a shell or
one invocation; `"enabled": false` disables it persistently:

```jsonc
// ~/.astrale/config.json
{
  "telemetry": {
    "enabled": true,
    "maxAgeDays": 30 // default
  }
}
```

The retained store is swept on every invocation, even while telemetry is
disabled: sessions idle past `maxAgeDays` are dropped.
`ASTRALE_TELEMETRY_MAX_AGE_DAYS` overrides that bound for one invocation. A
value that is not a positive number is ignored in favour of the default, so a
typo cannot leave the store unbounded.

### Browser-profile retention

`astrale browser` keeps one persistent Chromium profile per host under
`~/.astrale/browser/`, so the sign-in cookie survives between runs. That cookie
is a few kilobytes; the cache Chromium piles up around it is not, and Chromium
does not bound it (`--disk-cache-size` is ignored for a profile's HTTP cache).

Every `astrale browser` therefore sweeps the profiles first: one untouched for
longer than `maxProfileAgeDays` is removed outright — its cookie has expired
anyway — and one whose cache exceeds `maxCacheBytes` has its cache directories
emptied. Cookies, Local Storage, Preferences and Local State are never touched,
so you stay signed in. A profile held by a running browser is skipped.

```jsonc
// ~/.astrale/config.json
{
  "browser": {
    "maxCacheBytes": 52428800,  // default: 50 MB, per profile, cache only
    "maxProfileAgeDays": 30     // default
  }
}
```

Overridable per invocation with `ASTRALE_BROWSER_MAX_CACHE_BYTES` and
`ASTRALE_BROWSER_MAX_PROFILE_AGE_DAYS`.

Global skills live under `~/.agents/skills`. Their ecosystem-compatible lock is
`$XDG_STATE_HOME/skills/.skill-lock.json` when XDG state is configured, otherwise
`~/.agents/.skill-lock.json`.

## Development

Contributors use Node.js 26.13.0 by default and pnpm 12.1.0. Release executables
are compiled ahead of time (`bun compile`) and qualified with Bun 1.5.0.

```bash
# From a standalone clone of this repository
AGENT_HARNESSES=codex bash scripts/setup/setup.sh

# Run directly with Bun
bun bin/astrale.ts <command>

# Build the CLI
pnpm build
```

Cloud setup and verification: [agent setup](scripts/setup/README.md).

Inside the Astrale umbrella workspace, run `pnpm setup` from that workspace root instead.

The first source command that needs embedded Skills, Studio, or Viewer assets
generates `src/generated/embedded-assets.ts` automatically. Its input digest
is cached under `node_modules/.cache/astrale-cli`, so unchanged commands are
fast. The generated archive is local build output: do not commit it. Run
`pnpm assets:ensure` to prepare it explicitly.

The CLI embeds Domain Studio from the `@astrale-os/studio` package, at the exact
version `package.json` pins, with the client it ships built; the Studio bump
(`.github/workflows/studio-bump.yml`) proposes each new release. To work on
Studio and the CLI together, link an installed Studio checkout in its place with
`pnpm studio:link <checkout>`: `pnpm assets:ensure` then builds its client, and
`pnpm studio:unlink` restores the package. Studio itself is developed, tested
and released in astrale-os/studio. CI here starts the pinned package from a
compiled CLI on a cold cache, up to reading a Domain's revision
(`scripts/qualification/studio-cold-start.mjs`).

### Testing local changes live: `astrale-dev`

When developing inside the [workspace](https://github.com/astrale-os/workspace),
`astrale` stays the official released CLI. To run your local CLI source live
(no build, no global link), use `astrale-dev`:

```bash
astrale-dev <command>   # execs `bun <workspace>/cli/bin/astrale.ts` of the
                        # workspace/worktree you are currently in
```

It resolves the workspace from your current directory, so each worktree runs its
own source, and outside a workspace it refuses (use `astrale`). It is installed
by the workspace's `./scripts/init-machine.sh`.

## Domain installation

Publish versions with `astrale-domain publish <environment>` in the Domain project, inspect them
with `astrale domain versions <origin>`, and install `<origin>@<version>` or deployment URLs with
`astrale domain install`. Deployments serve canonical `release.json` documents. `astrale domain
list` lists the selected instance's readable installed releases, using the active instance unless
`-i` or `--url` selects one explicitly.

`astrale domain install <reference> --dry-run` asks whether that install or update would be accepted
now, without installing it (exit 0 yes, 2 no, 75 ask again).

## Fleet selection

`instance list` shows the instances of every organization you belong to, read from the sign-in
directory with no Admin account, plus your local bookmarks. Each
instance shows under the name people read (the one its owners chose in the Console), with the domain
they open and its permanent domain; `--details` adds its region and organization, and `--json` gives
every field.

An instance is designated by its full domain, everywhere a command takes one (`-i`, `instance use`,
`instance status`, ...): the permanent one (`acme.eu.astrale.ai`, or four random words under
`astrale.cloud`), which never changes, or an alias (`acme.on.astrale.cloud`, `app.example.com`).
`https://` in front is accepted. A slug (`acme`) is refused, with the
domain to use. A bookmark keeps the name you gave it. The
last listing of each sign-in is kept: it answers for five minutes, and stands in, with a
warning, while the directory is unavailable (up to seven days).
Operators read the Admin inventory instead with `--admin-only`, `--fleet` or `--include-retired`:
it adds the instances you own before joining their organization, their state and Fleet.
`--fleet` narrows that inventory to one Fleet; its administrators then see the Fleet's whole
inventory.

`instance create` needs one Fleet. An explicit `--fleet <path>` keeps that exact target;
authorization failure never falls back. Without it, the CLI reads the visible Fleet graph and
checks the native `UseFleet` policy: it selects the sole usable Fleet. With multiple usable Fleets,
it requires `--fleet` and lists the available choices; with none, it asks you to request access.
No Fleet name or slug has priority, and no access is granted implicitly.

`instance create --organization '@<id>'` names the Organization the Instance is for, which you must
administer. Without it, Admin takes the only one you administer, and refuses with
`INSTANCE_ORGANIZATION_REQUIRED` when there is none or several.

The `--fleet` option accepts a Kernel path, not a slug, and remains limited to `instance create`,
`instance list`. Creation pins the resolved Fleet before
its first call and across retries. Keep both the printed `--operation` and `--fleet` when
resuming from another process. Policies on each callable remain authoritative if access changes.
No Fleet discovery callable or wrapper command is introduced. A Fleet without a name or slug
fails explicitly.

An explicit target avoids Fleet discovery entirely. Implicit resolution reads each directory page
once and checks `UseFleet` with at most eight requests in flight; instance creation reuses the
resolved target for its inventory, mutation, and retries.

Read Fleets directly from the graph and use the generic callable command to create one:

```bash
astrale query --ast '{"query":"astrale.query/7","list":{"nodes":["admin.astrale.ai:class.Fleet"],"select":"value"}}' -i admin.eu.astrale.ai
astrale call '/:admin.astrale.ai:class.Fleet:create' -i admin.eu.astrale.ai --data '{"operationId":"create-customer-acme-prod","slug":"customer-acme-prod","name":"Acme Prod","administrator":"@<central-shell-group-id>"}'
astrale instance create my-instance.on.astrale.cloud --fleet '@<fleet-id>' --operation create-my-instance
astrale instance list --fleet '@<fleet-id>'
```

Creating a Fleet requires central Shell administrator authority. Admin keeps one reserved Fleet,
`admin`, for its own Host and Instance; every other Fleet, one per customer environment, is created
this way. Provision a new Fleet's own Host capacity (`Fleet.provisionHost`) before creating
Instances. Host capacity is never borrowed from another Fleet.

An Instance's domain or its exact ID is sufficient for status, deletion, invitation and
Domain installation. These commands have no `--fleet` option. Domain URL installs authenticate directly to the selected
Instance; version installs resolve their deployment in the Admin registry first. Keep the same `--operation` value when retrying creation.
Fleet membership does not transfer personal Instance ownership.


## Licenses

`astrale licenses` prints the license of the CLI and the notices of everything the executable
carries: Domain Studio, the Bun runtime and each bundled npm package.

## View external navigation

The View viewer admits external navigation origins declared by the installed View's release.
Opening a compatible View needs no provider-specific CLI flag. The existing
`--allow-external-origin` option remains available for an additional explicit origin grant.
Browser popup refusal is returned to the View so it can offer a retry.

## Releases

Beta releases continue independently of the customer-facing `latest` channel.
See [release operations](docs/release.md#promote-an-existing-release-to-latest) for
preview, promotion, verification, and rollback commands.
