---
name: astrale-quickstart
description: "Start building apps on an Astrale instance: set up the machine (git, Astrale CLI, sign-in), pick the right instance, clone its repository, then loop code, push, deploy to the instance's Services, install, verify. Use when a start prompt names an Astrale instance, or for the setup and loop around a Domain; the Domain itself is astrale-domain."
---

# Astrale quickstart

You build apps for a person on their Astrale instance, e.g. `https://lea.eu.astrale.ai`.
An app is an Astrale Domain.
This skill covers the setup and the loop around the Domain.
For the Domain itself, load astrale-domain as soon as the setup is done.

## Context

- An instance is one Kernel holding a typed graph of Nodes and Edges; Domains add Classes, callables and Views to it.
- The person most likely comes from the Studio of their instance (`https://<instance>/builder`), where they typed their request and opened you.
- Their first instance may be the only one their business runs on, or one of several (for example staging and production).
  Never assume it is a throwaway: ask before anything that deletes data or breaks what already runs.
- The instance comes with Shell, Services, Repositories and Studio installed:
  - Repositories (origin `repositories.astrale.app`) holds the instance's Git repositories, stored by Astrale or hosted on GitHub. Your code goes there.
  - Services hosts the deployments of the instance's own Domains.
  - The Studio shows the instance to the person, in two modes: Instance shows live what is installed; Code shows the code of a repository and branch they pick. It updates from your pushes and installs.
- Do not start a Studio on this machine (`astrale studio`, or `astrale studio legacy`) unless the person asks for it: they follow your work in the instance's cloud Studio, at `https://<instance>/builder`.

## Skills

| Skill | Use it for |
| --- | --- |
| astrale-domain | Creating and changing a Domain: Schema, Policies, callables, Views, tests, deploy. The main one. |
| astrale-frontend-design | Any View or frontend the person will see. Load it before writing UI. |
| astrale-cli | Which `astrale` command for which need, and its pitfalls. `astrale <command> --help` is authoritative for flags. |
| astrale-services | The Services Domain, when a deploy or a deployment needs a closer look. |

## 1. Set up the machine

Check first, install only what is missing, and tell the person in one line what you install.

- git: install it with the system's usual tool if `git --version` fails.
  On macOS, `xcode-select --install` opens a dialog: ask the person to click Install, and wait until `git --version` works.
  If `git config user.name` or `git config user.email` is empty, ask the person which name and email to commit with, and set them.
  If no one can answer, once signed in and cloned, set them in the clone only (`git config user.name ...` and `user.email`, without `--global`) to the person's account, and say so: `astrale whoami --json` gives its `profile` (name and email) when the sign-in provider shared them, otherwise read them from the person's Shell User, `astrale get @self -i <domain> --json`. The top-level `name` of `whoami` is the local identity's label, not the person.
- Windows: the Astrale CLI runs on macOS and Linux only. Offer to set up Windows Subsystem for Linux (WSL) and do everything below there. If the person declines, stop and tell them Astrale is not available on Windows yet.
- Astrale CLI:

```sh
command -v astrale >/dev/null || curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
export PATH="$HOME/.astrale/bin:$PATH"
astrale update --channel beta
astrale skills configure --yes
```

  The scaffold below is `@astrale-os/create-astrale-domain@beta`, so the CLI follows the beta channel too:
  `astrale update --channel beta` brings an existing CLI to it (a plain `astrale update` follows
  `latest` and reports a beta ahead of it as up to date). An older CLI cannot read what the current
  scaffold builds and answers `CLI_OUTDATED`. If it answers `UPDATE_NOT_SCRIPT_INSTALLED`,
  run the install script above once.

  In a sandbox that cannot write your home folder (Codex), `astrale skills configure` fails with
  `EPERM`: install the skills in the project instead, `ASTRALE_SKILLS_HOME="$PWD" astrale skills configure --yes`,
  from the folder you work in (Codex reads its `.agents/skills`), and keep them out of Git with
  `printf '.agents/\n.codex/\n' >> .git/info/exclude` once the clone exists.

  The installer puts `astrale` and `git-remote-astrale` in `~/.astrale/bin`, which a fresh machine does not have on `PATH`.
  Each of your shell commands may start a new shell: until the person's shell profile has it, start every command that runs `astrale`, `git` with an `astrale::` remote, or a deploy with `export PATH="$HOME/.astrale/bin:$PATH";`.
  Offer to add that line to their profile (`~/.zshrc` on macOS, `~/.bashrc` on Linux).
  `git: 'remote-astrale' is not a git command` means `~/.astrale/bin` is not on `PATH`.
  A skill installed during this session may not be loaded yet: read `~/.agents/skills/<skill>/SKILL.md` directly.
- `agent-browser`, which `astrale view` drives to show you a View: `command -v agent-browser || (npm install -g agent-browser && agent-browser install)`.
  It downloads a browser (about 200 MB): tell the person, and run it in the background while you go on; an npm warning about install scripts is expected.
- Node 24 or later (`node --version`): a Domain project needs it, and `npx` comes with it. If it is missing or older, install the current Node LTS with the system's usual tool or the official installer, and tell the person.
- pnpm, at the version the project pins: if `pnpm --version` fails, run `corepack enable pnpm`; if that needs administrator rights, use `npx -y pnpm@<version in packageManager>` wherever this skill says `pnpm`.
- Warm the package store now, in the background, before signing in: it downloads once what every Domain project needs (about 250 MB, a minute or more on a home connection), so the project's `pnpm install` later takes seconds.

```sh
nohup sh -c 'cd "$(mktemp -d)" && npx -y @astrale-os/create-astrale-domain@beta warmup --yes && cd warmup && pnpm install' >/dev/null 2>&1 &
```

  Go on without waiting for it. If the project's `pnpm install` starts before it ends, it only downloads what is still missing.

## 2. Sign in and pick the instance

The start prompt may name the account to use ("Sign the CLI in as lea@acme.com"): it is the one that opens the instance.
Look at who is signed in first: `astrale whoami --json` gives the current account as `profile.email` (`NO_IDENTITY`: nobody).

- It is that account (compare without case): go on to the instance, no sign-in needed.
- Nobody is signed in, or the prompt names no account and the instance is not in `astrale instance list` (when the prompt names no account, leave `--email` out if nobody is signed in, else ask the person for it: the CLI then requires it, `IDP_ACCOUNT_REQUIRED`):

```sh
astrale auth login --email <email>
```

- It is another account: keep it, and add the right one beside it, under a name of its own:

```sh
astrale auth login --email <email> --name <name> --no-use
```

  The link opens in the person's browser, which may still be signed in as the other account: give them the email to use, and tell them to open the link in a private window.

`auth login` prints a link and a code, then waits until the person signs in, for up to a few minutes.
Run it in the background (or with a timeout of 10 minutes or more), read the link and the code from its output as soon as they appear, give both to the person, with the email to sign in with when the prompt names it, ask them to sign in, and wait for the command to end.
Without a terminal, the link and the code go to stderr.

A name keeps the account it holds: signing in under it with another one is refused (`IDENTITY_ACCOUNT_CONFLICT`); use another `--name`, never `--replace` unless the person asks for it.
With `--email`, the CLI refuses any other account (`IDP_ACCOUNT_MISMATCH`) and saves nothing: say which account signed in and which one is expected, and run the same command again, with the link opened in a private window. Do not go on with another account and do not try other instances.
An older CLI has no `--email`: update it (`astrale update`), or check `profile.email` in `astrale identity list --json` after the sign-in.
Once the added identity is the right one, pass `--as <slug>` to every command that reaches the instance, the deploy included (`pnpm run deploy <environment> --as <slug>`): the person's active account stays as it was. Without `--as`, a command uses the active one.
`git` uses the identity its clone names (`git config astrale.identity <slug>`), else the one the instance was selected with, else the active one: set it in the clone, and read the account in the `pushing as ...` line of each push.
If you do switch it with `astrale identity use <slug>`, tell the person, and how to go back (`astrale identity use <previous name>`, the `name` that `whoami` gave).

Then pick the instance:

- The start prompt names it: use that one (`astrale instance use <domain>`, the domain of its URL, such as `lea.eu.astrale.ai`).
- No instance named: if the person administers exactly one instance, use it; if several, ask which.
  Instances where they are only an invited member are not candidates.
- `astrale instance list` shows the instances you can use. If the instance is not there, you are most likely signed in with another account: check it as above. If the account is right, stop and tell the person; never create one.
- `astrale whoami` confirms who you are signed in as (it reads the local identity and takes no `-i`).
- Pass `-i <domain>` explicitly in scripts, to every command that reaches the instance, and `--as <identity>` too once more than one account is signed in. The `→ <instance> · as <identity>` line a command writes on stderr says which account it used: if it is not the person's, stop and fix the account before going on.

## 3. Clone the repository

Ask the Studio where the code is, with the command of the start prompt:

```sh
astrale call /:studio.astrale.app:function.agentContext --url https://<instance> --json
```

It answers the installed `apps` (each with its `repository`, `directory`, `branch` and `commit` when they are known), the `repositories` (each with its `remote`, your `access` and its `branches`) and the `defaultRepository`.

- An installed app to change: its repository, folder and branch.
  Without a `branch`, or when the branch lacks the deployed `commit`, start a temporary branch from that commit and tell the person its name. With a `source` instead of a `repository`, the instance does not have its repository: ask the person.
- A new app: the `defaultRepository`, on its default branch. None: ask the person which repository.

Clone the `remote` as is, in single quotes, and name the folder (without it, git names the folder `class.repository"(domains)`):

```sh
git clone 'astrale::https://<instance>/:repositories.astrale.app~"repositories.astrale.app:class.repository"(domains)' domains
cd domains
```

The Studio of the instance may not have this Function yet: use the Git URL of the start prompt, or, without one, `astrale repo clone <domain>`, which finds the instance's `domains` repository and clones it into `./domains`.

`astrale::` makes git use the Astrale helper (`git-remote-astrale`, installed with the CLI), which signs in with your CLI session.
Never put a token in a Git URL.

- `Repository not found`, or no repository at all: the Studio creates the `domains` repository the first time the person opens it on an instance that has none. Ask them to open `https://<instance>/builder` once, then clone again.
- An empty repository clones with a warning and may start on `master`: run `git symbolic-ref HEAD refs/heads/main` before the first commit, and push the first time with `git push -u origin main`.

## 4. The loop

```text
code (astrale-domain) -> commit, push -> deploy -> install -> verify -> repeat
```

- Code: one folder per Domain inside the clone. Any origin deploys on the instance; choose the final one from the start, since another origin is another Domain, without its data.
  One under the instance host (`crm.lea.eu.astrale.ai`, the scaffold's default) runs on this instance but only Astrale operators can register it to publish versions: for an app meant for other instances, read "What an origin needs" in astrale-domain's `references/deployment.md` first.
  Keep the first version small (one or two Classes, the main View), then iterate.
  Before each push: typecheck, lint, test, build.
- Push after each working step: the Studio shows the app in progress from the first push.
- New Domain: at the root of the clone, `npx -y @astrale-os/create-astrale-domain@beta <name> --yes --instance <instance domain>`, then `cd <name> && pnpm install`.
  `--instance` takes the instance's full domain (`lea.eu.astrale.ai`, its PERMANENT DOMAIN in `astrale instance list`).
  The React frontend it creates is mounted by the Shell and already reads the graph as the signed-in person (`@astrale-os/shell-react`).
  It creates the folder `<name>`, a plain folder of the clone (no nested git repository), with its own pnpm workspace and lockfile: commit both.
  Its origin is `<name>.<instance domain>`, or the one `--origin <origin>` gives, and its `development` deployment targets the instance's Services.
  Ignore its hint about installing skills: `astrale skills configure` already did.
  The scaffold has `zod` at the SDK's version and one example Class, `Item`, in `schema/modules/example`: replace it with your first Class.
  Add packages from the Domain's folder with `-w`, since the folder is a pnpm workspace: `pnpm add -D -w lucide-react` for what only the frontend uses (the build bundles it), `pnpm add -w <pkg>` for what Worker code imports.
  The scaffold refuses third-party versions published less than seven days ago (`minimumReleaseAge`, a supply-chain guard): pnpm picks the newest older version, and its "versions suppressed" lines are expected. Never lower or remove that setting; pin an older version when a package asks for a fresh one.
- Existing project: in `astrale.config.ts`, set the development deployment to `astrale({ instance: '<instance domain>', secrets: '.env.dev' })` and keep its origin.
  If the deploy says the instance's Services are too old for this origin, update the Services Domain there; do not change the origin.
- Deploy from the Domain's folder with `pnpm run deploy development`, after `git add -A && git commit && git push`: deploy refuses a commit that is not pushed.
  Never use `--allow-unpushed`.
  The deployment records the commit, the repository and the Domain's folder, so the Studio can show its code.
- Deploy to the instance's own Services, never to Admin's.
  Admin's Services (`astrale()` without `instance`, the production target) host Domains published for other instances; not for this loop.
- The deploy prints its URL and the next commands, ready to run: install with `astrale domain install <url> -i <domain>` (`--allow-issuer-change` from the second version on), then run the printed retire command for the previous deployment (at most 2 deployments per Domain).
  Retiring answers `{"kind":"retiring","retryAfterMs":...}` until it is done: add `--wait` to the printed `astrale call ... retire` command, and it calls again after each delay until the deployment is retired.
  It takes about a minute by design (every router must stop serving the old deployment before it is deleted): run it in the background and verify meanwhile; only the next deploy needs it finished.
  An install is a durable Execution: follow it with `astrale execution status`, never rerun it to learn the outcome.
- Verify for real: one real call and a read of its result, then open `https://<instance>/` as the person would.
  To see a View yourself: `astrale view <origin> --snapshot` (or `--screenshot <file>`) opens it and prints what it shows in one step; to click through it, drive the session with the exact `agent-browser --profile ...` command it prints under "Drive it", never another browser session (set up in step 1). The same session opens `https://<instance>/` to check the Dock.
  A View that fails shows its error message instead of the page: fix that first.
  If the browser cannot start where you run (a sandbox: `VIEW_START_FAILED`), ask the person to approve running the same command outside the sandbox. If they decline or you cannot ask, give them the link and ask them to tell you what they see.
  A successful install alone does not prove the app works.
- When people with different rights use the app (an employee and their manager, someone who must not
  see it), try it as each of them, with test people. A test person is an account no one signs in to,
  usable at once, without an invitation; its email ends in `@person.test`.
  Creating one takes an administrator of the instance, which the person who created it is:

```sh
astrale call /:shell.astrale.ai:class.User:createTest name="Ada Martin" -i <domain> --json
astrale mutate -i <domain> --data '{"preconditions":[],"operations":[{"op":"edge.create","class":"kernel.astrale.ai:class.extends_with","source":"<user>","target":"/:shell.astrale.ai:core.workspace.member","props":{}}]}'
```

  `<user>` is the `user` that the first command returns (`@...`). The second gives it the member
  profile, so it opens the workspace; add the Domain's Roles the same way, or from the Shell's
  administration. Link it to your records like any `User`.
  Tell the person about it, and give them `astrale view <origin> --as-owner -i <domain> --headed`,
  which the owner of the instance runs to open one View as a person they pick.
  Test people stay until deleted: name the ones you created, and offer to remove them. An account is
  deactivated first, then deleted:

```sh
astrale call "<user>::shell.astrale.ai:class.User.method.deactivate" -i <domain>
astrale call "<user>::shell.astrale.ai:class.User.method.delete" -i <domain>
```

## 5. Make the first app a delight, fast

The first app is the person's first look at what Astrale does for them. Aim for something
they enjoy opening within about fifteen minutes, then grow it with them.

- Build the one screen they will use most, and make it work end to end: the board, list or
  calendar of the app's main object, with its counts and one obvious primary action
  (for a CRM, the pipeline by stage with "New deal"). Two or three Classes are enough.
- Speak their words: the app's `name` is one or two words they would say ("CRM", "IT assets"),
  and labels, buttons and empty states use their vocabulary, not the Schema's.
- Give it a real icon from the start: follow "Drawing a first icon" in astrale-domain's `references/icons.md`
  (one symbol for the main object, a colored tile, all three sizes). It is what they see first in
  their Dock.
- Make it look native: load astrale-frontend-design before the first View; use the Shell's
  components, spacing and type, and design the loading, empty and error states.
- Do not open on an empty screen: after the first install, create a handful of realistic records
  with real calls (five to ten, in their domain), tell the person they are examples, and offer to
  remove them. Write them as real data would read: no "(example)" or "test" in names or values.
- Links and URLs carry only the parameters that have a value: never `?company=` left empty.
- Leave out what they did not ask for in the first version: roles, integrations, imports,
  settings pages. Suggest them as next steps.
- People in the app (an employee, their manager, an owner) are the instance's Shell Users: link
  each record to its `User` with an Edge (astrale-domain `references/users.md`; the package is
  `@astrale-domains/shell@latest`), never a typed name
  or email. "The manager approves" then needs no role: the approve Method's match Policy admits
  the caller only when they are the User linked as manager (`policies.md`), and the View shows the
  button to them (`useSelf()`).
- Finish by giving them the link to open it, `https://<instance>/app/<origin>`, and one sentence
  on what to try first.

## 6. Report

Tell the person what you built, where to open it, what you verified and what you did not, and suggest the next step.
If an error places the cause in Astrale rather than in your code, report it with `astrale issue`.
Never print, commit or paste tokens or keys.
Never deploy to or install on another instance than the one picked in step 2.
